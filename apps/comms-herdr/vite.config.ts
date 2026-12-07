import { defineConfig } from 'vitest/config';

// The Herdr mod: one ES module, `mods/pocket-comms/main.js`, in a folder laid out as the Herdr
// app's home (`~/.config/herdr-app`). `herdr-app/` holds the files copied as they are: the mod's
// `mod.json`, the layout, the theme and the background. Herdr provides `gpui-kit`, `gpui-base`
// and `herdr` itself.
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/comms-herdr',
  resolve: { conditions: ['@pocket-comms/source'] },
  publicDir: 'herdr-app',
  build: {
    outDir: 'dist/herdr-app',
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    lib: { entry: 'src/main.ts', formats: ['es'], fileName: () => 'mods/pocket-comms/main.js' },
    rollupOptions: { external: ['gpui-kit', 'gpui-base', 'herdr'] },
  },
  test: {
    name: 'comms-herdr',
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: { reportsDirectory: './test-output/vitest/coverage', provider: 'v8' },
  },
});
