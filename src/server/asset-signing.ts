import { createHmac } from 'node:crypto';
import { infrastructureSecret, safeEqual } from '@/server/secrets';

function signingSecret(): string {
  return process.env.APP_ASSET_SIGNING_KEY?.trim() || infrastructureSecret();
}

export function signAssetUrl(assetId: string, options: { download?: boolean; ttlSeconds?: number } = {}): string {
  const expires = Math.floor(Date.now() / 1000) + (options.ttlSeconds ?? 15 * 60);
  const download = options.download ? '1' : '0';
  const signature = signatureFor(assetId, expires, download);
  return `/api/v1/assets/${encodeURIComponent(assetId)}?expires=${expires}&download=${download}&signature=${signature}`;
}

export function verifyAssetSignature(assetId: string, expires: number, download: string, signature: string): boolean {
  if (!Number.isInteger(expires) || expires < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(signatureFor(assetId, expires, download), signature);
}

function signatureFor(assetId: string, expires: number, download: string): string {
  return createHmac('sha256', signingSecret())
    .update(`${assetId}.${expires}.${download}`)
    .digest('base64url');
}
