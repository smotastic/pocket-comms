import { join, resolve } from 'node:path';

// The pure part of the `pocket-comms` command (spec 044, ADR 0025): its arguments, where it keeps
// the releases, and the text of the launchd agent and the systemd user unit it writes.

export type Command =
  | {
      readonly _tag: 'Install';
      readonly port?: string;
      readonly login?: string;
      readonly agentHooks?: false;
    }
  | { readonly _tag: 'Open' }
  | { readonly _tag: 'Herdr'; readonly to?: string; readonly server?: string }
  | { readonly _tag: 'Upgrade'; readonly tarball: string; readonly agentHooks?: false }
  | { readonly _tag: 'Status' }
  | { readonly _tag: 'Uninstall' }
  | { readonly _tag: 'Help' }
  | { readonly _tag: 'Wrong'; readonly reason: string };

export const USAGE = `Usage: pocket-comms <command>

  install [--port <port>] [--login <login>] [--no-agent-hooks]
                     Install this release as a service and start it (run it from the unpacked
                     tarball); a first install asks for the port and the Tailscale login
  upgrade <tarball> [--no-agent-hooks]
                     Install another release; rolls back when its server does not answer
                     Both connect Claude Code (a local plugin) and Pi (its extension) unless
                     --no-agent-hooks is given
  open               Print a login link for a browser on this machine
  herdr [--to <folder>] [--server <url>]
                     The Herdr mod with this server's address, as a tar on stdout, such as
                     ssh <host> "pocket-comms herdr" | tar -xz -C ~/.config/herdr-app
  status             Show the running version, the service, the server and tailscale serve
  uninstall          Stop and remove the service; releases, settings and data are kept
  help               Show this text

The settings live in ~/.config/pocket-comms, or the folder COMMS_SETTINGS_DIR names; set them in
the app. Releases live in ~/.local/share/pocket-comms, or the folder COMMS_INSTALL_DIR names.`;

const WITHOUT_ARGUMENTS = { open: 'Open', status: 'Status', uninstall: 'Uninstall' } as const;

/** `install` with its flags, each `--name value`. */
const installOf = (rest: ReadonlyArray<string>): Command => {
  const options: { port?: string; login?: string; agentHooks?: false } = {};
  for (let at = 0; at < rest.length; at += 1) {
    const flag = rest[at];
    if (flag === NO_AGENT_HOOKS) {
      options.agentHooks = false;
      continue;
    }
    const value = rest[at + 1];
    if (value === undefined || (flag !== '--port' && flag !== '--login')) {
      return {
        _tag: 'Wrong',
        reason: `install takes only --port <port>, --login <login> and ${NO_AGENT_HOOKS}.`,
      };
    }
    options[flag === '--port' ? 'port' : 'login'] = value;
    at += 1;
  }
  return { _tag: 'Install', ...options };
};

const NO_AGENT_HOOKS = '--no-agent-hooks';

export const parseArguments = (args: ReadonlyArray<string>): Command => {
  const [name, ...rest] = args;
  if (name === undefined || name === 'help' || name === '--help' || name === '-h') {
    return { _tag: 'Help' };
  }
  if (name === 'install') return installOf(rest);
  if (name === 'herdr') {
    const options: { to?: string; server?: string } = {};
    for (let at = 0; at < rest.length; at += 2) {
      const [flag, value] = [rest[at], rest[at + 1]];
      if (value === undefined || (flag !== '--to' && flag !== '--server')) {
        return { _tag: 'Wrong', reason: 'herdr takes only --to <folder> and --server <url>.' };
      }
      options[flag === '--to' ? 'to' : 'server'] = value;
    }
    return { _tag: 'Herdr', ...options };
  }
  if (name === 'upgrade') {
    const flags = rest.filter((arg) => arg === NO_AGENT_HOOKS);
    const [tarball, ...others] = rest.filter((arg) => arg !== NO_AGENT_HOOKS);
    if (tarball === undefined || others.length > 0) {
      return { _tag: 'Wrong', reason: 'upgrade needs the path of a tarball.' };
    }
    return flags.length > 0
      ? { _tag: 'Upgrade', tarball, agentHooks: false }
      : { _tag: 'Upgrade', tarball };
  }
  if (Object.hasOwn(WITHOUT_ARGUMENTS, name)) {
    if (rest.length > 0) return { _tag: 'Wrong', reason: `${name} takes no arguments.` };
    return { _tag: WITHOUT_ARGUMENTS[name as keyof typeof WITHOUT_ARGUMENTS] };
  }
  return { _tag: 'Wrong', reason: `Unknown command ${name}.` };
};

type Environment = Readonly<Record<string, string | undefined>>;

export interface InstallPaths {
  readonly root: string;
  readonly releases: string;
  /** The link to the running release. */
  readonly current: string;
}

export const installPaths = (env: Environment, home: string): InstallPaths => {
  const named = env['COMMS_INSTALL_DIR']?.trim() ?? '';
  const root = named === '' ? join(home, '.local', 'share', 'pocket-comms') : resolve(named);
  return { root, releases: join(root, 'releases'), current: join(root, 'current') };
};

