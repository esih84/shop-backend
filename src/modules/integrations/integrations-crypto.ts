import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

/** Prefix of an encrypted value; the version lets the scheme change without guessing. */
const PREFIX = "enc:v1:";

/**
 * AES-256-GCM for the `secret` fields of the integrations table. The key comes
 * from `INTEGRATIONS_ENC_KEY` (any length; hashed to 32 bytes), so a database
 * dump alone does not leak the SMS key or the merchant id.
 */
export class IntegrationsCrypto {
  private readonly key: Buffer | null;

  constructor(secret: string) {
    this.key = secret ? createHash("sha256").update(secret).digest() : null;
  }

  get available(): boolean {
    return this.key !== null;
  }

  encrypt(plain: string): string {
    if (!this.key) throw new Error("INTEGRATIONS_ENC_KEY is not set");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [
      PREFIX.slice(0, -1),
      iv.toString("base64"),
      cipher.getAuthTag().toString("base64"),
      data.toString("base64"),
    ].join(":");
  }

  /** The plain text, or null when the key is missing/changed or the value was tampered with. */
  decrypt(stored: string): string | null {
    if (!this.key || !stored.startsWith(PREFIX)) return null;
    const [iv, tag, data] = stored.slice(PREFIX.length).split(":");
    if (!iv || !tag || data === undefined) return null;
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        Buffer.from(iv, "base64"),
      );
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([
        decipher.update(Buffer.from(data, "base64")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      return null;
    }
  }
}

/** `••••a1b2` — enough for the admin to tell which key is in use. */
export function maskSecret(plain: string): string {
  return plain ? `••••${plain.slice(-4)}` : "";
}
