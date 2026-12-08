import { validateSetting } from '@pocket-comms/comms-domain';
import * as Result from 'effect/Result';
import { basename, dirname, join } from 'node:path';
import { hooksFileFor, withoutCommsHooks } from './agents.js';
import { herdrServer, withServer } from './herdr.js';
import {
  installPaths,
  MINIMUM_NODE,
  nodeVersionSupported,
  serviceOf,
  type InstallPaths,
  type InstalledRelease,
  type Platform,
  type Service,
  launchdPlist,
  releasesToPrune,
  systemdUnit,
} from './service.js';

// The flows of the `pocket-comms` command (ADR 0025, ADR 0028, ADR 0029). Every side effect goes
// through `System`, so the tests run each flow on a fake machine.

/** The settings folder as the command sees it. */
export interface OpenedSettings {
  readonly folder: string;
  /** The folder had no settings file before: the one-time import ran. */
  readonly fresh: boolean;
  /** The environment names the import copied. */
  readonly imported: ReadonlyArray<string>;
  readonly port: number;
  readonly allowedLogin: string | undefined;
}

/** The settings folder: opened with the one-time import, read, and written. */
export interface SettingsFolder {
  /** Opens it, with the one-time import of the environment and `comms.env` when it is new. */
  readonly open: () => Promise<OpenedSettings>;
  /** Reads it without changing anything; undefined when it has no settings file. */
  readonly peek: () => OpenedSettings | undefined;
  readonly save: (values: Readonly<Record<string, string>>) => Promise<void>;
  /** The local access token the server made, or undefined before its first start. */
  readonly accessToken: () => string | undefined;
}

/** What the command does to the machine. */
export interface System {
  readonly platform: Platform;
  readonly home: string;
  readonly uid: number;
  /** The Node.js that runs the command; the service runs the server on the same one. */
  readonly node: { readonly path: string; readonly version: string };
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** The file's text, or undefined when there is none. */
  readonly readText: (path: string) => string | undefined;
  /** Writes the file, creating its folder; through a symlink, the file it points at. */
  readonly writeText: (path: string, text: string, mode?: number) => void;
  readonly ensureFolder: (path: string) => void;
  readonly exists: (path: string) => boolean;
  /** Copies a folder with everything in it; `to` must not exist. */
  readonly copyFolder: (from: string, to: string) => void;
  readonly move: (from: string, to: string) => void;
  /** Removes a file or folder; nothing when it is not there. */
  readonly remove: (path: string) => void;
  /** The folders in `folder`, with when each was changed last. */
  readonly folders: (folder: string) => ReadonlyArray<InstalledRelease>;
  /** Where a link points, or undefined when it is not a link. */
  readonly linkTarget: (link: string) => string | undefined;
  /** Points the link at `target`, replacing it in one step. */
  readonly pointLink: (link: string, target: string) => void;
  /** Runs a program without a shell; `code` is -1 when it is not installed. */
  readonly run: (
    program: string,
    args: ReadonlyArray<string>,
    env?: Readonly<Record<string, string>>,
  ) => { readonly code: number; readonly output: string };
  /** The HTTP status of `http://127.0.0.1:<port>/`; 0 when nothing answers. */
  readonly probe: (port: number) => Promise<number>;
  readonly sleep: (milliseconds: number) => Promise<void>;
  /** Links the release's skills into the agents' skills folders. */
  readonly linkSkills: (from: string) => void;
  /** A new empty folder inside `parent`. */
  readonly tempFolder: (parent: string) => string;
  readonly settings: SettingsFolder;
  /** Asks the owner on the terminal; undefined without a terminal. */
  readonly ask: (question: string) => Promise<string | undefined>;
  /** Whether stdout is a terminal. */
  readonly isTerminal: () => boolean;
  /** Copies a folder's contents into another one, replacing files of the same names. */
  readonly copyInto: (from: string, to: string) => void;
  /** Writes a gzipped tar of `entries` of `folder` to stdout. */
  readonly streamTar: (folder: string, entries: ReadonlyArray<string>) => void;
  /** A new login link of the server on `port`, asked with the local access token. */
  readonly loginLink: (port: number, token: string) => Promise<string | undefined>;
}

