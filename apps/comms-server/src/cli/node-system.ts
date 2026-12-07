import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { instanceSettingsOf } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { openSettings } from '../settings.js';
import { linkSkills } from '../skills.js';
import {
  UNPACK_PREFIX,
  type OpenedSettings,
  type SettingsFolder,
  type System,
} from './commands.js';
import type { Platform } from './service.js';

// The `pocket-comms` command's machine: the real file system, programs and network.

const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const PROBE_TIMEOUT = 2_000;

export const nodeSystem = (platform: Platform): System => ({
  platform,
  home: homedir(),
  uid: process.getuid?.() ?? 0,
  // The `node` of the PATH, which `bin/pocket-comms` names: a stable link, where the running
  // binary may be a versioned path a package manager removes on its next upgrade.
  node: {
    path: process.env['POCKET_COMMS_NODE']?.trim() || process.execPath,
    version: process.versions.node,
  },
  env: process.env,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  readText: (path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  },
  writeText: (path, text, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, mode === undefined ? undefined : { mode });
  },
  ensureFolder: (path) => void mkdirSync(path, { recursive: true }),
  exists: (path) => {
    try {
      statSync(path);
      return true;
    } catch {
      return false;
    }
  },
  // pnpm's node_modules is made of relative links; they are copied as they are.
  copyFolder: (from, to) => {
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true });
  },
  move: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  folders: (folder) => {
    try {
      return readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({
          name: entry.name,
          modified: statSync(join(folder, entry.name)).mtimeMs,
        }));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  },
  linkTarget: (link) => {
    try {
      return readlinkSync(link);
    } catch {
      return undefined;
    }
  },
  // A new link renamed over the old one: `current` is never missing in between.
  pointLink: (link, target) => {
    const next = `${link}.next`;
    rmSync(next, { force: true });
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, next);
    renameSync(next, link);
  },
  run: (program, args, env) => {
    const result = spawnSync(program, [...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, ...env },
    });
    if (result.error !== undefined) {
      return { code: isMissing(result.error) ? -1 : 1, output: String(result.error) };
    }
    return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
  },
  probe: async (port) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT),
      });
      return response.status;
    } catch {
      return 0;
    }
  },
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  linkSkills: (from) => {
    const report = linkSkills({
      from,
      targets: [join(homedir(), '.claude', 'skills'), join(homedir(), '.pi', 'agent', 'skills')],
    });
    for (const path of report.conflicts) {
      console.error(`Skill not linked, a different skill has this name: ${path}`);
    }
  },
  tempFolder: (parent) => {
    mkdirSync(parent, { recursive: true });
    return mkdtempSync(join(parent, UNPACK_PREFIX));
  },
  settings: settingsFolder(),
  isTerminal: () => process.stdout.isTTY === true,
  copyInto: (from, to) => cpSync(from, to, { recursive: true, force: true }),
  streamTar: (folder, entries) => {
    const result = spawnSync('tar', ['-cz', '-C', folder, ...entries], {
      stdio: ['ignore', 'inherit', 'inherit'],
      // No macOS metadata files in the tar.
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    if (result.status !== 0) throw new Error(`tar failed with ${String(result.status)}.`);
  },
  ask: async (question) => {
    if (process.stdin.isTTY !== true) return undefined;
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await prompt.question(question);
    } finally {
      prompt.close();
    }
  },
  loginLink: async (port, token) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/access/login-links`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(PROBE_TIMEOUT),
      });
      if (!response.ok) return undefined;
      const body: unknown = await response.json();
      return typeof body === 'object' &&
        body !== null &&
        'url' in body &&
        typeof body.url === 'string'
        ? body.url
        : undefined;
    } catch {
      return undefined;
    }
  },
});

/** The settings folder the environment names, through the server's own store. */
const settingsFolder = (): SettingsFolder => {
  const folderOf = () => {
    const named = process.env['COMMS_SETTINGS_DIR']?.trim() ?? '';
    return named === '' ? join(homedir(), '.config', 'pocket-comms') : resolve(named);
  };
  const facts = (
    folder: string,
    values: Readonly<Partial<Record<string, string>>>,
    fresh: boolean,
    imported: ReadonlyArray<string>,
  ): OpenedSettings => {
    const settings = instanceSettingsOf(values, {}, homedir());
    return { folder, fresh, imported, port: settings.port, allowedLogin: settings.allowedLogin };
  };
  return {
    open: () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { boot, opened } = yield* openSettings(process.env, homedir());
          const current = yield* opened.settings.current;
          return facts(boot.settingsDir, current.values, opened.fresh, opened.imported);
        }),
      ),
    peek: () => {
      const folder = folderOf();
      try {
        const file: unknown = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
        const values =
          typeof file === 'object' &&
          file !== null &&
          'values' in file &&
          typeof file.values === 'object' &&
          file.values !== null
            ? Object.fromEntries(
                Object.entries(file.values).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string',
                ),
              )
            : {};
        return facts(folder, values, false, []);
      } catch {
        return undefined;
      }
    },
    save: (values) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { opened } = yield* openSettings(process.env, homedir());
          yield* opened.settings.save({ values });
        }),
      ),
    accessToken: () => {
      try {
        const token = readFileSync(join(folderOf(), 'access-token'), 'utf8').trim();
        return token === '' ? undefined : token;
      } catch {
        return undefined;
      }
    },
  };
};
