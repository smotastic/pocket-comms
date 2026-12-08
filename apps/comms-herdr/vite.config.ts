import { defineConfig } from 'vitest/config';

// The Herdr mods: one ES module each, `mods/<mod>/main.js`, in a folder laid out as the Herdr
// app's home (`~/.config/herdr-app`). `herdr-app/` holds the files copied as they are: each mod's
// `mod.json`, the layout, the theme and the background. Herdr provides `gpui-kit`, `gpui-base`
// and `herdr` itself.
//
// A mod is one file, so each mod is its own build: `vite build --mode <mod>`. Modules two mods
// share (such as `git-place.ts`) are then copied into each file, not split into a chunk. The
// default build is pocket-comms; it empties the folder and copies `herdr-app/`.
const MODS: Record<string, string> = {
  'pocket-comms': 'src/main.ts',
  'pocket-sessions': 'src/sessions.ts',
  'pocket-resume': 'src/resume.ts',
  'pocket-agents': 'src/agents.ts',
};

export default defineConfig(({ command, mode }) => {
  // Vite's own modes (`vite build` alone, tests, tools that read this file) mean pocket-comms;
  // any other mode must name a mod.
  const own = ['production', 'development', 'test'].includes(mode);
  const mod = own ? 'pocket-comms' : mode;
  if (command === 'build' && !(mod in MODS)) throw new Error(`No Herdr mod is called ${mod}.`);
  const first = mod === 'pocket-comms';
  return {
    root: import.meta.dirname,
    cacheDir: '../../node_modules/.vite/apps/comms-herdr',
    resolve: { conditions: ['@pocket-comms/source'] },
    publicDir: first ? 'herdr-app' : false,
    build: {
      outDir: 'dist/herdr-app',
      emptyOutDir: first,
      target: 'es2022',
      minify: false,
      lib: {
        entry: MODS[mod] ?? 'src/main.ts',
        formats: ['es'],
        fileName: () => `mods/${mod}/main.js`,
      },
      rollupOptions: { external: ['gpui-kit', 'gpui-base', 'herdr'] },
    },
    test: {
      name: 'comms-herdr',
      environment: 'node',
      include: ['src/**/*.spec.ts'],
      coverage: { reportsDirectory: './test-output/vitest/coverage', provider: 'v8' },
    },
  };
});