/** The options of `install`. */
export interface InstallOptions {
  readonly port?: string | undefined;
  readonly login?: string | undefined;
  /** False skips connecting Claude Code and Pi (`--no-agent-hooks`). */
  readonly agentHooks?: boolean | undefined;
}

const PLUGIN = 'pocket-comms@pocket-comms';
const MARKETPLACE = 'pocket-comms';

/** The plugin's hooks in a release, with the install folder written in. */
const preparePlugin = (system: System, paths: InstallPaths, release: string) => {
  const file = join(release, 'claude-plugin', 'plugins', 'pocket-comms', 'hooks', 'hooks.json');
  const template = system.readText(file);
  if (template !== undefined) system.writeText(file, hooksFileFor(template, paths.root));
};

const settingsFileOf = (system: System) => join(system.home, '.claude', 'settings.json');
const piLinkOf = (system: System) =>
  join(system.home, '.pi', 'agent', 'extensions', 'comms-session.js');
const piTargetOf = (paths: InstallPaths) => join(paths.current, 'dist', 'pi-extension.js');

const installed = (system: System, program: string) =>
  system.run(program, ['--version']).code !== -1;

/** Removes the comms hooks the owner added by hand, so no event reaches comms twice. */
const removeHandMadeHooks = (system: System) => {
  const file = settingsFileOf(system);
  const text = system.readText(file);
  if (text === undefined) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const cleaned = parsed === undefined ? undefined : withoutCommsHooks(parsed);
  if (cleaned === undefined) {
    system.err(`${file} is not a JSON object; its hooks are left as they are.`);
    return;
  }
  if (cleaned.removed === 0) return;
  system.writeText(`${file}.bak-pocket-comms`, text, 0o600);
  system.writeText(file, `${JSON.stringify(cleaned.settings, null, 2)}\n`);
  system.out(
    `Removed ${cleaned.removed} hand-made comms hook(s) from ${file}; the plugin replaces them. The old file is ${file}.bak-pocket-comms.`,
  );
};

/** Connects Claude Code through the local plugin and Pi through its extension (ADR 0025). */
const connectAgents = (system: System, paths: InstallPaths) => {
  if (!installed(system, 'claude')) {
    system.out('Claude Code is not installed: no hooks for it.');
  } else {
    removeHandMadeHooks(system);
    if (system.run('claude', ['plugin', 'list']).output.includes(PLUGIN)) {
      system.out('Claude Code is connected through the plugin pocket-comms.');
    } else {
      const added = system.run('claude', [
        'plugin',
        'marketplace',
        'add',
        join(paths.current, 'claude-plugin'),
      ]);
      const result = added.code === 0 ? system.run('claude', ['plugin', 'install', PLUGIN]) : added;
      if (result.code === 0) system.out('Connected Claude Code through the plugin pocket-comms.');
      else system.err(`Claude Code is not connected: ${result.output.trim()}`);
    }
  }
  if (!installed(system, 'pi')) {
    system.out('Pi is not installed: no extension for it.');
    return;
  }
  const link = piLinkOf(system);
  const target = piTargetOf(paths);
  const now = system.linkTarget(link);
  if (now === target) return;
  if (now === undefined && system.exists(link)) {
    system.err(`${link} is another file; the Pi extension is not linked.`);
    return;
  }
  system.ensureFolder(dirname(link));
  system.pointLink(link, target);
  system.out(`Linked the Pi extension: ${link}.`);
};

