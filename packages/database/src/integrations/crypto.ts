import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Secrets of integration accounts and webhook endpoints are stored encrypted
 * with AES-256-GCM. The key comes from INTEGRATIONS_ENCRYPTION_KEY (32 bytes,
 * base64). Outside production a fixed development key is used so local work
 * and tests run without setup; production refuses to start integrations
 * without a real key.
 */
export type IntegrationKey = Buffer;

const DEV_KEY = createHash("sha256").update("daljir-one-development-integrations-key").digest();

export function resolveIntegrationKey(value: string | undefined, nodeEnv: string): IntegrationKey | null {
  if (value) {
    const key = Buffer.from(value, "base64");
    if (key.length !== 32) throw new Error("INTEGRATIONS_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return key;
  }
  return nodeEnv === "production" ? null : DEV_KEY;
}

export function encryptSecret(key: IntegrationKey, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

export function decryptSecret<T>(key: IntegrationKey, text: string): T {
  const [version, iv, tag, body] = text.split(":");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unreadable secret");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]);
  return JSON.parse(plain.toString("utf8")) as T;
}

export function sha256Hex(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function randomToken(bytes = 24) {
  return randomBytes(bytes).toString("base64url");
}
