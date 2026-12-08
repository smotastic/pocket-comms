// Packs the Herdr mods of Pocket Comms (spec 057, ADR 0027): the built `apps/comms-herdr`, laid
// out as the Herdr app's home, with this instance's address in the layout, as a gzipped tar on
// stdout. Run it from the repository's root as `pnpm --silent herdr:pack`; on the MacBook:
//   ssh <host> "zsh -lc 'cd <checkout> && pnpm --silent herdr:pack'" | tar -xz -C ~/.config/herdr-app
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const built = join(root, 'apps/comms-herdr/dist/herdr-app');
const fail = (message) => {
  process.stderr.write(`herdr:pack: ${message}\n`);
  process.exit(1);
};

const tailnetName = () => {
  try {
    const status = execFileSync('tailscale', ['status', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(status).Self?.DNSName;
  } catch {
    return undefined;
  }
};

if (process.stdout.isTTY) fail('the tar goes to stdout: pipe it into `tar -xz`.');

// The build's own output goes to stderr, so stdout carries only the tar. The server's build gives
// the address rules the released `pocket-comms herdr` uses too.
execFileSync(
  'pnpm',
  ['exec', 'nx', 'run-many', '-t', 'build', '-p', 'comms-herdr', 'comms-server'],
  {
    cwd: root,
    stdio: ['ignore', process.stderr, process.stderr],
  },
);
if (!existsSync(built)) fail(`the build wrote no ${built}.`);

const { herdrServer, withServer } = await import(
  pathToFileURL(join(root, 'apps/comms-server/dist/cli/herdr.js')).href
);
// COMMS_TOKEN: the local access token of a server without Tailscale (ADR 0029).
const token = process.env['COMMS_TOKEN']?.trim() || undefined;
const found = herdrServer({
  server: process.env['COMMS_URL'],
  tailnetName: tailnetName(),
  tailscaleLogin: true,
  port: 4410,
  token: undefined,
  local: false,
});
if (found === undefined) fail('no server address: set COMMS_URL or log this host in to Tailscale.');
const target = token === undefined ? found : { ...found, token };
const server = target.server;

const stage = mkdtempSync(join(tmpdir(), 'herdr-pack-'));
try {
  cpSync(built, stage, { recursive: true });
  // `herdr-app check` writes editor files (jsconfig.json, gpui-kit.d.ts) into the mod it checks;
  // Herdr writes its own on the Mac.
  for (const mod of readdirSync(join(stage, 'mods'))) {
    for (const file of ['jsconfig.json', 'gpui-kit.d.ts']) {
      rmSync(join(stage, 'mods', mod, file), { force: true });
    }
  }
  const layoutFile = join(stage, 'layouts/pocket-comms.json');
  const layout = JSON.parse(readFileSync(layoutFile, 'utf8'));
  // A layout with the token is for its owner only; the tar keeps the mode.
  writeFileSync(layoutFile, `${JSON.stringify(withServer(layout, target), null, 2)}\n`, {
    mode: token === undefined ? 0o644 : 0o600,
  });
  if (token !== undefined) chmodSync(layoutFile, 0o600);
  // Only the folders, not the stage itself, so extracting leaves the home folder's own mode alone;
  // no macOS metadata files either.
  execFileSync('tar', ['-cz', '-C', stage, 'mods', 'layouts', 'themes', 'backgrounds'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  process.stderr.write(`herdr:pack: packed for ${server}\n`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