/** Removes the plugin, its marketplace and the Pi link of this install. */
const disconnectAgents = (system: System, paths: InstallPaths) => {
  if (installed(system, 'claude')) {
    if (system.run('claude', ['plugin', 'list']).output.includes(PLUGIN)) {
      system.run('claude', ['plugin', 'uninstall', PLUGIN]);
    }
    if (system.run('claude', ['plugin', 'marketplace', 'list']).output.includes(MARKETPLACE)) {
      system.run('claude', ['plugin', 'marketplace', 'remove', MARKETPLACE]);
    }
  }
  const link = piLinkOf(system);
  if (system.linkTarget(link) === piTargetOf(paths)) system.remove(link);
};

const DEFAULT_PORT = 4410;
/** The server answers 403 to a request without access: it is up and checks it. */
const UP = 403;
const PROBES = 120;
const PROBE_INTERVAL = 500;
const BOOTOUT_CHECKS = 20;
/** The command's unpacked copy of a tarball, inside the install folder. */
export const UNPACK_PREFIX = '.unpack-';
const PARTIAL_SUFFIX = '.partial';

/** What the server reads from its environment besides its settings (ADR 0028). */
const KEPT_ENVIRONMENT = new Set([
  'COMMS_SETTINGS_DIR',
  'COMMS_STATE_DIR',
  'COMMS_DEPLOY_SCRIPT',
  'PI_CODING_AGENT_DIR',
  // Node reads it only at start: extra CA certificates, such as a corporate proxy's.
  'NODE_EXTRA_CA_CERTS',
]);

/** Checks what the command needs before it changes anything. */
const prerequisites = (system: System): string | undefined => {
  if (!nodeVersionSupported(system.node.version)) {
    return `Pocket Comms needs Node.js ${MINIMUM_NODE} or newer; this is ${system.node.version}.`;
  }
  if (system.run('git', ['--version']).code !== 0) return 'git is not installed.';
  return undefined;
};

/** A value for a setting: the flag, else the owner's answer, else the default. */
const chosen = async (
  system: System,
  key: 'port' | 'allowedLogin',
  flag: string | undefined,
  question: string,
  fallback: string,
): Promise<string | { readonly problem: string }> => {
  const raw = flag ?? (await system.ask(question)) ?? '';
  if (raw.trim() === '') return fallback;
  const result = validateSetting(key, raw);
  return Result.isSuccess(result)
    ? result.success
    : { problem: result.failure.issues.map((issue) => issue.message).join(' ') };
};

/**
 * Opens the settings folder; a new one gets the port and the Tailscale login the import did not
 * set, from the flags or the owner's answers. An existing settings file is kept as it is.
 */
const settingsFor = async (
  system: System,
  options: InstallOptions,
): Promise<OpenedSettings | string> => {
  const opened = await system.settings.open();
  if (!opened.fresh) {
    if (options.port !== undefined || options.login !== undefined) {
      system.out(`The settings in ${opened.folder} are kept; change them in the app.`);
    }
    return opened;
  }
  const values: Record<string, string> = {};
  if (!opened.imported.includes('COMMS_PORT')) {
    const port = await chosen(
      system,
      'port',
      options.port,
      `Port of the server [${DEFAULT_PORT}]: `,
      String(DEFAULT_PORT),
    );
    if (typeof port !== 'string') return `The port: ${port.problem}`;
    if (port !== String(DEFAULT_PORT)) values['port'] = port;
  }
  if (!opened.imported.includes('COMMS_ALLOWED_LOGIN')) {
    const login = await chosen(
      system,
      'allowedLogin',
      options.login,
      'Tailscale login that may use the app, such as you@github (empty: this machine only): ',
      '',
    );
    if (typeof login !== 'string') return `The Tailscale login: ${login.problem}`;
    if (login !== '') values['allowedLogin'] = login;
  }
  if (Object.keys(values).length === 0) return opened;
  await system.settings.save(values);
  return {
    ...opened,
    port: values['port'] === undefined ? opened.port : Number(values['port']),
    allowedLogin: values['allowedLogin'] ?? opened.allowedLogin,
  };
};

