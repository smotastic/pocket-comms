import { describe, expect, it } from 'vitest';
import { dirname, join } from 'node:path';
import { install, status, type System } from './commands.js';
import type { Platform } from './service.js';

/**
 * A machine in memory: files, folders, links, the programs it ran, and the server's answers.
 */
interface FakeMachine {
  readonly system: System;
  readonly files: Map<string, string>;
  readonly folders: Map<string, number>;
  readonly links: Map<string, string>;
  /** Every program run, as `program arg…`. */
  readonly ran: Array<string>;
  readonly out: Array<string>;
  readonly err: Array<string>;
  readonly skills: Array<string>;
  /** The answer of a program run, by `program arg…` prefix; the default is code 0. */
  readonly answers: Map<string, { code: number; output: string }>;
  /** The server's answers, one per probe; the last one repeats. */
  probes: Array<number>;
  /** The release a probe sees: what `current` points at when the probe runs. */
  readonly probedReleases: Array<string | undefined>;
}

const HOME = '/home/owner';
const CONFIG = `${HOME}/.config/pocket-comms/comms.env`;
const INSTALL = `${HOME}/.local/share/pocket-comms`;

const fakeMachine = (platform: Platform, nodeVersion = '26.1.0'): FakeMachine => {
  const files = new Map<string, string>();
  const folders = new Map<string, number>();
  const links = new Map<string, string>();
  const ran: Array<string> = [];
  const out: Array<string> = [];
  const err: Array<string> = [];
  const skills: Array<string> = [];
  const answers = new Map<string, { code: number; output: string }>();
  const probedReleases: Array<string | undefined> = [];
  let clock = 0;

  const resolve = (path: string): string => {
    for (const [link, target] of links) {
      if (path === link) return target;
      if (path.startsWith(`${link}/`)) return target + path.slice(link.length);
    }
    return path;
  };
  const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
  const moveTree = (from: string, to: string, keep: boolean) => {
    for (const [path, text] of [...files]) {
      if (!under(path, from)) continue;
      files.set(to + path.slice(from.length), text);
      if (!keep) files.delete(path);
    }
    for (const [path] of [...folders]) {
      if (!under(path, from)) continue;
      folders.set(to + path.slice(from.length), ++clock);
      if (!keep) folders.delete(path);
    }
    folders.set(to, ++clock);
  };

  const machine: FakeMachine = {
    files,
    folders,
    links,
    ran,
    out,
    err,
    skills,
    answers,
    probes: [403],
    probedReleases,
    system: {
      platform,
      home: HOME,
      uid: 501,
      node: { path: '/usr/local/bin/node', version: nodeVersion },
      env: { PATH: '/usr/bin:/bin' },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      readText: (path) => files.get(resolve(path)),
      writeText: (path, text) => {
        folders.set(dirname(path), ++clock);
        files.set(resolve(path), text);
      },
      ensureFolder: (path) => void folders.set(path, ++clock),
      exists: (path) => files.has(resolve(path)) || folders.has(resolve(path)),
      copyFolder: (from, to) => moveTree(from, to, true),
      move: (from, to) => moveTree(from, to, false),
      remove: (path) => {
        for (const key of [...files.keys()]) if (under(key, path)) files.delete(key);
        for (const key of [...folders.keys()]) if (under(key, path)) folders.delete(key);
      },
      folders: (folder) =>
        [...folders]
          .filter(([path]) => dirname(path) === folder)
          .map(([path, modified]) => ({ name: path.slice(folder.length + 1), modified })),
      linkTarget: (link) => links.get(link),
      pointLink: (link, target) => void links.set(link, target),
      run: (program, args) => {
        const line = [program, ...args].join(' ');
        ran.push(line);
        for (const [prefix, answer] of answers) if (line.startsWith(prefix)) return answer;
        return { code: 0, output: '' };
      },
      probe: async (port) => {
        void port;
        probedReleases.push(links.get(`${INSTALL}/current`));
        const [next, ...rest] = machine.probes;
        if (rest.length > 0) machine.probes = rest;
        return next ?? 0;
      },
      sleep: async () => undefined,
      linkSkills: (from) => void skills.push(resolve(from)),
      tempFolder: (parent) => {
        const folder = join(parent, `tmp-${++clock}`);
        folders.set(folder, clock);
        return folder;
      },
    },
  };
  return machine;
};

