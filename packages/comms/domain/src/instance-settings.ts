import type { FieldIssue } from '@pocket-comms/backend-shared';
import * as Result from 'effect/Result';
import { InvalidInputError } from './errors.js';

// The instance's settings, set in the app and kept in the settings folder (ADR 0028). Every
// value is stored as a string; `instanceSettingsOf` reads the typed settings with the defaults.

export const SETTING_GROUPS = [
  'access',
  'machine',
  'forge',
  'flight-archive',
  'logbook',
  'brainstorm',
  'voice',
] as const;

export type SettingGroup = (typeof SETTING_GROUPS)[number];

export const MULTIPLEXERS = ['herdr', 'hc'] as const;
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** How a value is checked: each kind has its own rule in `validateSetting`. */
export type SettingKind =
  | { readonly _tag: 'text' }
  | { readonly _tag: 'port' }
  | { readonly _tag: 'http-url' }
  | { readonly _tag: 'database-url' }
  | { readonly _tag: 'path' }
  | { readonly _tag: 'login' }
  | { readonly _tag: 'choice'; readonly choices: ReadonlyArray<string> }
  | { readonly _tag: 'comma-list' }
  | { readonly _tag: 'space-list' };

const text: SettingKind = { _tag: 'text' };
const path: SettingKind = { _tag: 'path' };
const httpUrl: SettingKind = { _tag: 'http-url' };

interface Definition {
  readonly group: SettingGroup;
  readonly kind: SettingKind;
  /** The environment variable the one-time import reads. */
  readonly envName: string;
  /** The value without a setting; `~/` stands for the home folder. None leaves it unset. */
  readonly defaultValue?: string;
  readonly secret?: true;
  /** A change takes effect only after a restart of the server. */
  readonly needsRestart?: true;
}

const DEFINITIONS = {
  port: {
    group: 'access',
    kind: { _tag: 'port' },
    envName: 'COMMS_PORT',
    defaultValue: '4410',
    needsRestart: true,
  },
  allowedLogin: { group: 'access', kind: { _tag: 'login' }, envName: 'COMMS_ALLOWED_LOGIN' },
  // The home listener for pocket buddies (spec 070, ADR 0032): off while unset.
  homeListenerPort: {
    group: 'access',
    kind: { _tag: 'port' },
    envName: 'COMMS_HOME_LISTENER_PORT',
    needsRestart: true,
  },
  multiplexer: {
    group: 'machine',
    kind: { _tag: 'choice', choices: MULTIPLEXERS },
    envName: 'COMMS_MULTIPLEXER',
    defaultValue: 'herdr',
  },
  herdrSocket: {
    group: 'machine',
    kind: path,
    envName: 'HERDR_SOCKET_PATH',
    defaultValue: '~/.config/herdr/herdr.sock',
  },
  hcSocket: {
    group: 'machine',
    kind: path,
    envName: 'HC_SOCKET',
    defaultValue: '~/.local/state/herdr-core/default/default.sock',
  },
  projectsFolder: {
    group: 'machine',
    kind: path,
    envName: 'COMMS_PROJECTS_ROOT',
    defaultValue: '~/Development/projects',
  },
  worktreesFolder: {
    group: 'machine',
    kind: path,
    envName: 'COMMS_WORKTREES_DIR',
    defaultValue: '~/.herdr/worktrees',
  },
  agentArguments: { group: 'machine', kind: { _tag: 'space-list' }, envName: 'COMMS_AGENT_ARGS' },
  seedExclusions: { group: 'forge', kind: { _tag: 'comma-list' }, envName: 'COMMS_SEED_EXCLUDE' },
  flightArchive: { group: 'flight-archive', kind: text, envName: 'COMMS_FLIGHT_ARCHIVE' },
  databaseUrl: {
    group: 'logbook',
    kind: { _tag: 'database-url' },
    envName: 'COMMS_DATABASE_URL',
    secret: true,
    needsRestart: true,
  },
  brainstormProvider: { group: 'brainstorm', kind: text, envName: 'COMMS_BRAINSTORM_PROVIDER' },
  brainstormModel: { group: 'brainstorm', kind: text, envName: 'COMMS_BRAINSTORM_MODEL' },
  brainstormApiKey: {
    group: 'brainstorm',
    kind: text,
    envName: 'COMMS_BRAINSTORM_API_KEY',
    secret: true,
  },
  brainstormThinking: {
    group: 'brainstorm',
    kind: { _tag: 'choice', choices: THINKING_LEVELS },
    envName: 'COMMS_BRAINSTORM_THINKING',
    defaultValue: 'off',
  },
  piCredentialFile: {
    group: 'brainstorm',
    kind: path,
    envName: 'COMMS_BRAINSTORM_PI_AUTH_FILE',
    defaultValue: '~/.pi/agent/auth.json',
  },
  speechUrl: { group: 'voice', kind: httpUrl, envName: 'COMMS_SPEECH_URL' },
  speechModel: { group: 'voice', kind: text, envName: 'COMMS_SPEECH_MODEL' },
} as const satisfies Record<string, Definition>;