/** The release's version, from its `VERSION` file. */
const versionOf = (system: System, release: string) =>
  system.readText(join(release, 'VERSION'))?.trim();

/** Removes what an interrupted install or upgrade left behind. */
const sweep = (system: System, paths: InstallPaths) => {
  for (const { name } of system.folders(paths.root)) {
    if (name.startsWith(UNPACK_PREFIX)) system.remove(join(paths.root, name));
  }
  for (const { name } of system.folders(paths.releases)) {
    if (name.endsWith(PARTIAL_SUFFIX)) system.remove(join(paths.releases, name));
  }
};

/**
 * Puts the release into its folder, unless it is there already: copied from the owner's folder,
 * or moved from the command's own unpacked copy. `added` tells whether it was not there before.
 */
const place = (
  system: System,
  paths: InstallPaths,
  source: string,
  version: string,
  how: 'copy' | 'move',
) => {
  const release = join(paths.releases, version);
  if (source === release || versionOf(system, release) === version) {
    return { release, added: false };
  }
  const partial = `${release}${PARTIAL_SUFFIX}`;
  system.remove(release);
  if (how === 'copy') {
    system.copyFolder(source, partial);
    system.move(partial, release);
  } else {
    system.ensureFolder(paths.releases);
    system.move(source, release);
  }
  return { release, added: true };
};

/**
 * Runs the release's migration step (ADR 0024) with the database URL of the settings folder; it
 * does nothing without a database.
 */
const migrate = (system: System, release: string) => {
  const { code, output } = system.run(system.node.path, [join(release, 'dist', 'migrate.js')]);
  if (output.trim() !== '') system.out(output.trimEnd());
  return code === 0;
};

const domainOf = (system: System) => `gui/${system.uid}`;

/** Whether launchd or systemd knows the service now. */
const isLoaded = (system: System, service: Service) =>
  service.kind === 'launchd'
    ? system.run('launchctl', ['print', `${domainOf(system)}/${service.label}`]).code === 0
    : system.run('systemctl', ['--user', 'is-enabled', service.label]).code === 0;

/** Writes the service file and (re)starts the service. Returns why it failed, if it did. */
const startService = async (
  system: System,
  service: Service,
  paths: InstallPaths,
): Promise<string | undefined> => {
  const serviceSettings = {
    node: system.node.path,
    current: paths.current,
    path: [dirname(system.node.path), system.env['PATH'] ?? '/usr/bin:/bin'].join(':'),
    log: service.log,
    // The service keeps what the server still reads from its environment, as the command saw it.
    folders: Object.fromEntries(
      Object.entries(system.env)
        .filter(([name]) => KEPT_ENVIRONMENT.has(name) || name.startsWith('OTEL_EXPORTER_OTLP_'))
        .map(([name, value]): [string, string] => [name, value?.trim() ?? ''])
        .filter(([, value]) => value !== ''),
    ),
  };
  system.ensureFolder(dirname(service.log));
  if (service.kind === 'launchd') {
    system.writeText(service.file, launchdPlist(serviceSettings));
    if (isLoaded(system, service)) {
      system.run('launchctl', ['bootout', `${domainOf(system)}/${service.label}`]);
      // bootout returns before the service is gone; bootstrap fails until it is.
      for (let probe = 0; probe < BOOTOUT_CHECKS && isLoaded(system, service); probe++) {
        await system.sleep(PROBE_INTERVAL);
      }
    }
    const loaded = system.run('launchctl', ['bootstrap', domainOf(system), service.file]);
    return loaded.code === 0
      ? undefined
      : `launchctl bootstrap failed: ${loaded.output.trim()}. Run pocket-comms in a desktop session of this user, not over SSH alone.`;
  }
  system.writeText(service.file, systemdUnit(serviceSettings));
  for (const args of [['daemon-reload'], ['enable', service.label], ['restart', service.label]]) {
    const result = system.run('systemctl', ['--user', ...args]);
    if (result.code !== 0)
      return `systemctl --user ${args.join(' ')} failed: ${result.output.trim()}`;
  }
  return undefined;
};

