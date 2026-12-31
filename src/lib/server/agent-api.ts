import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { DOLLARS, ZEC, zecToAtomic, type Dollar, type Plan } from "../plan";
import { DeskError, type Desk, type Operation, type PayRequest, type SwapRequest } from "../desk";
import { getJson } from "./fetch";

/** Thin client for the NEAR Intents Agent API, written against its published reference. */

const BASE = "https://api.agentsonintents.com";

const errorBody = z.looseObject({
  errors: z
    .array(
      z.looseObject({
        code: z.string(),
        layer: z.string().optional(),
        meta: z.looseObject({ retryable: z.boolean().optional() }).optional(),
      }),
    )
    .min(1),
});

const intentSchema = z.looseObject({
  correlation_id: z.string(),
  agent_id: z.string().optional(),
  type: z.string().optional(),
  expires_at: z.string(),
  intent: z.looseObject({ standard: z.string(), payload: z.unknown() }),
  preview: z.looseObject({ summary: z.string().optional() }).optional(),
});
export type Intent = z.infer<typeof intentSchema>;

const statusSchema = z.looseObject({
  correlation_id: z.string(),
  status: z.string(),
  failure_code: z.string().nullish(),
  details: z
    .looseObject({
      amount_out: z.string().nullish(),
      tx_hash: z.string().nullish(),
      destination_tx_hash: z.string().nullish(),
      never_executed: z.boolean().nullish(),
      never_submitted: z.boolean().nullish(),
      deposit_address: z.string().nullish(),
      min_amount: z.string().nullish(),
      expires_at: z.string().nullish(),
      deposit_seen_at: z.string().nullish(),
      grant: z.looseObject({ grant_id: z.string() }).nullish(),
    })
    .nullish(),
});
export type ApiStatus = z.infer<typeof statusSchema>;

export interface PasskeyOwner {
  type: "passkey";
  credential_id: string;
  public_key: string;
  rp_id: string;
  origin: string;
}

export interface AgentPolicy {
  frozen: boolean;
  actions: ("swap" | "withdraw")[];
  confidential: true;
  owner_approval: false;
  assets: string[];
  limits: { per_transaction: Record<string, string> };
  max_actions_per_hour: number;
  destinations: {
    mode: "only";
    list: { action: "withdraw"; chain: string; address: string; memo: null }[];
  };
  budget: { daily_usd: null; weekly_usd: null; monthly_usd: null };
  timelock_ms: 0;
}

/**
 * The rules the owner signs. Everything the watcher will ever do fits inside them and nothing else
 * does: sell this much ZEC for one dollar token, pay it to one address on BNB Chain, or send the ZEC
 * back to the address it came from.
 *
 * There is no dollar budget on purpose. A budget is counted at the current price, so a rally would
 * quietly use it up and leave the stop unable to sell. The cap is on ZEC instead. A timelock would
 * do the same harm: a stop that has to wait is not a stop.
 */
export function policyFor(plan: Plan, returnTo: string): AgentPolicy {
  if (plan.amount === null || !plan.address) throw new Error("plan_incomplete");
  const most = (zecToAtomic(plan.amount) * 101n) / 100n;
  return {
    frozen: false,
    actions: ["swap", "withdraw"],
    confidential: true,
    owner_approval: false,
    assets: [ZEC.assetId, DOLLARS[plan.into].assetId],
    limits: { per_transaction: { [ZEC.assetId]: most.toString() } },
    max_actions_per_hour: 20,
    destinations: {
      mode: "only",
      list: [
        { action: "withdraw", chain: "bsc", address: plan.address.toLowerCase(), memo: null },
        { action: "withdraw", chain: "zec", address: returnTo, memo: null },
      ],
    },
    budget: { daily_usd: null, weekly_usd: null, monthly_usd: null },
    timelock_ms: 0,
  };
}

/** The withdraw call takes at most 128 characters, and long unified addresses are over that. */
export const LONGEST_RECIPIENT = 128;

/** Creates the agent and its one grant with a single owner signature. */
export function createAgentRequest(input: {
  plan: Plan;
  owner: PasskeyOwner;
  returnTo: string;
  commitment: string;
  grantExpiresAt: number;
}) {
  if (input.returnTo.length > LONGEST_RECIPIENT) throw new Error("return_address_too_long");
  return {
    type: "agent_create" as const,
    name: "Ripcord stop",
    owner: input.owner,
    policy: policyFor(input.plan, input.returnTo),
    grant: {
      label: "Ripcord watcher",
      credential: input.commitment,
      expires_at: new Date(input.grantExpiresAt).toISOString(),
    },
  };
}

export function createGrant(): { token: string; commitment: string } {
  const token = `ngt_${randomBytes(32).toString("base64url")}`;
  return { token, commitment: createHash("sha256").update(token, "utf8").digest("hex") };
}

export class AgentApi {
  constructor(
    private readonly apiKey: string,
    private readonly base = BASE,
  ) {}

