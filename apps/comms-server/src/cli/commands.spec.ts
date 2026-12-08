import { describe, expect, it } from 'vitest';
import { dirname, join } from 'node:path';
import { herdr, install, open, status, uninstall, upgrade, type System } from './commands.js';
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
  /** The settings folder: whether it has a settings file, its values and the access token. */
  readonly settings: { exists: boolean; values: Record<string, string>; token?: string };
  /** The owner's answers, in order; none left means no terminal. */
  replies: Array<string>;
  readonly asked: Array<string>;
  /** Whether stdout is a terminal. */
  terminal: boolean;
  /** Each tar written to stdout: its entries and the layout it carried, with its mode. */
  readonly tars: Array<{
    entries: ReadonlyArray<string>;
    layout: string | undefined;
    mode: number | undefined;
  }>;
}

const HOME = '/home/owner';
const CONFIG = `${HOME}/.config/pocket-comms/comms.env`;
const SETTINGS = `${HOME}/.config/pocket-comms`;
const INSTALL = `${HOME}/.local/share/pocket-comms`;

const fakeMachine = (platform: Platform, nodeVersion = '26.1.0'): FakeMachine => {
  const files = new Map<string, string>();
  const folders = new Map<string, number>();
  const links = new Map<string, string>();
  const ran: Array<string> = [];
  const out: Array<string> = [];
  const err: Array<string> = [];
  const skills: Array<string> = [];
  const answers = new Map<string, { code: number; output: string }>([
    // Neither Claude Code nor Pi, unless a test installs them.
    ['claude', { code: -1, output: '' }],
    ['pi', { code: -1, output: '' }],
  ]);
  const probedReleases: Array<string | undefined> = [];
  const settings: FakeMachine['settings'] = { exists: false, values: {} };
  const asked: Array<string> = [];
  const modes = new Map<string, number>();
  let clock = 0;
  const KEYS = { COMMS_PORT: 'port', COMMS_ALLOWED_LOGIN: 'allowedLogin' } as const;
  const opened = (fresh: boolean, imported: ReadonlyArray<string>) => ({
    folder: SETTINGS,
    fresh,
    imported,
    port: Number(settings.values['port'] ?? '4410'),
    allowedLogin: settings.values['allowedLogin'],
  });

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
    settings,
    replies: [],
    asked,
    terminal: false,
    tars: [],
    system: {
      platform,
      home: HOME,
      uid: 501,
      node: { path: '/usr/local/bin/node', version: nodeVersion },
      env: { PATH: '/usr/bin:/bin' },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      readText: (path) => files.get(resolve(path)),
      writeText: (path, text, mode) => {
        folders.set(dirname(path), ++clock);
        files.set(resolve(path), text);
        if (mode === undefined) modes.delete(resolve(path));
        else modes.set(resolve(path), mode);
      },
      ensureFolder: (path) => void folders.set(path, ++clock),
      exists: (path) => files.has(resolve(path)) || folders.has(resolve(path)),
      copyFolder: (from, to) => moveTree(from, to, true),
      move: (from, to) => moveTree(from, to, false),
      remove: (path) => {
        links.delete(path);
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
        const folder = join(parent, `.unpack-${++clock}`);
        folders.set(folder, clock);
        return folder;
      },
      settings: {
        // The one-time import: the environment, else the configuration file.
        open: async () => {
          if (settings.exists) return opened(false, []);
          const file = Object.fromEntries(
            (files.get(CONFIG) ?? '')
              .split('\n')
              .map((line) => line.split('='))
              .filter((parts): parts is [string, string] => parts.length === 2),
          );
          const imported: Array<string> = [];
          for (const [name, key] of Object.entries(KEYS)) {
            const value = machine.system.env[name] ?? file[name];
            if (value === undefined || value === '') continue;
            settings.values[key] = value;
            imported.push(name);
          }
          settings.exists = true;
          return opened(true, imported);
        },
        peek: () => (settings.exists ? opened(false, []) : undefined),
        save: async (values) => void Object.assign(settings.values, values),
        accessToken: () => settings.token,
      },
      ask: async (question) => {
        asked.push(question);
        return machine.replies.shift();
      },
      isTerminal: () => machine.terminal,
      copyInto: (from, to) => moveTree(from, to, true),
      streamTar: (folder, entries) => {
        const layout = `${folder}/layouts/pocket-comms.json`;
        machine.tars.push({ entries, layout: files.get(layout), mode: modes.get(layout) });
      },
      loginLink: async (port, token) =>
        token === 'access' ? `http://127.0.0.1:${port}/login?token=one-time` : undefined,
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
  machine.files.set(
    `${folder}/claude-plugin/plugins/pocket-comms/hooks/hooks.json`,
    '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"__INSTALL_DIR__/current/dist/claude-hook.js"}]}]}}',
  );
};

/** Claude Code and Pi on the machine; `plugins` is what `claude plugin list` answers. */
const withAgents = (machine: FakeMachine, plugins = '') => {
  machine.answers.delete('claude');
  machine.answers.delete('pi');
  machine.answers.set('claude plugin list', { code: 0, output: plugins });
};

const SOURCE = '/tmp/pocket-comms-0.12.0';
const CURRENT = `${INSTALL}/current`;
const RELEASES = `${INSTALL}/releases`;

/** A machine with an unpacked 0.12.0 and an older configuration file to import. */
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

  it('imports the environment before the configuration file, once', async () => {
    const machine = ready(platform);
    (machine.system as { env: System['env'] }).env = { PATH: '/usr/bin:/bin', COMMS_PORT: '5000' };

    expect(await install(machine.system, SOURCE)).toBe(0);
    expect(machine.out).toContain('Pocket Comms 0.12.0 runs on 127.0.0.1:5000.');
    expect(machine.asked).toEqual([]);
    expect(machine.settings.values).toEqual({ port: '5000', allowedLogin: 'someone@' });
  });

  it('migrates before it switches current', async () => {
    const machine = ready(platform);
    machine.answers.set('/usr/local/bin/node', { code: 1, output: 'connection refused' });

    expect(await install(machine.system, SOURCE)).toBe(1);

    expect(machine.links.has(CURRENT)).toBe(false);
    expect(machine.ran.some((line) => /launchctl|systemctl/u.test(line))).toBe(false);
    expect(machine.err).toEqual(['The migration failed; the service is unchanged.']);
    // The release that failed is not kept as a rollback target.
    expect(machine.folders.has(`${RELEASES}/0.12.0`)).toBe(false);
  });

  it('fails and names the log when the server does not answer 403 within 60 seconds', async () => {
    const machine = ready(platform);
    machine.probes = [0];

    expect(await install(machine.system, SOURCE)).toBe(1);

    expect(machine.probedReleases).toHaveLength(120);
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

  it('asks a new install for the port and the Tailscale login the import did not set', async () => {
    const machine = fakeMachine(platform);
    unpackedRelease(machine, SOURCE, '0.12.0');
    machine.settings.token = 'access';
    machine.replies = ['4600', 'me@github'];

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.asked).toHaveLength(2);
    expect(machine.settings.values).toEqual({ port: '4600', allowedLogin: 'me@github' });
    expect(machine.out).toContain('Pocket Comms 0.12.0 runs on 127.0.0.1:4600.');
    expect(machine.out).toContain(
      'Open Pocket Comms on this machine (the link works once, for 10 minutes): http://127.0.0.1:4600/login?token=one-time',
    );
    expect(machine.out).toContain('Expose it on your tailnet once with: tailscale serve --bg 4600');
  });

  it('takes the flags, and the defaults without a terminal: no Tailscale then', async () => {
    const machine = fakeMachine(platform);
    unpackedRelease(machine, SOURCE, '0.12.0');

    expect(await install(machine.system, SOURCE, { port: '4700' })).toBe(0);

    expect(machine.settings.values).toEqual({ port: '4700' });
    expect(machine.out.some((line) => line.includes('tailscale serve'))).toBe(false);
  });

  it('refuses a bad answer before it changes anything', async () => {
    const machine = fakeMachine(platform);
    unpackedRelease(machine, SOURCE, '0.12.0');

    expect(await install(machine.system, SOURCE, { port: 'web' })).toBe(1);
    expect(machine.err[0]).toBe('The port: Give a port number from 1 to 65535.');
    expect(machine.folders.has(RELEASES)).toBe(false);
  });

  it('keeps an existing settings file and asks nothing', async () => {
    const machine = fakeMachine(platform);
    unpackedRelease(machine, SOURCE, '0.12.0');
    machine.settings.exists = true;
    machine.settings.values['port'] = '4800';

    expect(await install(machine.system, SOURCE, { port: '4900' })).toBe(0);

    expect(machine.asked).toEqual([]);
    expect(machine.settings.values).toEqual({ port: '4800' });
    expect(machine.out).toContain(`The settings in ${SETTINGS} are kept; change them in the app.`);
  });

  it('removes what an interrupted install or upgrade left behind', async () => {
    const machine = ready(platform);
    machine.folders.set(`${INSTALL}/.unpack-old`, 0);
    machine.folders.set(`${RELEASES}/0.11.0.partial`, 0);

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.folders.has(`${INSTALL}/.unpack-old`)).toBe(false);
    expect(machine.folders.has(`${RELEASES}/0.11.0.partial`)).toBe(false);
  });

  it('stops on an old Node.js and without git', async () => {
    const old = fakeMachine(platform, '24.1.0');
    unpackedRelease(old, SOURCE, '0.12.0');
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
  it('says to use a desktop session when launchd refuses the gui domain', async () => {
    const machine = ready('darwin');
    machine.answers.set('launchctl print', { code: 113, output: '' });
    machine.answers.set('launchctl bootstrap', {
      code: 125,
      output: 'Bootstrap failed: 125: Domain does not support specified action\n',
    });

    expect(await install(machine.system, SOURCE)).toBe(1);
    expect(machine.err[0]).toBe(
      'launchctl bootstrap failed: Bootstrap failed: 125: Domain does not support specified action. Run pocket-comms in a desktop session of this user, not over SSH alone.',
    );
  });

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
    expect(plist).toContain('<key>COMMS_SERVICE</key>\n\t\t<string>1</string>');
    expect(plist).not.toContain('COMMS_CONFIG');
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

  it('as a systemd user unit on Linux, with the hint to keep it running without a login', async () => {
    const machine = ready('linux');

    expect(await install(machine.system, SOURCE)).toBe(0);
    expect(machine.out).toContain(
      'To keep it running without a login, run once: loginctl enable-linger $USER',
    );

    const unit = machine.files.get(`${HOME}/.config/systemd/user/pocket-comms.service`);
    expect(unit).toContain(`"${CURRENT}/dist/main.js"`);
    expect(unit).toContain('Environment="COMMS_SERVICE=1"');
    expect(unit).not.toContain('COMMS_CONFIG');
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

describe('the service keeps what the server reads from the environment', () => {
  it('passes the folders, the deploy script, Pi folder and OTLP settings the command saw', async () => {
    const machine = ready('linux');
    (machine.system as { env: System['env'] }).env = {
      PATH: '/usr/bin:/bin',
      COMMS_DEPLOY_SCRIPT: '/srv/cloud/scripts/deploy.sh',
      COMMS_STATE_DIR: '/srv/comms-state',
      PI_CODING_AGENT_DIR: '/srv/pi',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
      COMMS_GITEA_TOKEN: 'never-in-the-unit',
    };

    expect(await install(machine.system, SOURCE)).toBe(0);

    const unit = machine.files.get(`${HOME}/.config/systemd/user/pocket-comms.service`) ?? '';
    expect(unit).toContain('Environment="COMMS_DEPLOY_SCRIPT=/srv/cloud/scripts/deploy.sh"');
    expect(unit).toContain('Environment="COMMS_STATE_DIR=/srv/comms-state"');
    expect(unit).toContain('Environment="PI_CODING_AGENT_DIR=/srv/pi"');
    expect(unit).toContain('Environment="OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318"');
    expect(unit).not.toContain('never-in-the-unit');
  });

  it('passes the extra CA certificates, so a launchd agent behind a corporate proxy reaches TLS hosts', async () => {
    const machine = ready('darwin');
    (machine.system as { env: System['env'] }).env = {
      PATH: '/usr/bin:/bin',
      NODE_EXTRA_CA_CERTS: '/Users/owner/certs/corporate.pem',
    };

    expect(await install(machine.system, SOURCE)).toBe(0);

    const plist = machine.files.get(`${HOME}/Library/LaunchAgents/dev.pocket-comms.server.plist`);
    expect(plist).toContain(
      '<key>NODE_EXTRA_CA_CERTS</key>\n\t\t<string>/Users/owner/certs/corporate.pem</string>',
    );
  });
});

describe('install connects the agents', () => {
  const SETTINGS_FILE = `${HOME}/.claude/settings.json`;
  const PI_LINK = `${HOME}/.pi/agent/extensions/comms-session.js`;

  it('adds the local plugin through current, writes the install folder into it and links Pi', async () => {
    const machine = ready('darwin');
    withAgents(machine);

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.ran).toContain(`claude plugin marketplace add ${CURRENT}/claude-plugin`);
    expect(machine.ran).toContain('claude plugin install pocket-comms@pocket-comms');
    expect(
      machine.files.get(`${RELEASES}/0.12.0/claude-plugin/plugins/pocket-comms/hooks/hooks.json`),
    ).toContain(`${INSTALL}/current/dist/claude-hook.js`);
    expect(machine.links.get(PI_LINK)).toBe(`${CURRENT}/dist/pi-extension.js`);
    expect(machine.out).toContain('Connected Claude Code through the plugin pocket-comms.');
  });

  it('removes the hand-made comms hooks, keeps the others and a copy', async () => {
    const machine = ready('darwin');
    withAgents(machine);
    const handMade = JSON.stringify({
      model: 'opus',
      hooks: {
        Stop: [
          { hooks: [{ type: 'command', command: 'node "/old/dist/claude-hook.js"' }] },
          { hooks: [{ type: 'command', command: 'bash herdr-agent-state.sh' }] },
        ],
      },
    });
    machine.files.set(SETTINGS_FILE, handMade);

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(JSON.parse(machine.files.get(SETTINGS_FILE) ?? '')).toEqual({
      model: 'opus',
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash herdr-agent-state.sh' }] }] },
    });
    expect(machine.files.get(`${SETTINGS_FILE}.bak-pocket-comms`)).toBe(handMade);
  });

  it('leaves a settings file that is not JSON alone, and still connects', async () => {
    const machine = ready('darwin');
    withAgents(machine);
    machine.files.set(SETTINGS_FILE, '{ broken');

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.files.get(SETTINGS_FILE)).toBe('{ broken');
    expect(machine.err[0]).toContain('is not a JSON object');
    expect(machine.ran).toContain('claude plugin install pocket-comms@pocket-comms');
  });

  it('adds nothing when the plugin is connected already, as after an upgrade', async () => {
    const machine = ready('darwin');
    withAgents(machine, 'pocket-comms@pocket-comms\n  Version: 0.12.0');

    expect(await install(machine.system, SOURCE)).toBe(0);

    expect(machine.ran.some((line) => line.startsWith('claude plugin marketplace add'))).toBe(
      false,
    );
  });

  it('touches no agent with --no-agent-hooks, and says which agent is missing', async () => {
    const skipped = ready('darwin');
    withAgents(skipped);
    expect(await install(skipped.system, SOURCE, { agentHooks: false })).toBe(0);
    expect(skipped.ran.some((line) => line.startsWith('claude') || line.startsWith('pi'))).toBe(
      false,
    );

    const bare = ready('linux');
    expect(await install(bare.system, SOURCE)).toBe(0);
    expect(bare.out).toContain('Claude Code is not installed: no hooks for it.');
    expect(bare.out).toContain('Pi is not installed: no extension for it.');
  });

  it('leaves another file at the Pi extension alone', async () => {
    const machine = ready('darwin');
    withAgents(machine);
    machine.files.set(PI_LINK, '// mine');

    expect(await install(machine.system, SOURCE)).toBe(0);
    expect(machine.links.has(PI_LINK)).toBe(false);
    expect(machine.err[0]).toContain('is another file');
  });

  it('removes the plugin, its marketplace and the Pi link on uninstall', async () => {
    const machine = ready('darwin');
    withAgents(machine, 'pocket-comms@pocket-comms');
    machine.answers.set('claude plugin marketplace list', { code: 0, output: '❯ pocket-comms' });
    await install(machine.system, SOURCE);

    expect(await uninstall(machine.system)).toBe(0);

    expect(machine.ran).toContain('claude plugin uninstall pocket-comms@pocket-comms');
    expect(machine.ran).toContain('claude plugin marketplace remove pocket-comms');
    expect(machine.links.has(PI_LINK)).toBe(false);
  });
});

describe('the install folder', () => {
  it('is made absolute when COMMS_INSTALL_DIR is relative', async () => {
    const machine = ready('linux');
    (machine.system as { env: System['env'] }).env = {
      PATH: '/usr/bin:/bin',
      COMMS_INSTALL_DIR: 'comms',
    };

    expect(await install(machine.system, SOURCE)).toBe(0);
    expect(machine.links.get(join(process.cwd(), 'comms', 'current'))).toBe(
      join(process.cwd(), 'comms', 'releases', '0.12.0'),
    );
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
      `Settings: ${SETTINGS}`,
      'Tailscale: for someone@',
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
      'Settings: none yet (the first start makes them)',
      'Tailscale: off (this machine only)',
      `Log: ${HOME}/Library/Logs/pocket-comms/server.log`,
    ]);
  });
});

/** Makes `tar -xzf <tarball> -C <folder>` unpack `version` into the folder. */
const tarballs = (machine: FakeMachine, versions: Record<string, string>) => {
  const run = machine.system.run;
  (machine.system as { run: System['run'] }).run = (program, args, env) => {
    const answer = run(program, args, env);
    const version = versions[args[1] ?? ''];
    if (program === 'tar' && version !== undefined) {
      unpackedRelease(machine, `${args[3]}/pocket-comms-${version}`, version);
    }
    return answer;
  };
};

/** A machine with 0.12.0 installed and running. */
const installed = async (platform: Platform) => {
  const machine = ready(platform);
  await install(machine.system, SOURCE);
  tarballs(machine, {
    '/tmp/pocket-comms-0.13.0.tar.gz': '0.13.0',
    '/tmp/pocket-comms-0.14.0.tar.gz': '0.14.0',
    '/tmp/pocket-comms-0.15.0.tar.gz': '0.15.0',
    '/tmp/pocket-comms-0.16.0.tar.gz': '0.16.0',
  });
  machine.out.length = 0;
  machine.ran.length = 0;
  machine.probedReleases.length = 0;
  return machine;
};

describe.each(['darwin', 'linux'] as const)('upgrade on %s', (platform) => {
  it('unpacks the tarball, migrates with the new release, switches current and restarts', async () => {
    const machine = await installed(platform);

    expect(await upgrade(machine.system, '/tmp/pocket-comms-0.13.0.tar.gz')).toBe(0);

    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.13.0`);
    expect(machine.ran).toContain(`/usr/local/bin/node ${RELEASES}/0.13.0/dist/migrate.js`);
    expect(machine.probedReleases.at(-1)).toBe(`${RELEASES}/0.13.0`);
    expect(machine.out).toContain('Pocket Comms 0.13.0 runs on 127.0.0.1:4500.');
    // The unpacked copy is gone.
    expect([...machine.folders.keys()].some((path) => path.includes('.unpack-'))).toBe(false);
  });

  it('rolls back to the earlier release when the new server does not answer', async () => {
    const machine = await installed(platform);
    // 120 probes for 0.13.0 fail, then 0.12.0 answers again.
    machine.probes = [...Array.from({ length: 120 }, () => 0), 403];

    expect(await upgrade(machine.system, '/tmp/pocket-comms-0.13.0.tar.gz')).toBe(1);

    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.12.0`);
    expect(machine.probedReleases.at(-1)).toBe(`${RELEASES}/0.12.0`);
    expect(machine.err[0]).toContain('does not answer 403');
    expect(machine.err).toContain(
      "Rolled back to 0.12.0, which answers again. It runs on 0.13.0's database schema.",
    );
  });

  it('keeps the running release and the service when the migration fails', async () => {
    const machine = await installed(platform);
    machine.answers.set(`/usr/local/bin/node ${RELEASES}/0.13.0/dist/migrate.js`, {
      code: 1,
      output: 'relation exists',
    });

    expect(await upgrade(machine.system, '/tmp/pocket-comms-0.13.0.tar.gz')).toBe(1);

    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.12.0`);
    expect(
      machine.ran.some((line) =>
        /launchctl (bootout|bootstrap)|systemctl --user restart/u.test(line),
      ),
    ).toBe(false);
    expect(machine.err).toEqual(['The migration failed; 0.12.0 keeps running.']);
    expect(machine.folders.has(`${RELEASES}/0.13.0`)).toBe(false);
  });

  it('keeps three releases after four upgrades', async () => {
    const machine = await installed(platform);

    for (const version of ['0.13.0', '0.14.0', '0.15.0', '0.16.0']) {
      expect(await upgrade(machine.system, `/tmp/pocket-comms-${version}.tar.gz`)).toBe(0);
    }

    expect(
      machine.system
        .folders(RELEASES)
        .map((release) => release.name)
        .sort(),
    ).toEqual(['0.14.0', '0.15.0', '0.16.0']);
  });

  it('refuses a tarball that holds no release', async () => {
    const machine = await installed(platform);

    expect(await upgrade(machine.system, '/tmp/other.tar.gz')).toBe(1);

    expect(machine.err[0]).toContain('/tmp/other.tar.gz holds no release');
    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.12.0`);
  });

  it('says so when tar cannot unpack the file', async () => {
    const machine = await installed(platform);
    machine.answers.set('tar -xzf /tmp/broken.tar.gz', { code: 2, output: 'not in gzip format\n' });

    expect(await upgrade(machine.system, '/tmp/broken.tar.gz')).toBe(1);
    expect(machine.err).toEqual(['/tmp/broken.tar.gz cannot be unpacked: not in gzip format']);
  });
});