/** Waits up to 60 seconds for the server to answer 403: a first start on a cold disk is slow. */
const serverAnswers = async (system: System, port: number) => {
  for (let probe = 0; probe < PROBES; probe++) {
    if ((await system.probe(port)) === UP) return true;
    await system.sleep(PROBE_INTERVAL);
  }
  return false;
};

/** Switches `current` to the release, links its skills and (re)starts the service. */
const switchAndStart = async (
  system: System,
  paths: InstallPaths,
  release: string,
  port: number,
): Promise<string | undefined> => {
  const service = serviceOf(system.platform, system.home);
  system.pointLink(paths.current, release);
  system.linkSkills(join(paths.current, 'skills'));
  const failed = await startService(system, service, paths);
  if (failed !== undefined) return failed;
  return (await serverAnswers(system, port))
    ? undefined
    : `The server does not answer 403 on 127.0.0.1:${port}; see ${service.log}.`;
};

/** Prints a login link for a browser on this machine, when the server gives one. */
const printLoginLink = async (system: System, port: number) => {
  const token = system.settings.accessToken();
  const link = token === undefined ? undefined : await system.loginLink(port, token);
  system.out(
    link === undefined
      ? 'Run pocket-comms open for a login link once the server runs.'
      : `Open Pocket Comms on this machine (the link works once, for 10 minutes): ${link}`,
  );
};

/** `install`, run from an unpacked tarball whose folder is `source`. */
export const install = async (
  system: System,
  source: string,
  options: InstallOptions = {},
): Promise<number> => {
  const version = versionOf(system, source);
  if (version === undefined || version === '') {
    system.err(`${source} is not an unpacked release tarball: it has no VERSION file.`);
    return 1;
  }
  const missing = prerequisites(system);
  if (missing !== undefined) {
    system.err(missing);
    return 1;
  }
  const settings = await settingsFor(system, options);
  if (typeof settings === 'string') {
    system.err(settings);
    return 1;
  }
  const paths = installPaths(system.env, system.home);
  sweep(system, paths);
  const { release, added } = place(system, paths, source, version, 'copy');
  preparePlugin(system, paths, release);
  if (!migrate(system, release)) {
    // A release whose migration failed is no rollback target.
    if (added) system.remove(release);
    system.err('The migration failed; the service is unchanged.');
    return 1;
  }
  const failed = await switchAndStart(system, paths, release, settings.port);
  if (failed !== undefined) {
    system.err(failed);
    return 1;
  }
  system.out(`Pocket Comms ${version} runs on 127.0.0.1:${settings.port}.`);
  if (options.agentHooks !== false) connectAgents(system, paths);
  await printLoginLink(system, settings.port);
  if (settings.allowedLogin !== undefined) {
    system.out(`Expose it on your tailnet once with: tailscale serve --bg ${settings.port}`);
  }
  if (system.platform === 'linux') {
    system.out('To keep it running without a login, run once: loginctl enable-linger $USER');
  }
  return 0;
};

/** `open`: prints a new login link of the running server. */
export const open = async (system: System): Promise<number> => {
  const settings = system.settings.peek();
  const token = system.settings.accessToken();
  const port = settings?.port ?? DEFAULT_PORT;
  const link = token === undefined ? undefined : await system.loginLink(port, token);
  if (link === undefined) {
    system.err(
      `The server on 127.0.0.1:${port} gives no login link; is it running? See pocket-comms status.`,
    );
    return 1;
  }
  system.out(link);
  return 0;
};

