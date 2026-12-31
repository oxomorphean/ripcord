import { createPrivateKey, createPublicKey } from "node:crypto";
import { toBase58 } from "../src/lib/base58";

/** The stand-in signs its quotes with a key of its own. Not a secret: it guards nothing. */
export const MOCK_PRIVATE = createPrivateKey({
  // An Ed25519 key in PKCS #8 is this prefix and 32 bytes.
  key: Buffer.from(`302e020100300506032b657004220420${"17".repeat(32)}`, "hex"),
  format: "der",
  type: "pkcs8",
});
export const MOCK_KEY = toBase58(
  Buffer.from(createPublicKey(MOCK_PRIVATE).export({ format: "jwk" }).x!, "base64url"),
);
