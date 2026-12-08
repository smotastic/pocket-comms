import { defineConfig } from 'vitest/config';

// The Herdr mods: one ES module each, `mods/<mod>/main.js` (pocket-comms, pocket-sessions and
// pocket-resume), in a folder laid out as the Herdr app's home (`~/.config/herdr-app`).
// `herdr-app/` holds the files copied as they are: each mod's `mod.json`, the layout, the theme
// and the background. Herdr provides `gpui-kit`, `gpui-base`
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
    // One entry per mod; each is one file in its own mod folder, with no shared chunks.
    lib: {
      entry: {
        'pocket-comms': 'src/main.ts',
        'pocket-sessions': 'src/sessions.ts',
        'pocket-resume': 'src/resume.ts',
      },
      formats: ['es'],
      fileName: (_format, entry) => `mods/${entry}/main.js`,
    },
    rollupOptions: { external: ['gpui-kit', 'gpui-base', 'herdr'] },
  },
  test: {
    name: 'comms-herdr',
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: { reportsDirectory: './test-output/vitest/coverage', provider: 'v8' },
  },
});