/** `upgrade <tarball>`: installs another release, and rolls back when its server does not answer. */
export const upgrade = async (
  system: System,
  tarball: string,
  options: Pick<InstallOptions, 'agentHooks'> = {},
): Promise<number> => {
  const missing = prerequisites(system);
  if (missing !== undefined) {
    system.err(missing);
    return 1;
  }
  const settings = await system.settings.open();
  const paths = installPaths(system.env, system.home);
  sweep(system, paths);
  const unpacked = system.tempFolder(paths.root);
  try {
    const tar = system.run('tar', ['-xzf', tarball, '-C', unpacked]);
    if (tar.code !== 0) {
      system.err(`${tarball} cannot be unpacked: ${tar.output.trim()}`);
      return 1;
    }
    const [top] = system.folders(unpacked);
    const source = top === undefined ? undefined : join(unpacked, top.name);
    const version = source === undefined ? undefined : versionOf(system, source);
    if (source === undefined || version === undefined || version === '') {
      system.err(`${tarball} holds no release: it has no pocket-comms-<version>/VERSION.`);
      return 1;
    }
    const previous = system.linkTarget(paths.current);
    const previousVersion = previous === undefined ? undefined : versionOf(system, previous);
    const { release, added } = place(system, paths, source, version, 'move');
    preparePlugin(system, paths, release);
    if (!migrate(system, release)) {
      // A release whose migration failed is no rollback target.
      if (added) system.remove(release);
      system.err(
        previousVersion === undefined
          ? 'The migration failed; the service is unchanged.'
          : `The migration failed; ${previousVersion} keeps running.`,
      );
      return 1;
    }
    const failed = await switchAndStart(system, paths, release, settings.port);
    if (failed !== undefined) {
      system.err(failed);
      if (previous !== undefined && previous !== release) {
        const back = await switchAndStart(system, paths, previous, settings.port);
        system.err(
          back === undefined
            ? `Rolled back to ${previousVersion ?? previous}, which answers again. It runs on ${version}'s database schema.`
            : `Rolled back to ${previousVersion ?? previous}, but: ${back}`,
        );
      }
      return 1;
    }
    for (const name of releasesToPrune(system.folders(paths.releases), basename(release))) {
      system.remove(join(paths.releases, name));
    }
    system.out(`Pocket Comms ${version} runs on 127.0.0.1:${settings.port}.`);
    if (options.agentHooks !== false) connectAgents(system, paths);
    return 0;
  } finally {
    system.remove(unpacked);
  }
};

/** `uninstall`: stops and removes the service, and keeps everything else. */
export const uninstall = (system: System): Promise<number> => {
  const service = serviceOf(system.platform, system.home);
  const paths = installPaths(system.env, system.home);
  if (service.kind === 'launchd') {
    if (isLoaded(system, service)) {
      system.run('launchctl', ['bootout', `${domainOf(system)}/${service.label}`]);
    }
    system.remove(service.file);
  } else {
    system.run('systemctl', ['--user', 'disable', '--now', service.label]);
    system.remove(service.file);
    system.run('systemctl', ['--user', 'daemon-reload']);
  }
  disconnectAgents(system, paths);
  const folder = system.settings.peek()?.folder ?? 'settings folder';
  system.out(`Removed the service ${service.file} and the agents' hooks.`);
  system.out(
    `The releases in ${paths.root}, the settings in ${folder}, the state folder and the database are kept.`,
  );
  return Promise.resolve(0);
};

