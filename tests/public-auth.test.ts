import { describe, expect, it } from 'vitest';
import { isSameOrigin } from '@/server/public-auth';

describe('public widget origin matching', () => {
  it('accepts the browser host when Next sees an internal container origin', () => {
    expect(isSameOrigin({
      origin: 'http://localhost:3000',
      requestOrigin: 'http://0.0.0.0:3000',
      host: 'localhost:3000',
    })).toBe(true);
  });

  it('honors forwarded HTTPS host information', () => {
    expect(isSameOrigin({
      origin: 'https://help.example.com',
      requestOrigin: 'http://web:3000',
      host: 'web:3000',
      forwardedHost: 'help.example.com',
      forwardedProto: 'https',
    })).toBe(true);
  });

  it('rejects a different browser origin', () => {
    expect(isSameOrigin({
      origin: 'https://attacker.example',
      requestOrigin: 'http://web:3000',
      host: 'help.example.com',
      forwardedProto: 'https',
    })).toBe(false);
  });
});
