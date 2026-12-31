import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { PasskeyOwner } from "@/lib/server/agent-api";

/** A software passkey that signs exactly as a phone would. */
export function softPasskey(origin = "https://ripcord.example") {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credential = randomBytes(16).toString("base64url");
  const site = new URL(origin).hostname;
  const owner: PasskeyOwner = {
    type: "passkey",
    credential_id: credential,
    public_key: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    rp_id: site,
    origin,
  };
  return {
    owner,
    sign(intent: { standard: string; payload: unknown }) {
      const { challenge } = intent.payload as { challenge: string };
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin }));
      const data = Buffer.concat([
        createHash("sha256").update(site).digest(),
        Buffer.from([0x05, 0, 0, 0, 1]),
      ]);
      const message = Buffer.concat([data, createHash("sha256").update(client).digest()]);
      return {
        ...intent,
        credential: {
          id: credential,
          rawId: credential,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: client.toString("base64url"),
            authenticatorData: data.toString("base64url"),
            signature: sign("sha256", message, privateKey).toString("base64url"),
          },
        },
      };
    },
  };
}
