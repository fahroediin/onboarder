import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEX_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const HEX_PATTERN = /^[0-9a-fA-F]*$/;

function parseKey(keyHex: string): Buffer {
  if (!HEX_KEY_PATTERN.test(keyHex)) {
    throw new Error("Encryption key must be a 64-character hex string");
  }
  return Buffer.from(keyHex, "hex");
}

function decodeHexPart(
  value: string,
  label: string,
  expectedBytes?: number,
): Buffer {
  if (!HEX_PATTERN.test(value) || value.length % 2 !== 0) {
    throw new Error(`Invalid ${label} encoding`);
  }
  const buffer = Buffer.from(value, "hex");
  if (expectedBytes !== undefined && buffer.length !== expectedBytes) {
    throw new Error(`Invalid ${label} length`);
  }
  return buffer;
}

/**
 * Encrypts a UTF-8 secret with AES-256-GCM and returns `iv:tag:ciphertext` hex.
 */
export function encryptSecret(plaintext: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an `iv:tag:ciphertext` hex payload produced by `encryptSecret`.
 */
export function decryptSecret(ciphertext: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const parts = ciphertext.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload format");
  }
  const [ivHex, tagHex, encryptedHex] = parts;
  if (
    ivHex === undefined ||
    tagHex === undefined ||
    encryptedHex === undefined
  ) {
    throw new Error("Invalid encrypted payload format");
  }
  const iv = decodeHexPart(ivHex, "IV", IV_BYTES);
  const tag = decodeHexPart(tagHex, "auth tag", TAG_BYTES);
  const encrypted = decodeHexPart(encryptedHex, "ciphertext");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