export type InstanceSettingKey = keyof typeof DEFINITIONS;

/** The keys of the secrets: they are kept encrypted and never answered. */
export type SecretSettingKey = {
  [K in InstanceSettingKey]: (typeof DEFINITIONS)[K] extends { readonly secret: true } ? K : never;
}[InstanceSettingKey];

/** The keys of the settings that are not secrets. */
export type PlainSettingKey = Exclude<InstanceSettingKey, SecretSettingKey>;

export interface InstanceSetting extends Omit<Definition, 'secret' | 'needsRestart'> {
  readonly key: InstanceSettingKey;
  readonly secret: boolean;
  readonly needsRestart: boolean;
}

const isKey = (key: string): key is InstanceSettingKey => Object.hasOwn(DEFINITIONS, key);

/** Every setting, in the order of the Settings screen. */
export const INSTANCE_SETTINGS: ReadonlyArray<InstanceSetting> = Object.keys(DEFINITIONS)
  .filter(isKey)
  .map((key) => {
    const definition: Definition = DEFINITIONS[key];
    return {
      ...definition,
      key,
      secret: definition.secret === true,
      needsRestart: definition.needsRestart === true,
    };
  });

/** The setting of a key. */
export const settingOf = (key: InstanceSettingKey): InstanceSetting => {
  const found = INSTANCE_SETTINGS.find((setting) => setting.key === key);
  if (found === undefined) throw new Error(`No setting ${key}.`);
  return found;
};

/** Whether a string names a setting, such as a key the app sends. */
export const isInstanceSettingKey = isKey;

export const isSecretSettingKey = (key: InstanceSettingKey): key is SecretSettingKey =>
  settingOf(key).secret;

const issue = (field: string, message: string): FieldIssue => ({ field, message });

const LOGIN = /^[A-Za-z0-9._+-]+@[A-Za-z0-9._-]*$/u;

const checked = (
  key: InstanceSettingKey,
  value: string,
  message: string | undefined,
): Result.Result<string, InvalidInputError> =>
  message === undefined
    ? Result.succeed(value)
    : Result.fail(new InvalidInputError({ issues: [issue(key, message)] }));

const urlWith = (value: string, protocols: ReadonlyArray<string>): URL | undefined => {
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) ? url : undefined;
  } catch {
    return undefined;
  }
};

const clean = (kind: SettingKind, value: string): { value: string; message?: string } => {
  switch (kind._tag) {
    case 'text':
      return { value };
    case 'port': {
      const port = Number(value);
      return /^\d+$/u.test(value) && port >= 1 && port <= 65535
        ? { value: String(port) }
        : { value, message: 'Give a port number from 1 to 65535.' };
    }
    case 'http-url':
      return urlWith(value, ['http:', 'https:']) === undefined
        ? { value, message: 'Give an http or https URL.' }
        : { value: value.replace(/\/+$/u, '') };
    case 'database-url':
      return urlWith(value, ['postgres:', 'postgresql:']) === undefined
        ? {
            value,
            message:
              'Give a PostgreSQL URL, such as postgres://comms:<password>@127.0.0.1:5432/comms.',
          }
        : { value };
    case 'path':
      return value.startsWith('/')
        ? { value: value.length > 1 ? value.replace(/\/+$/u, '') : value }
        : { value, message: 'Give an absolute path, such as /home/<you>/projects.' };
    case 'login':
      return LOGIN.test(value)
        ? { value }
        : { value, message: 'Give a Tailscale login, such as <user>@ or <user>@github.' };
    case 'choice':
      return kind.choices.includes(value)
        ? { value }
        : { value, message: `Choose one of: ${kind.choices.join(', ')}.` };
    case 'comma-list':
      return {
        value: value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== '')
          .join(','),
      };
    case 'space-list':
      return {
        value: value
          .split(/\s+/u)
          .filter((item) => item !== '')
          .join(' '),
      };
  }
};

/**
 * Checks a value the owner gives for a setting and answers it cleaned (trimmed, without a
 * trailing slash). An empty value is refused: an empty setting is removed, not saved.
 */
export const validateSetting = (
  key: InstanceSettingKey,
  raw: string,
): Result.Result<string, InvalidInputError> => {
  const value = raw.trim();
  if (value === '') return checked(key, value, 'Give a value, or remove the setting.');
  const result = clean(settingOf(key).kind, value);
  return checked(key, result.value, result.message);
};

