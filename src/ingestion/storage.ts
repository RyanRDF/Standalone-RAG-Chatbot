import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { opaqueToken } from '@/server/secrets';

export function storageRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.STORAGE_PATH?.trim() || path.join(process.cwd(), 'data'));
}

export function resolveStoragePath(relativePath: string): string {
  const root = storageRoot();
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error('Storage path escapes the configured storage root');
  }
  return resolved;
}

export async function storeBuffer(input: {
  directory: string;
  extension: string;
  data: Buffer;
}): Promise<string> {
  const safeExtension = input.extension.toLowerCase().replace(/[^a-z0-9.]/g, '');
  const relative = path.posix.join(input.directory.replace(/\\/g, '/'), `${opaqueToken(18)}${safeExtension}`);
  const absolute = resolveStoragePath(relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, input.data, { flag: 'wx' });
  return relative;
}

export function readStoredFile(relativePath: string): Promise<Buffer> {
  return readFile(/* turbopackIgnore: true */ resolveStoragePath(relativePath));
}
