import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const nextConfig: NextConfig = {
  output: 'standalone',

  // `pg` is a native-ish driver: keep it out of the bundler so it loads at runtime.
  serverExternalPackages: ['pg', '@node-rs/argon2'],

  // This folder is self-contained. Pinning the root stops the bundler from
  // walking up and adopting a parent project's lockfile when it is nested
  // inside one.
  turbopack: {
    root: dirname(fileURLToPath(import.meta.url)),
  },
};

export default nextConfig;
