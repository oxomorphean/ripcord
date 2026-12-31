import type { OwnerKey } from "./client";

/** The owner's key: made on this device, used once per plan, and never seen by the server. */

const toText = (buffer: ArrayBuffer | null | undefined) =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
    : undefined;
const toBytes = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

export const hasPasskeys = () => typeof window !== "undefined" && "PublicKeyCredential" in window;

export async function createPasskey(): Promise<OwnerKey> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Ripcord", id: location.hostname },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: `Ripcord ${new Date().toISOString().slice(0, 10)}`,
        displayName: "Ripcord",
      },
      // NEAR accepts P-256 keys only.
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      attestation: "none",
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null;
  const response = credential?.response as AuthenticatorAttestationResponse | undefined;
  const key = toText(response?.getPublicKey());
  if (!credential || !key) throw new Error("no_key");
  return { type: "passkey", credential_id: credential.id, public_key: key };
}

interface SignOptions {
  challenge: string;
  rpId: string;
  allowCredentials: { id: string; type: "public-key" }[];
  timeout: number;
}

/** Signs exactly what NEAR asked for and returns it in the shape its API documents. */
export async function signIntent(intent: { standard: string; payload: unknown }): Promise<unknown> {
  const options = intent.payload as SignOptions;
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: toBytes(options.challenge),
      rpId: options.rpId,
      allowCredentials: options.allowCredentials.map(({ id, type }) => ({ id: toBytes(id), type })),
      userVerification: "required",
      timeout: options.timeout,
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error("no_signature");
  const response = credential.response as AuthenticatorAssertionResponse;
  const user = toText(response.userHandle);
  return {
    ...intent,
    credential: {
      id: credential.id,
      rawId: toText(credential.rawId),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: toText(response.clientDataJSON),
        authenticatorData: toText(response.authenticatorData),
        signature: toText(response.signature),
        ...(user ? { userHandle: user } : {}),
      },
    },
  };
}
