import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { pocketPwa } from '@smotastic/pocket-pwa/vite';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// The comms server of `apps/comms-server` (`nx run comms-server:dev`).
const API_URL = process.env['API_URL'] ?? 'http://127.0.0.1:4410';

// The dev server listens on this machine only and passes each request on with the local access
// token of the development server's settings folder (ADR 0029), read at each request because the
// server makes it at its first start.
const SETTINGS_DIR = resolve(
  import.meta.dirname,
  process.env['COMMS_SETTINGS_DIR'] ?? '../../tmp/comms-dev-settings',
);
const accessToken = () => {
  try {
    return readFileSync(join(SETTINGS_DIR, 'access-token'), 'utf8').trim();
  } catch {
    return undefined;
  }
};

/**
 * The installable app (pocket-factory ADR 0023): the manifest, the contract check and the service
 * worker of `src/sw.ts` at `/sw.js`, in a build only. The icons stay at the root of `public/`,
 * where the installed apps and the pushes know them.
 */
const pwa = () =>
  pocketPwa({
    root: import.meta.dirname,
    name: 'pocket-comms',
    shortName: 'Comms',
    description: 'Read and drive the Herdr coding agents on the home server.',
    icons: {
      any192: '/icon-192.png',
      any512: '/icon-512.png',
      maskable512: '/icon-maskable-512.png',
      appleTouch: '/apple-touch-icon.png',
    },
  });

// The version this build is for (ADR 0017): the release tarball sets COMMS_VERSION; any other
// build is `dev`, which never asks an installed app to reload. The build target reads the variable
// as an input, so Nx never replays a build made for another version. The dev server and the tests
// leave it out and run as `dev`.
const APP_VERSION = process.env['COMMS_VERSION'] ?? 'dev';

export default defineConfig(({ command }) => ({
  root: import.meta.dirname,
  define: command === 'build' ? { __APP_VERSION__: JSON.stringify(APP_VERSION) } : {},
  cacheDir: '../../node_modules/.vite/apps/comms-web',
  plugins: [tanstackRouter(), react(), ...(command === 'build' ? pwa() : [])],
  resolve: { conditions: ['@pocket-comms/source'] },
  server: {
    host: '127.0.0.1',
    port: 4200,
    proxy: {
      '/api': {
        target: API_URL,
        // The server takes the token only on its own host name.
        changeOrigin: true,
        configure: (proxy) =>
          proxy.on('proxyReq', (request) => {
            const token = accessToken();
            if (token !== undefined) request.setHeader('authorization', `Bearer ${token}`);
          }),
      },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    name: 'comms-web',
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
    // Ends every test the same way: see `endTest` in src/testing.tsx.
    setupFiles: ['src/test-setup.ts'],
    // Longer than the five seconds a `findBy` waits (see testing.tsx), so a slow first render on a
    // busy runner fails on what it waited for, not on the test's own timeout.
    testTimeout: 15_000,
    // The installed design package imports its own CSS, which Node cannot load; Vite can (ADR 0009).
    server: { deps: { inline: ['@smotastic/pocket-design'] } },
    coverage: { reportsDirectory: './test-output/vitest/coverage', provider: 'v8' },
  },
}));