/** The oldest Node.js the server runs on. */
export const MINIMUM_NODE = 26;

export const nodeVersionSupported = (version: string): boolean => {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10);
  return Number.isInteger(major) && major >= MINIMUM_NODE;
};

export type Platform = 'darwin' | 'linux';

export interface Service {
  readonly kind: 'launchd' | 'systemd';
  /** The launchd label, or the systemd unit name. */
  readonly label: string;
  readonly file: string;
  readonly log: string;
}

export const serviceOf = (platform: Platform, home: string): Service =>
  platform === 'darwin'
    ? {
        kind: 'launchd',
        label: 'dev.pocket-comms.server',
        file: join(home, 'Library', 'LaunchAgents', 'dev.pocket-comms.server.plist'),
        log: join(home, 'Library', 'Logs', 'pocket-comms', 'server.log'),
      }
    : {
        kind: 'systemd',
        label: 'pocket-comms.service',
        file: join(home, '.config', 'systemd', 'user', 'pocket-comms.service'),
        log: join(home, '.local', 'state', 'pocket-comms', 'server.log'),
      };

export interface ServiceSettings {
  /** The Node.js that runs the server: the one that ran the command. */
  readonly node: string;
  /** The link to the running release. */
  readonly current: string;
  /** What the server reads from its environment, as the command saw it: folders, deploy script. */
  readonly folders?: Readonly<Record<string, string>>;
  /** The `PATH` the server and its agents see. */
  readonly path: string;
  readonly log: string;
}

const environmentOf = (settings: ServiceSettings) => ({
  PATH: settings.path,
  COMMS_WEB_DIST: join(settings.current, 'web'),
  // A service manager runs the server, so it can restart itself for a changed setting.
  COMMS_SERVICE: '1',
  ...settings.folders,
});

const commandOf = (settings: ServiceSettings) => [
  settings.node,
  '--enable-source-maps',
  join(settings.current, 'dist', 'main.js'),
];

const xml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The launchd agent: starts at login, restarts when the server exits. */
export const launchdPlist = (settings: ServiceSettings): string => {
  const string = (text: string) => `<string>${xml(text)}</string>`;
  const environment = Object.entries(environmentOf(settings))
    .map(([key, value]) => `\t\t<key>${key}</key>\n\t\t${string(value)}`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by pocket-comms install; pocket-comms upgrade and uninstall change it. -->
<plist version="1.0">
<dict>
\t<key>Label</key>
\t${string(serviceOf('darwin', '').label)}
\t<key>ProgramArguments</key>
\t<array>
${commandOf(settings)
  .map((part) => `\t\t${string(part)}`)
  .join('\n')}
\t</array>
\t<key>EnvironmentVariables</key>
\t<dict>
${environment}
\t</dict>
\t<key>RunAtLoad</key>
\t<true/>
\t<key>KeepAlive</key>
\t<true/>
\t<!-- Without it launchd throttles the agent's CPU and disk; the first start then takes a minute. -->
\t<key>ProcessType</key>
\t<string>Interactive</string>
\t<key>ThrottleInterval</key>
\t<integer>30</integer>
\t<key>StandardOutPath</key>
\t${string(settings.log)}
\t<key>StandardErrorPath</key>
\t${string(settings.log)}
</dict>
</plist>
`;
};

/**
 * A double-quoted systemd word: `%` is a specifier and `$` a variable there, `"` and `\` are
 * escaped.
 */
const quoted = (text: string) =>
  `"${text
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('%', '%%')
    .replaceAll('$', '$$$$')}"`;

/** The systemd user unit: starts with the user's manager, restarts when the server exits. */
export const systemdUnit = (
  settings: ServiceSettings,
): string => `# Written by pocket-comms install; pocket-comms upgrade and uninstall change it.
[Unit]
Description=Pocket Comms
After=network.target

[Service]
ExecStart=${commandOf(settings).map(quoted).join(' ')}
${Object.entries(environmentOf(settings))
  .map(([key, value]) => `Environment=${quoted(`${key}=${value}`)}`)
  .join('\n')}
Restart=always
RestartSec=5
StandardOutput=append:${settings.log}
StandardError=append:${settings.log}

[Install]
WantedBy=default.target
`;

export interface InstalledRelease {
  readonly name: string;
  /** When it was installed, in epoch milliseconds. */
  readonly modified: number;
}

/** How many releases besides the running one stay on disk, for a rollback without a download. */
export const KEPT_EARLIER_RELEASES = 2;

/** The releases an upgrade removes: all but the running one and the two newest others. */
export const releasesToPrune = (
  releases: ReadonlyArray<InstalledRelease>,
  running: string,
): ReadonlyArray<string> =>
  releases
    .filter((release) => release.name !== running)
    .sort((a, b) => b.modified - a.modified)
    .slice(KEPT_EARLIER_RELEASES)
    .map((release) => release.name);
