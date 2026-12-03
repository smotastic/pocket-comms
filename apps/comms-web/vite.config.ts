import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { join, resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The comms server of `apps/comms-server` (`nx run comms-server:dev`).
const API_URL = process.env['API_URL'] ?? 'http://127.0.0.1:4410';

// In production `tailscale serve` adds the caller's Tailscale login, which the server requires.
// The dev server stands in for it: it listens on this machine only and adds the allowed login.
const LOGIN = process.env['COMMS_ALLOWED_LOGIN'] ?? 'smotastic@';
const DEV_LOGIN = LOGIN.endsWith('@') ? `${LOGIN}dev` : LOGIN;

/**
 * The service worker, `src/sw.ts`, bundled on its own into one classic script at `/sw.js`: a worker
 * registered as a classic script cannot import the chunks it would share with the page. The dev
 * server bundles it on each request; the build writes it next to the page.
 */
const serviceWorker = (): Plugin => {
  let outDir = '';
  const bundle = async (write: boolean) => {
    const output = await build({
      configFile: false,
      root: import.meta.dirname,
      logLevel: 'warn',
      publicDir: false,
      build: {
        write,
        outDir,
        emptyOutDir: false,
        lib: { entry: join(import.meta.dirname, 'src/sw.ts'), formats: ['iife'], name: 'sw' },
        rollupOptions: { output: { entryFileNames: 'sw.js' } },
      },
    });
    const [first] = Array.isArray(output) ? output : [output];
    const chunks = first !== undefined && 'output' in first ? first.output : [];
    const [chunk] = chunks;
    // A worker without its handlers would get pushes and show none, and lose the subscription.
    if (chunks.length !== 1 || chunk?.type !== 'chunk' || !chunk.code.includes('push')) {
      throw new Error('The service worker did not bundle into one script.');
    }
    return chunk.code;
  };
  return {
    name: 'comms:service-worker',
    configResolved: (config) => {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer: (server) => {
      server.middlewares.use('/sw.js', (_request, response, next) => {
        bundle(false).then((code) => {
          response.setHeader('content-type', 'text/javascript');
          response.end(code);
        }, next);
      });
    },
    writeBundle: async () => {
      await bundle(true);
    },
  };
};

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/comms-web',
  plugins: [tanstackRouter(), react(), serviceWorker()],
  resolve: { conditions: ['@pocket-comms/source'] },
  server: {
    host: '127.0.0.1',
    port: 4200,
    // PROTOTYPE (issue #181): `pnpm prototype` is opened through tailscale serve.
    ...(process.env['VITE_PROTOTYPE_FAKE'] === '1' ? { allowedHosts: ['.ts.net'] } : {}),
    proxy: { '/api': { target: API_URL, headers: { 'tailscale-user-login': DEV_LOGIN } } },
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
});
