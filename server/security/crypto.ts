import crypto from 'node:crypto';

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

export interface EncryptedBlob {
  v: 1;
  iv: string;
  tag: string;
  ct: string;
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function deriveKey(passphrase: string, saltHex: string): Buffer {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.scryptSync(passphrase, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
}

export function computeKeyVerifier(key: Buffer): string {
  return crypto
    .createHmac('sha256', key)
    .update('vaultledger-key-verifier-v1')
    .digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length !== bb.length || ba.length === 0) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function encryptString(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const blob: EncryptedBlob = {
    v: 1,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ct: ct.toString('hex'),
  };
  return JSON.stringify(blob);
}

export function decryptString(serialized: string, key: Buffer): string {
  const blob = JSON.parse(serialized) as EncryptedBlob;
  if (blob.v !== 1 || !blob.iv || !blob.tag || !blob.ct) {
    throw new Error('Invalid encrypted payload format');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(blob.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'hex'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(blob.ct, 'hex')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function encryptJson(obj: unknown, key: Buffer): string {
  return encryptString(JSON.stringify(obj), key);
}

export function decryptJson<T>(serialized: string, key: Buffer): T {
  return JSON.parse(decryptString(serialized, key)) as T;
}
