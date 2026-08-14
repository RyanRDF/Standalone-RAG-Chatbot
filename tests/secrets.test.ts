import { afterEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, safeEqual } from '@/server/secrets';

const original = process.env.APP_ENCRYPTION_KEY;
afterEach(() => { if (original === undefined) delete process.env.APP_ENCRYPTION_KEY; else process.env.APP_ENCRYPTION_KEY = original; });
describe('encrypted provider secrets', () => {
  it('round-trips with AES-GCM without exposing plaintext', () => {
    process.env.APP_ENCRYPTION_KEY = 'test-only-key-with-more-than-thirty-two-characters';
    const encrypted = encryptSecret('sk-private');
    expect(encrypted).not.toContain('sk-private');
    expect(decryptSecret(encrypted)).toBe('sk-private');
  });
  it('compares tokens safely', () => { expect(safeEqual('same', 'same')).toBe(true); expect(safeEqual('same', 'other')).toBe(false); });
});