/** The typed settings the server runs with. */
export interface InstanceSettings {
  readonly port: number;
  readonly allowedLogin: string | undefined;
  /** The home listener's port (spec 070); none keeps it off. */
  readonly homeListenerPort: number | undefined;
  readonly multiplexer: (typeof MULTIPLEXERS)[number];
  readonly herdrSocket: string;
  readonly hcSocket: string;
  readonly projectsFolder: string;
  readonly worktreesFolder: string;
  readonly agentArguments: ReadonlyArray<string>;
  /** The mission bot's token per forge host (spec 067), by host name. */
  readonly missionBotTokens: Readonly<Record<string, string>>;
  readonly seedExclusions: ReadonlyArray<string>;
  readonly flightArchive: string | undefined;
  readonly databaseUrl: string | undefined;
  readonly brainstormProvider: string | undefined;
  readonly brainstormModel: string | undefined;
  readonly brainstormApiKey: string | undefined;
  readonly brainstormThinking: (typeof THINKING_LEVELS)[number];
  readonly piCredentialFile: string;
  readonly speechUrl: string | undefined;
  readonly speechModel: string | undefined;
}

/** The default of a setting with `~/` read as the home folder. */
export const defaultOf = (key: InstanceSettingKey, home: string): string | undefined => {
  const value = settingOf(key).defaultValue;
  return value?.startsWith('~/') === true ? `${home}${value.slice(1)}` : value;
};

/**
 * The typed settings from the stored values and the decrypted secrets. A stored value that does
 * not validate (an older or hand-edited file) counts as not set, so its default applies.
 */
export const instanceSettingsOf = (
  values: Readonly<Partial<Record<string, string>>>,
  secrets: Readonly<Partial<Record<string, string>>>,
  home: string,
  missionBotTokens: Readonly<Record<string, string>> = {},
): InstanceSettings => {
  const read = (key: InstanceSettingKey): string | undefined => {
    const stored = settingOf(key).secret ? secrets[key] : values[key];
    if (stored !== undefined) {
      const result = validateSetting(key, stored);
      if (Result.isSuccess(result)) return result.success;
    }
    return defaultOf(key, home);
  };
  const required = (key: InstanceSettingKey): string => read(key) ?? '';
  const list = (key: InstanceSettingKey, separator: string): ReadonlyArray<string> =>
    (read(key) ?? '').split(separator).filter((item) => item !== '');
  const optionalPort = (value: string | undefined) =>
    value === undefined ? undefined : Number(value);
  const multiplexer = MULTIPLEXERS.find((name) => name === read('multiplexer')) ?? 'herdr';
  const thinking = THINKING_LEVELS.find((level) => level === read('brainstormThinking')) ?? 'off';
  return {
    port: Number(required('port')),
    allowedLogin: read('allowedLogin'),
    homeListenerPort: optionalPort(read('homeListenerPort')),
    multiplexer,
    herdrSocket: required('herdrSocket'),
    hcSocket: required('hcSocket'),
    projectsFolder: required('projectsFolder'),
    worktreesFolder: required('worktreesFolder'),
    agentArguments: list('agentArguments', ' '),
    missionBotTokens,
    seedExclusions: list('seedExclusions', ','),
    flightArchive: read('flightArchive'),
    databaseUrl: read('databaseUrl'),
    brainstormProvider: read('brainstormProvider'),
    brainstormModel: read('brainstormModel'),
    brainstormApiKey: read('brainstormApiKey'),
    brainstormThinking: thinking,
    piCredentialFile: required('piCredentialFile'),
    speechUrl: read('speechUrl'),
    speechModel: read('speechModel'),
  };
};

/**
 * The secret name a mission bot token is sealed under: one per forge host (spec 067), such as
 * `missionBotToken@github.com`.
 */
export const MISSION_BOT_TOKEN_PREFIX = 'missionBotToken@';

/** The name of the one mission bot token before spec 067, moved once to its forge host. */
export const OLD_MISSION_BOT_TOKEN = 'missionBotToken';

/** The environment name of the one mission bot token before spec 067. */
export const OLD_MISSION_BOT_TOKEN_ENV = 'COMMS_MISSION_GITEA_TOKEN';

/**
 * The Gitea settings of a release before spec 067, which finds each planet's forge from its
 * origin instead: the one-time import reads the URL's host for the old bot token, and opening
 * the settings folder drops them.
 */
export const OLD_GITEA_SETTINGS = {
  url: 'giteaUrl',
  token: 'giteaToken',
  hosts: 'giteaHosts',
  urlEnv: 'COMMS_GITEA_URL',
  envNames: ['COMMS_GITEA_URL', 'COMMS_GITEA_TOKEN', 'COMMS_GITEA_HOSTS'],
} as const;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST_NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`, 'u');

/** Checks a forge host name, such as `github.com`, and answers it lowercased. */
export const validateForgeHost = (raw: string): Result.Result<string, InvalidInputError> => {
  const host = raw.trim().toLowerCase();
  return host.length <= 253 && HOST_NAME.test(host)
    ? Result.succeed(host)
    : Result.fail(
        new InvalidInputError({
          issues: [issue('host', 'Give a host name, such as github.com or git.example.com.')],
        }),
      );
};

/** The host name of a forge URL, without its port; none without one or for one that does not read. */
export const forgeHostOf = (url: string | undefined): string | undefined => {
  if (url === undefined) return undefined;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? undefined : host;
  } catch {
    return undefined;
  }
};