  private async call(
    method: "GET" | "POST",
    path: string,
    options: { body?: unknown; key?: string; grant?: string; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      Accept: "application/json",
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.key) headers["Idempotency-Key"] = options.key;
    if (options.grant) headers["X-Grant-Token"] = options.grant;
    let response;
    try {
      response = await getJson(this.base + path, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        timeoutMs: options.timeoutMs ?? 20_000,
      });
    } catch {
      // No answer proves nothing about whether the request arrived.
      throw new DeskError("no_answer", true);
    }
    if (response.status >= 200 && response.status < 300) return response.body;
    const parsed = errorBody.safeParse(response.body);
    const first = parsed.success ? parsed.data.errors[0] : null;
    const wait = Number(response.headers.get("retry-after"));
    throw new DeskError(
      first?.code ?? `http_${response.status}`,
      first ? first.meta?.retryable === true : response.status >= 500 || response.status === 429,
      Number.isFinite(wait) && wait > 0 ? Math.min(wait, 600) * 1000 : 5_000,
    );
  }

  async generate(body: Record<string, unknown>, key: string): Promise<Intent> {
    return intentSchema.parse(await this.call("POST", "/v1/generate-intent", { body, key }));
  }

  async submit(type: string, correlationId: string, signedData: unknown): Promise<void> {
    await this.call("POST", "/v1/submit-intent", {
      body: { type, correlation_id: correlationId, signed_data: signedData },
    });
  }

  async status(correlationId: string, waitMs = 0): Promise<ApiStatus> {
    const query = new URLSearchParams({ correlation_id: correlationId, wait_ms: String(waitMs) });
    return statusSchema.parse(
      await this.call("GET", `/v1/status?${query}`, { timeoutMs: waitMs + 15_000 }),
    );
  }

  async policyReady(agentId: string): Promise<boolean> {
    const raw = z
      .looseObject({ status: z.string(), provider_policy_synced: z.boolean().nullish() })
      .parse(await this.call("GET", `/v1/agents/${agentId}/policy`));
    return raw.status === "APPLIED" && raw.provider_policy_synced === true;
  }

  async deposit(agentId: string, key: string): Promise<ApiStatus> {
    return statusSchema.parse(
      await this.call("POST", `/v1/agents/${agentId}/deposit`, {
        body: { origin_asset: ZEC.assetId },
        key,
      }),
    );
  }

  desk(agentId: string, grant: string): Desk {
    return new LiveDesk(this, agentId, grant);
  }

  /** Used by the desk only. */
  act(path: string, options: { body?: unknown; key?: string; grant?: string }): Promise<unknown> {
    return this.call(options.body === undefined ? "GET" : "POST", path, options);
  }
}

const WAITING = new Set(["PROCESSING", "QUEUED", "PENDING_APPROVAL", "PENDING_DEPOSIT"]);

export function toOperation(status: ApiStatus): Operation {
  const details = status.details ?? {};
  const base = {
    id: status.correlation_id,
    code: status.failure_code ?? undefined,
    amountOut: details.amount_out ? BigInt(details.amount_out) : undefined,
    tx: details.destination_tx_hash ?? details.tx_hash ?? undefined,
  };
  if (status.status === "SUCCESS") return { ...base, status: "done" };
  if (status.status === "FAILED" || status.status === "REFUNDED")
    return {
      ...base,
      status: "failed",
      neverRan: details.never_executed === true || details.never_submitted === true,
    };
  if (status.status === "NEEDS_REVIEW") return { ...base, status: "review" };
  return { ...base, status: WAITING.has(status.status) ? "waiting" : "unknown" };
}

const assetId = (asset: "ZEC" | Dollar) => (asset === "ZEC" ? ZEC : DOLLARS[asset]).assetId;

class LiveDesk implements Desk {
  readonly practice = false;
  constructor(
    private readonly api: AgentApi,
    private readonly agentId: string,
    private readonly grant: string,
  ) {}

  async quote(amount: bigint, into: Dollar): Promise<bigint> {
    const raw = z.looseObject({ quote: z.looseObject({ amount_out: z.string() }) }).parse(
      await this.api.act(`/v1/agents/${this.agentId}/swap`, {
        body: {
          origin_asset: ZEC.assetId,
          destination_asset: assetId(into),
          amount: amount.toString(),
          dry: true,
        },
      }),
    );
    return BigInt(raw.quote.amount_out);
  }

  async swap(request: SwapRequest): Promise<Operation> {
    return toOperation(
      statusSchema.parse(
        await this.api.act(`/v1/agents/${this.agentId}/swap`, {
          key: request.key,
          grant: this.grant,
          body: {
            origin_asset: ZEC.assetId,
            destination_asset: assetId(request.into),
            amount: request.amount.toString(),
            min_amount_out: request.minOut.toString(),
          },
        }),
      ),
    );
  }

  async pay(request: PayRequest): Promise<Operation> {
    return toOperation(
      statusSchema.parse(
        await this.api.act(`/v1/agents/${this.agentId}/withdraw`, {
          key: request.key,
          grant: this.grant,
          body: {
            asset: assetId(request.asset),
            amount: request.amount.toString(),
            chain: request.asset === "ZEC" ? "zec" : "bsc",
            recipient: request.recipient,
            async: true,
          },
        }),
      ),
    );
  }

  async follow(id: string): Promise<Operation> {
    return toOperation(await this.api.status(id));
  }

  async balance(asset: "ZEC" | Dollar): Promise<bigint> {
    const raw = z
      .looseObject({
        balances: z.array(
          z.looseObject({
            asset_id: z.string().optional(),
            balance_raw: z.string(),
            available_raw: z.string().optional(),
          }),
        ),
      })
      .parse(await this.api.act(`/v1/agents/${this.agentId}/balances`, {}));
    const own = raw.balances.find((entry) => entry.asset_id === assetId(asset));
    return BigInt(own?.available_raw ?? own?.balance_raw ?? "0");
  }
}