describe('open', () => {
  it('prints a new login link of the running server', async () => {
    const machine = ready('darwin');
    await install(machine.system, SOURCE);
    machine.settings.token = 'access';
    machine.out.length = 0;

    expect(await open(machine.system)).toBe(0);
    expect(machine.out).toEqual(['http://127.0.0.1:4500/login?token=one-time']);
  });

  it('says so when the server gives no link', async () => {
    const machine = fakeMachine('linux');

    expect(await open(machine.system)).toBe(1);
    expect(machine.err[0]).toContain('gives no login link');
  });
});

describe('herdr', () => {
  const herdrRelease = (machine: FakeMachine) => {
    machine.files.set(`${SOURCE}/herdr-app/mods/pocket-comms/main.js`, '// mod');
    machine.files.set(
      `${SOURCE}/herdr-app/layouts/pocket-comms.json`,
      JSON.stringify({ id: 'comms', content: { mod: 'pocket-comms', props: { block: 'comms' } } }),
    );
  };
  const propsOf = (layout: string | undefined) => JSON.parse(layout ?? '{}').content.props;
  const tailnet = (machine: FakeMachine) =>
    machine.answers.set('tailscale status --json', {
      code: 0,
      output: JSON.stringify({ Self: { DNSName: 'mini.tail5e6d.ts.net.' } }),
    });

  it("writes a tar with this machine's tailnet name when a Tailscale login is set", () => {
    const machine = ready('darwin');
    herdrRelease(machine);
    tailnet(machine);
    machine.settings.exists = true;
    machine.settings.values['allowedLogin'] = 'me@';

    expect(herdr(machine.system, SOURCE)).toBe(0);

    expect(machine.tars).toHaveLength(1);
    expect(machine.tars[0]?.entries).toEqual(['mods', 'layouts', 'themes', 'backgrounds']);
    expect(propsOf(machine.tars[0]?.layout)).toEqual({
      block: 'comms',
      server: 'https://mini.tail5e6d.ts.net',
    });
    expect(machine.out).toEqual([]);
    expect([...machine.folders.keys()].some((path) => path.includes('.unpack-'))).toBe(false);
  });

  it('takes --server first', () => {
    const machine = ready('darwin');
    herdrRelease(machine);

    expect(herdr(machine.system, SOURCE, { server: 'https://comms.example/' })).toBe(0);
    expect(propsOf(machine.tars[0]?.layout).server).toBe('https://comms.example');
  });

  it('writes the files into a folder for this machine, with the local token, for its owner only', () => {
    const machine = ready('darwin');
    herdrRelease(machine);
    machine.settings.token = 'access';

    expect(herdr(machine.system, SOURCE, { to: '/home/owner/.config/herdr-app' })).toBe(0);

    expect(machine.files.get('/home/owner/.config/herdr-app/mods/pocket-comms/main.js')).toBe(
      '// mod',
    );
    expect(
      propsOf(machine.files.get('/home/owner/.config/herdr-app/layouts/pocket-comms.json')),
    ).toEqual({ block: 'comms', server: 'http://127.0.0.1:4410', token: 'access' });
    expect(machine.tars).toEqual([]);
  });

  it('asks for --server without Tailscale, and refuses a terminal as stdout', () => {
    const noAddress = ready('linux');
    herdrRelease(noAddress);
    expect(herdr(noAddress.system, SOURCE)).toBe(1);
    expect(noAddress.err[0]).toContain('--server');

    const terminal = ready('linux');
    herdrRelease(terminal);
    terminal.terminal = true;
    expect(herdr(terminal.system, SOURCE, { server: 'https://x.ts.net' })).toBe(1);
    expect(terminal.err[0]).toContain('pipe it into');
  });

  it('says so for a release without the mod', () => {
    const machine = ready('darwin');
    expect(herdr(machine.system, SOURCE, { server: 'https://x.ts.net' })).toBe(1);
    expect(machine.err[0]).toContain('has no Herdr mod');
  });
});

describe('uninstall', () => {
  it('stops and removes the launchd agent and keeps the releases and the configuration', async () => {
    const machine = await installed('darwin');

    expect(await uninstall(machine.system)).toBe(0);

    expect(machine.ran).toContain('launchctl bootout gui/501/dev.pocket-comms.server');
    expect(machine.files.has(`${HOME}/Library/LaunchAgents/dev.pocket-comms.server.plist`)).toBe(
      false,
    );
    expect(machine.files.has(CONFIG)).toBe(true);
    expect(machine.links.get(CURRENT)).toBe(`${RELEASES}/0.12.0`);
    expect(machine.out.at(-1)).toContain('kept');
  });

  it('disables and removes the systemd unit', async () => {
    const machine = await installed('linux');

    expect(await uninstall(machine.system)).toBe(0);

    expect(machine.ran.filter((line) => line.startsWith('systemctl'))).toEqual([
      'systemctl --user disable --now pocket-comms.service',
      'systemctl --user daemon-reload',
    ]);
    expect(machine.files.has(`${HOME}/.config/systemd/user/pocket-comms.service`)).toBe(false);
  });
});
