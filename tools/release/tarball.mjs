// Builds the release tarball (spec 044, ADR 0025): dist/release/pocket-comms-<version>.tar.gz,
// the server with its production dependencies, the built web app, the skills, the mission
// settings, the `pocket-comms` command and the configuration template. Run it from the
// repository's root as `pnpm release:tarball`; it prints the tarball's path last.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { releaseVersion } from './version.mjs';

const root = process.cwd();
const run = (program, args, options = {}) =>
  execFileSync(program, args, { cwd: root, stdio: 'inherit', ...options });
const read = (program, args) =>
  execFileSync(program, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

const tagOfHead = () => {
  // A tag-triggered CI run names its tag; otherwise ask git.
  const ref = process.env['GITHUB_REF_NAME'];
  if (process.env['GITHUB_REF_TYPE'] === 'tag' && ref !== undefined) return ref;
  try {
    return read('git', ['describe', '--tags', '--exact-match', '--match', 'comms-v*', 'HEAD']);
  } catch {
    return undefined;
  }
};

const version = releaseVersion({
  tag: tagOfHead(),
  sha: read('git', ['rev-parse', '--short', 'HEAD']),
});
const name = `pocket-comms-${version}`;
const out = join(root, 'dist', 'release');
const stage = join(out, name);
const tarball = join(out, `${name}.tar.gz`);

if (!existsSync(join(root, 'pnpm-workspace.yaml'))) {
  throw new Error('Run pnpm release:tarball from the repository root.');
}

rmSync(stage, { recursive: true, force: true });
rmSync(tarball, { force: true });
mkdirSync(out, { recursive: true });

// The web app is built for this version, so an installed app reloads once the server runs another
// one (pocket-factory ADR 0017); the server reads it from the VERSION file written below.
run(
  'pnpm',
  ['exec', 'nx', 'run-many', '-t', 'build', '-p', 'comms-server', 'comms-web', 'comms-herdr'],
  {
    env: { ...process.env, NX_DAEMON: 'false', COMMS_VERSION: version },
  },
);

// The server's package with its production dependencies, the workspace packages included, as
// pnpm's relative links. `--legacy`: the workspace does not inject its packages.
run('pnpm', ['--filter', '@pocket-comms/comms-server', 'deploy', '--legacy', '--prod', stage], {
  env: { ...process.env, CI: 'true', HUSKY: '0' },
});
// `pnpm deploy` records a production-only install in the workspace's own node_modules state;
// restore the workspace's install so later pnpm commands do not try to reinstall it.
run('pnpm', ['install', '--frozen-lockfile', '--offline'], {
  env: { ...process.env, CI: 'true', HUSKY: '0' },
});

// What the release does not need: sources, tests, the development database and Nx settings.
for (const entry of [
  'src',
  'api',
  'docker-compose.yml',
  'project.json',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.spec.json',
  'test-output',
  'out-tsc',
]) {
  rmSync(join(stage, entry), { recursive: true, force: true });
}
for (const entry of readdirSync(join(stage, 'dist'))) {
  if (entry.endsWith('.tsbuildinfo')) rmSync(join(stage, 'dist', entry));
}

cpSync(join(root, 'apps', 'comms-web', 'dist'), join(stage, 'web'), { recursive: true });
// The Herdr mod, its layout, theme and background, which `pocket-comms herdr` hands out (ADR 0027).
cpSync(join(root, 'apps', 'comms-herdr', 'dist', 'herdr-app'), join(stage, 'herdr-app'), {
  recursive: true,
});
// `herdr-app check` writes editor files into the mod it checks; Herdr writes its own.
for (const mod of readdirSync(join(stage, 'herdr-app', 'mods'))) {
  for (const file of ['jsconfig.json', 'gpui-kit.d.ts']) {
    rmSync(join(stage, 'herdr-app', 'mods', mod, file), { force: true });
  }
}
chmodSync(join(stage, 'bin', 'pocket-comms'), 0o755);
writeFileSync(join(stage, 'VERSION'), `${version}\n`);
// The Claude Code plugin the install connects (ADR 0025) carries the release's version.
const pluginManifest = join(
  stage,
  'claude-plugin',
  'plugins',
  'pocket-comms',
  '.claude-plugin',
  'plugin.json',
);
writeFileSync(
  pluginManifest,
  `${JSON.stringify({ ...JSON.parse(readFileSync(pluginManifest, 'utf8')), version }, null, 2)}\n`,
);

for (const required of [
  'dist/main.js',
  'dist/migrate.js',
  'dist/pocket-comms.js',
  'web/index.html',
  'skills',
  'mission/claude-settings.json',
  'claude-plugin/.claude-plugin/marketplace.json',
  'herdr-app/mods/pocket-comms',
  'herdr-app/mods/pocket-sessions',
  'herdr-app/mods/pocket-resume',
  'herdr-app/mods/pocket-agents',
  'herdr-app/layouts/pocket-comms.json',
  'claude-plugin/plugins/pocket-comms/hooks/hooks.json',
  'node_modules/effect',
]) {
  if (!existsSync(join(stage, required))) throw new Error(`The release has no ${required}.`);
}

run('tar', ['-czf', tarball, '-C', out, name]);
console.log(tarball);
