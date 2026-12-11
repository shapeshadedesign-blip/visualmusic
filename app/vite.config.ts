import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // Spotify rejects a "localhost" redirect, so the login is tried at http://127.0.0.1:5173/. Vite's default host is
  // "localhost", which on some machines resolves to IPv6 only and so is not reachable at that address.
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