/** `status`: the running version, the service, the server and tailscale serve. */
export const status = async (system: System): Promise<number> => {
  const paths = installPaths(system.env, system.home);
  const service = serviceOf(system.platform, system.home);
  const settings = system.settings.peek();
  const port = settings?.port ?? DEFAULT_PORT;

  system.out(`Version: ${versionOf(system, paths.current) ?? 'not installed'}`);
  system.out(`Service: ${isLoaded(system, service) ? 'loaded' : 'not loaded'} (${service.file})`);
  const code = await system.probe(port);
  system.out(
    code === UP
      ? `Server: up on 127.0.0.1:${port}`
      : code === 0
        ? `Server: not answering on 127.0.0.1:${port}`
        : `Server: answered ${code} instead of 403 on 127.0.0.1:${port}`,
  );
  system.out(
    settings === undefined
      ? 'Settings: none yet (the first start makes them)'
      : `Settings: ${settings.folder}`,
  );
  system.out(
    `Tailscale: ${settings?.allowedLogin === undefined ? 'off (this machine only)' : `for ${settings.allowedLogin}`}`,
  );
  system.out(`Log: ${service.log}`);
  const tailscale = system.run('tailscale', ['serve', 'status']);
  if (tailscale.code !== -1) {
    system.out('tailscale serve:');
    for (const line of tailscale.output.trimEnd().split('\n')) system.out(`  ${line}`);
  }
  return 0;
};

/** The options of `herdr`. */
export interface HerdrOptions {
  /** Writes the files into this folder instead of a tar on stdout. */
  readonly to?: string | undefined;
  readonly server?: string | undefined;
}

const HERDR_ENTRIES = ['mods', 'layouts', 'themes', 'backgrounds'] as const;

const tailnetNameOf = (system: System): string | undefined => {
  const { code, output } = system.run('tailscale', ['status', '--json']);
  if (code !== 0) return undefined;
  try {
    const status: unknown = JSON.parse(output);
    const self =
      typeof status === 'object' && status !== null && 'Self' in status ? status.Self : undefined;
    const name =
      typeof self === 'object' && self !== null && 'DNSName' in self ? self.DNSName : undefined;
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
};

/**
 * `herdr`: the release's Herdr mod, layout, theme and background with this server's address in
 * the layout (ADR 0027), as a gzipped tar on stdout or into a folder. Stdout carries only the
 * tar, so every message goes to stderr.
 */
export const herdr = (system: System, release: string, options: HerdrOptions = {}): number => {
  const source = join(release, 'herdr-app');
  if (!system.exists(join(source, 'layouts', 'pocket-comms.json'))) {
    system.err(`${release} has no Herdr mod.`);
    return 1;
  }
  if (options.to === undefined && system.isTerminal()) {
    system.err(
      'The tar goes to stdout: pipe it into `tar -xz -C ~/.config/herdr-app`, or use --to <folder>.',
    );
    return 1;
  }
  const settings = system.settings.peek();
  const target = herdrServer({
    server: options.server,
    tailnetName: tailnetNameOf(system),
    tailscaleLogin: settings?.allowedLogin !== undefined,
    port: settings?.port ?? DEFAULT_PORT,
    token: system.settings.accessToken(),
    local: options.to !== undefined,
  });
  if (target === undefined) {
    system.err(
      'No server address for the layout: give --server <url>, or set a Tailscale login in Settings (or use --to on this machine).',
    );
    return 1;
  }
  const paths = installPaths(system.env, system.home);
  const stage = system.tempFolder(paths.root);
  try {
    const staged = join(stage, 'herdr-app');
    system.copyFolder(source, staged);
    const layoutFile = join(staged, 'layouts', 'pocket-comms.json');
    const layout: unknown = JSON.parse(system.readText(layoutFile) ?? '{}');
    // Written anew, so a layout with the token gets its own mode: it is for its owner only.
    system.remove(layoutFile);
    system.writeText(
      layoutFile,
      `${JSON.stringify(withServer(layout, target), null, 2)}\n`,
      target.token === undefined ? 0o644 : 0o600,
    );
    if (options.to === undefined) system.streamTar(staged, HERDR_ENTRIES);
    else system.copyInto(staged, options.to);
    system.err(
      `The Herdr mod for ${target.server}${options.to === undefined ? '' : ` is in ${options.to}`}.`,
    );
    return 0;
  } finally {
    system.remove(stage);
  }
};
