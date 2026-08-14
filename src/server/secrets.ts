import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

function masterKey(): Buffer {
  const secret = process.env.APP_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('APP_ENCRYPTION_KEY must contain at least 32 characters');
  }
  return createHash('sha256').update(secret, 'utf8').digest();
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptSecret(payload: string): string {
  const [version, ivValue, tagValue, ciphertextValue] = payload.split('.');
  if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue) {
    throw new Error('Encrypted secret has an unsupported format');
  }
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(ivValue, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function opaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function infrastructureSecret(): string {
  const value =
    process.env.BETTER_AUTH_SECRET?.trim() ||
    process.env.APP_SECRET?.trim() ||
    process.env.SETUP_TOKEN?.trim();

  if (value && value.length >= 32) return value;
  if (process.env.NODE_ENV !== 'production') {
    return 'development-only-secret-change-before-production';
  }
  throw new Error('BETTER_AUTH_SECRET must contain at least 32 characters in production');
}
