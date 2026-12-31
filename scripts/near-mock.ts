import { createHash, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { toBase58 } from "../src/lib/base58";
import { signedText } from "../src/lib/signed";
import { MOCK_PRIVATE } from "./mock-key";

/**
 * A stand-in for the NEAR Intents Agent API and the 1Click Swap API, for tests and local demos only. Requests are checked
 * against NEAR's own published schema, idempotency works as documented, and the owner's passkey
 * signature is really verified. No money exists here.
 */

type Json = Record<string, unknown>;
const spec = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../tests/fixtures/near-agent-openapi.json", import.meta.url)),
    "utf8",
  ),
) as { paths: Record<string, Record<string, Json>>; components: { schemas: Record<string, Json> } };

const relink = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value).replaceAll("#/components/schemas/", "#/$defs/"));

function checker(schema: unknown) {
  return z.fromJSONSchema({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...(relink(schema) as Json),
    $defs: relink(spec.components.schemas) as Json,
  } as Parameters<typeof z.fromJSONSchema>[0]);
}
const bodyOf = (path: string) =>
  checker(
    (
      spec.paths[path].post as {
        requestBody: { content: { "application/json": { schema: Json } } };
      }
    ).requestBody.content["application/json"].schema,
  );
const checks = {
  generate: bodyOf("/v1/generate-intent"),
  submit: bodyOf("/v1/submit-intent"),
  deposit: bodyOf("/v1/agents/{agent_id}/deposit"),
  swap: bodyOf("/v1/agents/{agent_id}/swap"),
  withdraw: bodyOf("/v1/agents/{agent_id}/withdraw"),
};

interface Agent {
  id: string;
  owner: { public_key: string; credential_id: string; rp_id: string; origin: string };
  policy: {
    assets: string[];
    actions: string[];
    limits: { per_transaction?: Record<string, string> };
    destinations: { list: { chain: string; address: string }[] };
  };
  commitment: string;
  active: boolean;
  balances: Map<string, bigint>;
}
interface Operation {
  body: Json;
  status: Json;
  polls: number;
  settle: () => void;
}

export interface MockSwap {
  amount: bigint;
  asset: string;
  recipient: string;
  refundTo: string;
  confidential: boolean;
  out: string;
  state: "PENDING_DEPOSIT" | "KNOWN_DEPOSIT_TX" | "PROCESSING" | "SUCCESS" | "REFUNDED" | "FAILED";
  tx: string | null;
}

export interface NearMock {
  url: string;
  agents: Map<string, Agent>;
  calls: { path: string; key: string | null }[];
  payouts: { chain: string; recipient: string; amount: string; asset: string }[];
  /** Makes the next matching call fail in a documented way. */
  trouble: { path: string; mode: "drop_after" | "drop_before" | "rate_limited" }[];
  fund(agentId: string, amount: string): void;
  /** 1Click swaps by their one-time address, and what the payer did with them. */
  swaps: Map<string, MockSwap>;
  /** Ends every unpaid deposit address, as NEAR does after four days. */
  expireDeposits(): void;
  close(): Promise<void>;
}

const ZEC = "nep141:zec.omft.near";
const id = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

const click = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../tests/fixtures/oneclick-schema.json", import.meta.url)),
    "utf8",
  ),
) as { QuoteRequest: Json; SubmitDepositTxRequest: Json };
const plain = (schema: Json) =>
  z.fromJSONSchema({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...schema,
    additionalProperties: false,
  } as Parameters<typeof z.fromJSONSchema>[0]);
const clickChecks = {
  quote: plain(click.QuoteRequest),
  submit: plain(click.SubmitDepositTxRequest),
};

/** A valid transparent address that nobody holds a key to. */
export function freshAddress(): string {
  const body = Buffer.concat([Buffer.from([0x1c, 0xb8]), randomBytes(20)]);
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest();
  return toBase58(Buffer.concat([body, sha(sha(body)).subarray(0, 4)]));
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super(code);
  }
}

