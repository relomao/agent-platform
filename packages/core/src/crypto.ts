import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * 服务端密钥加密工具（AES-256-GCM）。
 * 仅后端 import；前端绝不直接调用，也不接触明文密钥。
 * 密钥来自环境变量 ENCRYPTION_KEY（32 字节十六进制）。
 */
const ALGO = "aes-256-gcm";

function getKey(keyHex: string): any {
  const key = Buffer.from(keyHex, "hex");
  if (key.length !== 32) {
    throw new Error("ENCRYPTION_KEY 必须是 32 字节（64 个十六进制字符）");
  }
  return key;
}

/** 加密明文，返回 `iv:tag:ciphertext`（均为 hex）。 */
export function encryptSecret(plain: string, keyHex: string): string {
  const key = getKey(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("hex"), tag.toString("hex"), enc.toString("hex")].join(":");
}

/** 解密 encryptSecret 的产物，返回明文。 */
export function decryptSecret(payload: string, keyHex: string): string {
  const key = getKey(keyHex);
  const [ivHex, tagHex, dataHex] = payload.split(":");
  if (!ivHex || !tagHex || !dataHex) throw new Error("密文格式非法");
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
  return dec.toString("utf8");
}

/** 脱敏展示：sk-proj-7Qx2••••a3F2 */
export function maskSecret(plain: string): string {
  if (!plain) return "";
  if (plain.length <= 8) return "•".repeat(plain.length);
  return plain.slice(0, 6) + "•".repeat(Math.max(4, plain.length - 10)) + plain.slice(-4);
}