/** An unpacked release tarball at `folder`. */
const unpackedRelease = (machine: FakeMachine, folder: string, version: string) => {
  machine.folders.set(folder, 0);
  machine.files.set(`${folder}/VERSION`, `${version}\n`);
  machine.files.set(`${folder}/dist/main.js`, '// server');
  machine.files.set(`${folder}/dist/migrate.js`, '// migrate');
};

const SOURCE = '/tmp/pocket-comms-0.12.0';
const CURRENT = `${INSTALL}/current`;
const RELEASES = `${INSTALL}/releases`;

/** A machine with an unpacked 0.12.0 and a configuration file. */
const ready = (platform: Platform, config = 'COMMS_ALLOWED_LOGIN=someone@\nCOMMS_PORT=4500\n') => {
  const machine = fakeMachine(platform);
  unpackedRelease(machine, SOURCE, '0.12.0');
  machine.files.set(CONFIG, config);
  return machine;
};

describe.each(['darwin', 'linux'] as const)('install on %s', (platform) => {
  it('copies the release, migrates, switches current, links the skills, starts the service and waits for 403', async () => {
    const machine = ready(platform);
    machine.probes = [0, 0, 403];

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.files.get(`${RELEASES}/0.12.0/VERSION`)).toBe('0.12.0\n');
    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.12.0`);
    expect(machine.ran).toContain(`/usr/local/bin/node ${RELEASES}/0.12.0/dist/migrate.js`);
    expect(machine.skills).toEqual([`${RELEASES}/0.12.0/skills`]);
    expect(machine.probedReleases).toHaveLength(3);
    expect(machine.out).toContain('Pocket Comms 0.12.0 runs on 127.0.0.1:4500.');
    expect(machine.err).toEqual([]);
  });

  it('migrates before it switches current', async () => {
    const machine = ready(platform);
    machine.answers.set('/usr/local/bin/node', { code: 1, output: 'connection refused' });

    expect(await install(machine.system, SOURCE)).toBe(1);

    expect(machine.links.has(CURRENT)).toBe(false);
    expect(machine.ran.some((line) => /launchctl|systemctl/u.test(line))).toBe(false);
    expect(machine.err).toEqual(['The migration failed; the service is unchanged.']);
  });

  it('fails and names the log when the server does not answer 403 within 10 seconds', async () => {
    const machine = ready(platform);
    machine.probes = [0];

    expect(await install(machine.system, SOURCE)).toBe(1);

    expect(machine.probedReleases).toHaveLength(20);
    expect(machine.err[0]).toMatch(
      /does not answer 403 on 127\.0\.0\.1:4500; see .*server\.log\./u,
    );
  });

  it('changes nothing but the service when the release is installed already', async () => {
    const machine = ready(platform);
    await install(machine.system, SOURCE);
    machine.files.set(`${RELEASES}/0.12.0/marker`, 'kept');

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.files.get(`${RELEASES}/0.12.0/marker`)).toBe('kept');
  });

  it.each([
    ['no configuration file', undefined, /comms\.env does not exist/u],
    ['no allowed login', 'COMMS_PORT=4500\n', /Set COMMS_ALLOWED_LOGIN in .*comms\.env/u],
    ['a bad line', 'COMMS_ALLOWED_LOGIN=a@\nnonsense\n', /Line 2 of the configuration file/u],
    ['a bad port', 'COMMS_ALLOWED_LOGIN=a@\nCOMMS_PORT=web\n', /COMMS_PORT is not a port number/u],
  ])('stops before it changes anything with %s', async (_, config, message) => {
    const machine = ready(platform);
    if (config === undefined) machine.files.delete(CONFIG);
    else machine.files.set(CONFIG, config);

    expect(await install(machine.system, SOURCE)).toBe(1);

    expect(machine.err[0]).toMatch(message);
    expect(machine.folders.has(RELEASES)).toBe(false);
    expect(machine.links.size).toBe(0);
  });

  it('stops on an old Node.js and without git', async () => {
    const old = fakeMachine(platform, '24.1.0');
    unpackedRelease(old, SOURCE, '0.12.0');
    old.files.set(CONFIG, 'COMMS_ALLOWED_LOGIN=a@\n');
    expect(await install(old.system, SOURCE)).toBe(1);
    expect(old.err).toEqual(['Pocket Comms needs Node.js 26 or newer; this is 24.1.0.']);

    const noGit = ready(platform);
    noGit.answers.set('git --version', { code: -1, output: '' });
    expect(await install(noGit.system, SOURCE)).toBe(1);
    expect(noGit.err).toEqual(['git is not installed.']);
  });

  it('refuses a folder that is not an unpacked tarball', async () => {
    const machine = ready(platform);

    expect(await install(machine.system, '/tmp/elsewhere')).toBe(1);
    expect(machine.err[0]).toContain('has no VERSION file');
  });
});

describe('install writes the service', () => {
  it('as a launchd agent on macOS, replacing a loaded one', async () => {
    const machine = ready('darwin');
    // Loaded twice, then gone after the bootout.
    let prints = 0;
    machine.answers.set('launchctl print', { code: 0, output: '' });
    const run = machine.system.run;
    (machine.system as { run: System['run'] }).run = (program, args, env) => {
      const answer = run(program, args, env);
      const gone = program === 'launchctl' && args[0] === 'print' && ++prints > 2;
      return gone ? { code: 113, output: '' } : answer;
    };

    expect(await install(machine.system, SOURCE)).toBe(0);

    const plist = machine.files.get(`${HOME}/Library/LaunchAgents/dev.pocket-comms.server.plist`);
    expect(plist).toContain(`<string>${CURRENT}/dist/main.js</string>`);
    expect(plist).toContain(`<string>${CONFIG}</string>`);
    expect(plist).toContain('<string>/usr/local/bin:/usr/bin:/bin</string>');
    expect(machine.ran.filter((line) => line.startsWith('launchctl'))).toEqual([
      'launchctl print gui/501/dev.pocket-comms.server',
      'launchctl bootout gui/501/dev.pocket-comms.server',
      'launchctl print gui/501/dev.pocket-comms.server',
      'launchctl print gui/501/dev.pocket-comms.server',
      `launchctl bootstrap gui/501 ${HOME}/Library/LaunchAgents/dev.pocket-comms.server.plist`,
    ]);
    expect(machine.folders.has(`${HOME}/Library/Logs/pocket-comms`)).toBe(true);
  });

  it('as a systemd user unit on Linux', async () => {
    const machine = ready('linux');

    expect(await install(machine.system, SOURCE)).toBe(0);

    const unit = machine.files.get(`${HOME}/.config/systemd/user/pocket-comms.service`);
    expect(unit).toContain(`"${CURRENT}/dist/main.js"`);
    expect(unit).toContain(`Environment="COMMS_CONFIG=${CONFIG}"`);
    expect(machine.ran.filter((line) => line.startsWith('systemctl'))).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable pocket-comms.service',
      'systemctl --user restart pocket-comms.service',
    ]);
  });

  it("and fails with systemctl's words when it refuses", async () => {
    const machine = ready('linux');
    machine.answers.set('systemctl --user enable', {
      code: 1,
      output: 'Failed to connect to bus\n',
    });

    expect(await install(machine.system, SOURCE)).toBe(1);
    expect(machine.err).toEqual([
      'systemctl --user enable pocket-comms.service failed: Failed to connect to bus',
    ]);
  });
});

describe('status', () => {
  it('shows the version, the service, the server, the configuration and tailscale serve', async () => {
    const machine = ready('linux');
    await install(machine.system, SOURCE);
    machine.out.length = 0;
    machine.answers.set('tailscale serve status', {
      code: 0,
      output: 'https://box.tailnet.ts.net (tailnet only)\n|-- / proxy http://127.0.0.1:4500\n',
    });

    expect(await status(machine.system)).toBe(0);

    expect(machine.out).toEqual([
      'Version: 0.12.0',
      `Service: loaded (${HOME}/.config/systemd/user/pocket-comms.service)`,
      'Server: up on 127.0.0.1:4500',
      `Configuration: ${CONFIG}`,
      `Log: ${HOME}/.local/state/pocket-comms/server.log`,
      'tailscale serve:',
      '  https://box.tailnet.ts.net (tailnet only)',
      '  |-- / proxy http://127.0.0.1:4500',
    ]);
  });

  it('says what is missing on a machine without an install or Tailscale', async () => {
    const machine = fakeMachine('darwin');
    machine.probes = [0];
    machine.answers.set('launchctl print', { code: 113, output: '' });
    machine.answers.set('tailscale', { code: -1, output: '' });

    expect(await status(machine.system)).toBe(0);

    expect(machine.out).toEqual([
      'Version: not installed',
      `Service: not loaded (${HOME}/Library/LaunchAgents/dev.pocket-comms.server.plist)`,
      'Server: not answering on 127.0.0.1:4410',
      `Configuration: ${CONFIG} (missing)`,
      `Log: ${HOME}/Library/Logs/pocket-comms/server.log`,
    ]);
  });
});