export async function startNearMock(
  options: { port?: number; price?: () => number; apiKey?: string; autoFund?: boolean } = {},
): Promise<NearMock> {
  const price = options.price ?? (() => 1000);
  const apiKey = options.apiKey ?? "mock-key";
  const agents = new Map<string, Agent>();
  const intents = new Map<string, { agent: string; challenge: string; status: Json }>();
  const operations = new Map<string, Operation>();
  const byKey = new Map<string, string>();
  const mock: Omit<NearMock, "url" | "close"> = {
    expireDeposits() {
      for (const { status: known } of operations.values())
        if (known.type === "deposit" && known.status === "PENDING_DEPOSIT")
          Object.assign(known, { status: "FAILED", failure_code: "deposit_expired" });
    },
    agents,
    calls: [],
    payouts: [],
    trouble: [],
    swaps: new Map(),
    fund(agentId, amount) {
      const agent = agents.get(agentId);
      if (!agent) throw new Error("no agent");
      agent.balances.set(ZEC, (agent.balances.get(ZEC) ?? 0n) + BigInt(amount));
      for (const operation of operations.values())
        if (operation.status.type === "deposit" && operation.status.agent_id === agentId) {
          operation.status.status = "SUCCESS";
          (operation.status.details as Json).deposit_seen_at = new Date().toISOString();
        }
    },
  };

  const status = (type: string, agent: string, state: string, details: Json): Json => ({
    correlation_id: id(type === "agent_create" ? "intent" : "op"),
    agent_id: agent,
    type,
    status: state,
    failure_code: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    dispatch_committed_at: null,
    grant: null,
    details,
  });

  function parse(schema: z.ZodType, body: unknown): Json {
    const result = schema.safeParse(body);
    if (!result.success) {
      console.error(
        "[near-mock] refused by the published schema:",
        JSON.stringify(result.error.issues).slice(0, 600),
      );
      throw new ApiError(400, "validation_failed");
    }
    return body as Json;
  }

  function grantOf(request: IncomingMessage, agent: Agent) {
    const token = request.headers["x-grant-token"];
    const commitment = createHash("sha256")
      .update(String(token ?? ""))
      .digest("hex");
    if (commitment !== agent.commitment) throw new ApiError(403, "agent_grant_required");
  }

  function verifyPasskey(agent: Agent, challenge: string, signed: Json) {
    const credential = signed.credential as { id: string; response: Record<string, string> };
    if (credential.id !== agent.owner.credential_id) throw new ApiError(409, "signer_mismatch");
    const client = Buffer.from(credential.response.clientDataJSON, "base64url");
    const said = JSON.parse(client.toString("utf8")) as {
      type: string;
      challenge: string;
      origin: string;
    };
    if (
      said.type !== "webauthn.get" ||
      said.challenge !== challenge ||
      said.origin !== agent.owner.origin
    )
      throw new ApiError(401, "wallet_request_signature_invalid");
    const data = Buffer.from(credential.response.authenticatorData, "base64url");
    const site = createHash("sha256").update(agent.owner.rp_id).digest();
    // Bit 0x04 is "the user was verified": a face, a finger or the device PIN.
    if (!data.subarray(0, 32).equals(site) || (data[32] & 0x05) !== 0x05)
      throw new ApiError(401, "wallet_request_signature_invalid");
    const key = createPublicKey({
      key: Buffer.from(agent.owner.public_key, "base64url"),
      format: "der",
      type: "spki",
    });
    const message = Buffer.concat([data, createHash("sha256").update(client).digest()]);
    if (!verify("sha256", message, key, Buffer.from(credential.response.signature, "base64url")))
      throw new ApiError(401, "wallet_request_signature_invalid");
  }

  function route(request: IncomingMessage, url: URL, body: unknown): [number, Json] {
    const { pathname: path } = url;
    if (request.headers["x-api-key"] !== apiKey) throw new ApiError(401, "invalid_api_key");
    const key = (request.headers["idempotency-key"] as string | undefined) ?? null;
    if (request.method === "POST") mock.calls.push({ path, key });

    if (path === "/v1/generate-intent") {
      const wanted = parse(checks.generate, body) as unknown as {
        owner: Agent["owner"];
        policy: Agent["policy"];
        grant: { credential: string };
      };
      const agentId = randomBytes(32).toString("hex");
      agents.set(agentId, {
        id: agentId,
        owner: wanted.owner,
        policy: wanted.policy,
        commitment: wanted.grant.credential,
        active: false,
        balances: new Map(),
      });
      const challenge = randomBytes(32).toString("base64url");
      const intent = status("agent_create", agentId, "PENDING_SIGNATURE", { agent_id: agentId });
      intents.set(String(intent.correlation_id), { agent: agentId, challenge, status: intent });
      return [
        200,
        {
          correlation_id: intent.correlation_id,
          type: "agent_create",
          agent_id: agentId,
          status: "PENDING_SIGNATURE",
          expires_at: new Date(Date.now() + 570_000).toISOString(),
          signer: wanted.owner,
          intent: {
            standard: "webauthn",
            payload: {
              challenge,
              rpId: wanted.owner.rp_id,
              allowCredentials: [{ id: wanted.owner.credential_id, type: "public-key" }],
              userVerification: "required",
              timeout: 300_000,
            },
          },
          preview: {
            summary:
              "Create an agent that can swap and withdraw to 2 listed addresses, and give one grant to act. " +
              "(Stand-in text: this server is not NEAR and holds no money.)",
          },
        },
      ];
    }
    if (path === "/v1/submit-intent") {
      const sent = parse(checks.submit, body) as { correlation_id: string; signed_data: Json };
      const intent = intents.get(sent.correlation_id);
      if (!intent) throw new ApiError(404, "intent_not_found");
      const agent = agents.get(intent.agent)!;
      verifyPasskey(agent, intent.challenge, sent.signed_data);
      agent.active = true;
      intent.status.status = "SUCCESS";
      return [202, intent.status];
    }
    if (path === "/v1/status") {
      const wanted = url.searchParams.get("correlation_id") ?? "";
      const intent = intents.get(wanted);
      if (intent) return [200, intent.status];
      const operation = operations.get(wanted);
      if (!operation) throw new ApiError(404, "operation_not_found");
      operation.polls += 1;
      if (operation.polls >= 2) operation.settle();
      return [200, operation.status];
    }

    const match = /^\/v1\/agents\/([0-9a-f]{64})\/(\w+)$/.exec(path);
    const agent = match && agents.get(match[1]);
    if (!match || !agent) throw new ApiError(404, "agent_not_found");
    const action = match[2];
    if (action === "policy")
      return [
        200,
        {
          status: agent.active ? "APPLIED" : "SIGNED",
          provider_policy_synced: agent.active,
          revision: 1,
        },
      ];
    if (action === "balances")
      return [
        200,
        {
          near_account_id: agent.id,
          source: "confidential",
          balances: [...agent.balances].map(([asset, amount]) => ({
            asset_id: asset,
            balance_raw: amount.toString(),
            available_raw: amount.toString(),
          })),
        },
      ];

    if (action === "swap" && (body as Json).dry === true) {
      const wanted = parse(checks.swap, body);
      return [
        200,
        { dry: true, type: "swap", quote: { amount_out: worth(wanted) }, warnings: [], fee: null },
      ];
    }
    if (!key) throw new ApiError(400, "idempotency_key_required");
    const known = byKey.get(key);
    if (known) {
      const operation = operations.get(known)!;
      if (JSON.stringify(operation.body) !== JSON.stringify(body))
        throw new ApiError(409, "idempotency_conflict");
      return [202, operation.status];
    }
    if (!agent.active) throw new ApiError(409, "policy_not_ready");

    const record = (entry: Json, settle: () => void): [number, Json] => {
      const reference = String(entry.correlation_id);
      operations.set(reference, { body: body as Json, status: entry, polls: 0, settle });
      byKey.set(key, reference);
      return [202, entry];
    };
    if (action === "deposit") {
      parse(checks.deposit, body);
      const entry = status("deposit", agent.id, "PENDING_DEPOSIT", {
        deposit_address: "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1",
        min_amount: "100000",
        expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      });
      if (options.autoFund) {
        const all = BigInt(agent.policy.limits.per_transaction?.[ZEC] ?? "0");
        const held = agent.balances.get(ZEC) ?? 0n;
        // Whoever arms exactly 3 ZEC plays an owner who sends a little first, to see it arrive.
        const careful = all === 303_000_000n && held === 0n;
        const sum = careful ? 1_000_000n : all - held;
        setTimeout(() => mock.fund(agent.id, sum.toString()), 6_000);
      }
      return record(entry, () => {});
    }
    grantOf(request, agent);
    const wanted = parse(action === "swap" ? checks.swap : checks.withdraw, body);
    const spent = String(wanted.origin_asset ?? wanted.asset);
    const amount = BigInt(String(wanted.amount));
    if (!agent.policy.actions.includes(action)) throw new ApiError(403, "policy_action_denied");
    if (!agent.policy.assets.includes(spent)) throw new ApiError(403, "policy_asset_denied");
    const most = agent.policy.limits.per_transaction?.[spent];
    if (most && amount > BigInt(most)) throw new ApiError(403, "policy_transaction_limit_exceeded");
    if (
      action === "withdraw" &&
      !agent.policy.destinations.list.some(
        (d) => d.chain === wanted.chain && d.address === wanted.recipient,
      )
    )
      throw new ApiError(403, "policy_destination_denied");
    const held = agent.balances.get(spent) ?? 0n;
    if (amount > held) throw new ApiError(400, "insufficient_balance");
    agent.balances.set(spent, held - amount);

    if (action === "swap") {
      const out = worth(wanted);
      const entry = status("swap", agent.id, "PROCESSING", {
        action: "swap",
        expected_amount_out: out,
      });
      return record(entry, () => {
        if (entry.status === "SUCCESS") return;
        const bought = String(wanted.destination_asset);
        agent.balances.set(bought, (agent.balances.get(bought) ?? 0n) + BigInt(out));
        entry.status = "SUCCESS";
        entry.details = { action: "swap", amount_out: out, intent_hash: "mock" };
      });
    }
    const entry = status("withdraw", agent.id, "PROCESSING", { action: "withdraw" });
    return record(entry, () => {
      if (entry.status === "SUCCESS") return;
      mock.payouts.push({
        chain: String(wanted.chain),
        recipient: String(wanted.recipient),
        amount: amount.toString(),
        asset: spent,
      });
      entry.status = "SUCCESS";
      entry.details = { action: "withdraw", destination_tx_hash: `0x${"0".repeat(60)}dead` };
    });
  }

  /** The 1Click Swap API: quotes, one-time addresses and their status. */
  async function oneClick(
    request: IncomingMessage,
    url: URL,
    body: unknown,
  ): Promise<[number, Json]> {
    if (url.pathname === "/v0/quote") {
      const wanted = parse(clickChecks.quote, body) as Record<string, string> & { dry: boolean };
      if (!/^t[13]/.test(wanted.refundTo)) throw new ApiError(400, "refundTo is not valid");
      const confidential = Boolean(wanted.confidentiality && wanted.confidentiality !== "public");
      if (confidential && !request.headers.authorization) throw new ApiError(401, "unauthorized");
      if (BigInt(wanted.amount) > 900n * 100_000_000n)
        throw new ApiError(400, "No liquidity available");
      const out = worth(wanted);
      const quote: Json = {
        amountIn: wanted.amount,
        amountInFormatted: String(Number(wanted.amount) / 1e8),
        minAmountIn: wanted.amount,
        amountOut: out,
        amountOutFormatted: String(Number(out) / 1e18),
        amountOutUsd: String(Number(out) / 1e18),
        minAmountOut: (
          (BigInt(out) * BigInt(10_000 - Number(wanted.slippageTolerance))) /
          10_000n
        ).toString(),
        amountInUsd: String((Number(wanted.amount) / 1e8) * price()),
        timeEstimate: 460,
      };
      if (!wanted.dry) {
        quote.depositAddress = freshAddress();
        quote.deadline = new Date(Date.now() + 3 * 86_400_000).toISOString();
        mock.swaps.set(String(quote.depositAddress), {
          amount: BigInt(wanted.amount),
          asset: wanted.destinationAsset,
          recipient: wanted.recipient,
          refundTo: wanted.refundTo,
          confidential,
          out,
          state: "PENDING_DEPOSIT",
          tx: null,
        });
      }
      const answer = { quote, quoteRequest: wanted, timestamp: new Date().toISOString() };
      const text = await signedText({ ...answer, signature: "" });
      return [201, { ...answer, signature: `ed25519:${toBase58(sign(null, text, MOCK_PRIVATE))}` }];
    }
    if (url.pathname === "/v0/deposit/submit") {
      const sent = parse(clickChecks.submit, body) as { depositAddress: string; txHash: string };
      const swap = mock.swaps.get(sent.depositAddress);
      if (!swap) throw new ApiError(404, "not_found");
      swap.tx = sent.txHash;
      if (options.autoFund) swap.state = "KNOWN_DEPOSIT_TX";
      return [200, {}];
    }
    const swap = mock.swaps.get(url.searchParams.get("depositAddress") ?? "");
    if (!swap) throw new ApiError(404, "not_found");
    const now = swap.state;
    // Every look moves a paid swap one step on.
    if (now === "KNOWN_DEPOSIT_TX") swap.state = "PROCESSING";
    else if (now === "PROCESSING") {
      swap.state = "SUCCESS";
      mock.payouts.push({
        chain: "bsc",
        recipient: swap.recipient,
        amount: swap.out,
        asset: swap.asset,
      });
    }
    const done = now === "SUCCESS";
    return [
      200,
      {
        status: now,
        swapDetails: {
          amountOut: done ? swap.out : null,
          refundReason: null,
          destinationChainTxHashes: done
            ? [{ hash: `0x${"0".repeat(60)}beef`, explorerUrl: "" }]
            : [],
        },
      },
    ];
  }

  function worth(wanted: Record<string, unknown>): string {
    const micro = BigInt(Math.round(price() * 0.992 * 1e6));
    return ((BigInt(String(wanted.amount)) * micro * 10n ** 10n) / 1_000_000n).toString();
  }

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", async () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const slot = mock.trouble.findIndex((entry) => url.pathname.endsWith(entry.path));
      const trouble = slot >= 0 ? mock.trouble.splice(slot, 1)[0].mode : null;
      let code: number;
      let body: Json;
      const headers: Record<string, string> = { "content-type": "application/json" };
      try {
        if (trouble === "drop_before") return void request.socket.destroy();
        if (trouble === "rate_limited") throw new ApiError(429, "rate_limited", 1);
        const sent = chunks.length
          ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown)
          : undefined;
        [code, body] = url.pathname.startsWith("/v0/")
          ? await oneClick(request, url, sent)
          : route(request, url, sent);
        if (trouble === "drop_after") return void request.socket.destroy();
      } catch (error) {
        const known = error instanceof ApiError ? error : new ApiError(500, "internal_error");
        if (!(error instanceof ApiError)) console.error(error);
        code = known.status;
        if (known.retryAfter) headers["retry-after"] = String(known.retryAfter);
        body = {
          errors: [
            {
              status: String(code),
              code: known.code,
              layer: "request",
              title: known.code,
              ...(known.retryAfter || code === 500 ? { meta: { retryable: true } } : {}),
            },
          ],
          meta: { request_id: "mock" },
        };
      }
      response.writeHead(code, headers).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => server.listen(options.port ?? 0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    ...mock,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Quotes follow the real market when told where to read it, so the app's own price check passes.
  let price = 1000;
  const from = process.env.PRICE_FROM;
  const follow = () =>
    fetch(from!)
      .then((response) => response.json() as Promise<{ price: number | null }>)
      .then((market) => void (price = market.price ?? price))
      .catch(() => {});
  if (from) setInterval(() => void follow(), 1_000);
  void startNearMock({
    port: Number(process.env.PORT ?? 3690),
    autoFund: true,
    price: () => price,
  }).then((mock) => console.log(`near mock on ${mock.url} (no money exists here)`));
}
