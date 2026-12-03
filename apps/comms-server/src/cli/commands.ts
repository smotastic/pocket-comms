import { dirname, join } from 'node:path';
import { configFilePath, parseConfigFile } from '../config-file.js';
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
  systemdUnit,
} from './service.js';

// The flows of the `pocket-comms` command (spec 044, ADR 0025). Every side effect goes through
// `System`, so the tests run each flow on a fake machine.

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
  /** Writes the file, creating its folder. */
  readonly writeText: (path: string, text: string) => void;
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
}

const DEFAULT_PORT = 4410;
/** The server answers 403 to a request without the Tailscale login: it is up and checks it. */
const UP = 403;
const PROBES = 20;
const PROBE_INTERVAL = 500;

interface Settings {
  readonly config: string;
  readonly port: number;
}

/** Reads the configuration file and checks what the command needs before it changes anything. */
const prerequisites = (system: System): Settings | string => {
  if (!nodeVersionSupported(system.node.version)) {
    return `Pocket Comms needs Node.js ${MINIMUM_NODE} or newer; this is ${system.node.version}.`;
  }
  if (system.run('git', ['--version']).code !== 0) return 'git is not installed.';
  const { path } = configFilePath(system.env, system.home);
  const text = system.readText(path);
  if (text === undefined) {
    return `The configuration file ${path} does not exist. Copy comms.env.example there and fill it in.`;
  }
  const parsed = parseConfigFile(text);
  if (parsed._tag === 'BadLine') {
    return `Line ${parsed.line} of the configuration file ${path} is not KEY=value.`;
  }
  if ((parsed.values['COMMS_ALLOWED_LOGIN'] ?? '').trim() === '') {
    return `Set COMMS_ALLOWED_LOGIN in ${path}: the Tailscale login that may use the app.`;
  }
  const portText = system.env['COMMS_PORT'] ?? parsed.values['COMMS_PORT'] ?? '';
  const port = portText.trim() === '' ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return `COMMS_PORT is not a port number: ${portText}.`;
  }
  return { config: path, port };
};

/** The release's version, from its `VERSION` file. */
const versionOf = (system: System, release: string) =>
  system.readText(join(release, 'VERSION'))?.trim();

/** Copies the release into its folder, unless it is there already. */
const place = (system: System, paths: InstallPaths, source: string, version: string) => {
  const release = join(paths.releases, version);
  if (source === release || versionOf(system, release) === version) return release;
  const partial = `${release}.partial`;
  system.remove(partial);
  system.remove(release);
  system.copyFolder(source, partial);
  system.move(partial, release);
  return release;
};

/** Runs the release's migration step (ADR 0024); it does nothing without a database. */
const migrate = (system: System, release: string, settings: Settings) => {
  const { code, output } = system.run(system.node.path, [join(release, 'dist', 'migrate.js')], {
    COMMS_CONFIG: settings.config,
  });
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
  settings: Settings,
): Promise<string | undefined> => {
  const serviceSettings = {
    node: system.node.path,
    current: paths.current,
    config: settings.config,
    path: [dirname(system.node.path), system.env['PATH'] ?? '/usr/bin:/bin'].join(':'),
    log: service.log,
  };
  system.ensureFolder(dirname(service.log));
  if (service.kind === 'launchd') {
    system.writeText(service.file, launchdPlist(serviceSettings));
    if (isLoaded(system, service)) {
      system.run('launchctl', ['bootout', `${domainOf(system)}/${service.label}`]);
      // bootout returns before the service is gone; bootstrap fails until it is.
      for (let probe = 0; probe < PROBES && isLoaded(system, service); probe++) {
        await system.sleep(PROBE_INTERVAL);
      }
    }
    const loaded = system.run('launchctl', ['bootstrap', domainOf(system), service.file]);
    return loaded.code === 0 ? undefined : `launchctl bootstrap failed: ${loaded.output.trim()}`;
  }
  system.writeText(service.file, systemdUnit(serviceSettings));
  for (const args of [['daemon-reload'], ['enable', service.label], ['restart', service.label]]) {
    const result = system.run('systemctl', ['--user', ...args]);
    if (result.code !== 0)
      return `systemctl --user ${args.join(' ')} failed: ${result.output.trim()}`;
  }
  return undefined;
};

/** Waits up to 10 seconds for the server to answer 403. */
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
  settings: Settings,
): Promise<string | undefined> => {
  const service = serviceOf(system.platform, system.home);
  system.pointLink(paths.current, release);
  system.linkSkills(join(paths.current, 'skills'));
  const failed = await startService(system, service, paths, settings);
  if (failed !== undefined) return failed;
  return (await serverAnswers(system, settings.port))
    ? undefined
    : `The server does not answer 403 on 127.0.0.1:${settings.port}; see ${service.log}.`;
};

/** `install`, run from an unpacked tarball whose folder is `source`. */
export const install = async (system: System, source: string): Promise<number> => {
  const version = versionOf(system, source);
  if (version === undefined || version === '') {
    system.err(`${source} is not an unpacked release tarball: it has no VERSION file.`);
    return 1;
  }
  const settings = prerequisites(system);
  if (typeof settings === 'string') {
    system.err(settings);
    return 1;
  }
  const paths = installPaths(system.env, system.home);
  const release = place(system, paths, source, version);
  if (!migrate(system, release, settings)) {
    system.err('The migration failed; the service is unchanged.');
    return 1;
  }
  const failed = await switchAndStart(system, paths, release, settings);
  if (failed !== undefined) {
    system.err(failed);
    return 1;
  }
  system.out(`Pocket Comms ${version} runs on 127.0.0.1:${settings.port}.`);
  system.out(`Expose it once with: tailscale serve --bg ${settings.port}`);
  return 0;
};

/** `status`: the running version, the service, the server and tailscale serve. */
export const status = async (system: System): Promise<number> => {
  const paths = installPaths(system.env, system.home);
  const service = serviceOf(system.platform, system.home);
  const { path } = configFilePath(system.env, system.home);
  const text = system.readText(path);
  const parsed = text === undefined ? undefined : parseConfigFile(text);
  const portText =
    system.env['COMMS_PORT'] ??
    (parsed?._tag === 'Read' ? parsed.values['COMMS_PORT'] : undefined) ??
    '';
  const port = portText.trim() === '' ? DEFAULT_PORT : Number(portText);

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
  system.out(`Configuration: ${path}${text === undefined ? ' (missing)' : ''}`);
  system.out(`Log: ${service.log}`);
  const tailscale = system.run('tailscale', ['serve', 'status']);
  if (tailscale.code !== -1) {
    system.out('tailscale serve:');
    for (const line of tailscale.output.trimEnd().split('\n')) system.out(`  ${line}`);
  }
  return 0;
};
