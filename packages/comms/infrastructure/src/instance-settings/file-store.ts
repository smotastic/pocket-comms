import {
  InstanceSettingsOutbound,
  InstanceSettingsStoreError,
  type InstanceSettingsChange,
  type StoredInstanceSettings,
} from '@pocket-comms/comms-application';
import {
  forgeHostOf,
  INSTANCE_SETTINGS,
  isInstanceSettingKey,
  isSecretSettingKey,
  BUDDY_TOKEN_PREFIX,
  buddyTokenNameOf,
  TOOL_TOKEN_PREFIX,
  toolTokenNameOf,
  MISSION_BOT_TOKEN_PREFIX,
  OLD_MISSION_BOT_TOKEN,
  OLD_MISSION_BOT_TOKEN_ENV,
  OLD_GITEA_SETTINGS,
  validateForgeHost,
  validateSetting,
  type PlainSettingKey,
  type SecretSettingKey,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadOrCreateKey, openSecret, sealSecret } from './secret-box.js';

// The instance's settings in the settings folder (ADR 0028): `settings.json` with the plain
// values, `secrets.json` with each secret sealed under `settings.key`. A write goes to a temporary
// file that is renamed over the old one. A file that does not read is reported and left alone
// until the owner saves, so a setting is never lost to a default. The mission bot's tokens are
// secrets too, one per forge host, sealed under `missionBotToken@<host>` (spec 067).

const SETTINGS_FILE = 'settings.json';
const SECRETS_FILE = 'secrets.json';
const KEY_FILE = 'settings.key';

const Entries = Schema.Record(Schema.String, Schema.String);
const SettingsFile = Schema.Struct({ version: Schema.Literal(1), values: Entries });
const SecretsFile = Schema.Struct({ version: Schema.Literal(1), secrets: Entries });
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(SettingsFile));
const decodeSecrets = Schema.decodeUnknownOption(Schema.fromJsonString(SecretsFile));

type Environment = Readonly<Record<string, string | undefined>>;

/** Where the one-time import reads the settings: the environment wins over the file. */
export interface ImportSource {
  readonly environment: Environment;
  /** The `KEY=value` lines of `comms.env`, when there is one. */
  readonly configFile?: Readonly<Record<string, string>>;
}

export interface FileStoreOptions {
  /** The settings folder, such as `~/.config/pocket-comms`; it is created when missing. */
  readonly folder: string;
  /** Copied once into a settings folder without a settings file. */
  readonly importFrom?: ImportSource;
  /** The home folder the settings' defaults are below; the user's own by default. */
  readonly home?: string;
}

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const failure = (reason: string) => new InstanceSettingsStoreError({ reason });

const attempt = <A>(file: string, verb: string, run: () => Promise<A>) =>
  Effect.tryPromise(run).pipe(
    Effect.mapError((error) =>
      failure(`${file} cannot be ${verb} (${String(codeOf(error.cause))}).`),
    ),
  );

/** The text of a file, or `undefined` when it does not exist. */
const readText = (path: string, file: string) =>
  Effect.tryPromise(() => readFile(path, 'utf-8')).pipe(
    Effect.catch((error) =>
      codeOf(error.cause) === 'ENOENT'
        ? Effect.succeed(undefined)
        : Effect.fail(failure(`${file} cannot be read (${String(codeOf(error.cause))}).`)),
    ),
  );

const writeAtomic = (path: string, file: string, content: unknown) =>
  attempt(file, 'written', async () => {
    // A name of its own per write, so a slower earlier write never renames over a later one.
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(content), { encoding: 'utf-8', mode: 0o600 });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  });

/** The raw files as kept: plain values and sealed secrets, by key. */
interface Kept {
  readonly values: Readonly<Record<string, string>>;
  readonly sealed: Readonly<Record<string, string>>;
  readonly problem: string | undefined;
}

const validValues = (values: Readonly<Record<string, string>>) => {
  const valid: Partial<Record<PlainSettingKey, string>> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!isInstanceSettingKey(key) || isSecretSettingKey(key)) continue;
    const result = validateSetting(key, value);
    if (Result.isSuccess(result)) valid[key] = result.success;
  }
  return valid;
};

/** The forge host a sealed name keeps a mission bot token for; none for another name. */
const botHostOf = (name: string): string | undefined => {
  if (!name.startsWith(MISSION_BOT_TOKEN_PREFIX)) return undefined;
  const host = validateForgeHost(name.slice(MISSION_BOT_TOKEN_PREFIX.length));
  return Result.isSuccess(host) && host.success === name.slice(MISSION_BOT_TOKEN_PREFIX.length)
    ? host.success
    : undefined;
};

const botTokenName = (host: string) => `${MISSION_BOT_TOKEN_PREFIX}${host}`;

const buddyTokenName = (name: string) => `${BUDDY_TOKEN_PREFIX}${name}`;

const toolTokenName = (name: string) => `${TOOL_TOKEN_PREFIX}${name}`;

const snapshotOf = (kept: Kept, key: Buffer): StoredInstanceSettings => {
  const secrets: Partial<Record<SecretSettingKey, Redacted.Redacted<string>>> = {};
  const unreadable: Array<SecretSettingKey> = [];
  const botTokens: Record<string, Redacted.Redacted<string>> = {};
  const unreadableBotTokens: Array<string> = [];
  const buddyTokens: Record<string, Redacted.Redacted<string>> = {};
  const unreadableBuddyTokens: Array<string> = [];
  const toolTokens: Record<string, Redacted.Redacted<string>> = {};
  const unreadableToolTokens: Array<string> = [];
  for (const [name, sealed] of Object.entries(kept.sealed)) {
    const buddy = buddyTokenNameOf(name);
    if (buddy !== undefined) {
      const value = openSecret(key, name, sealed);
      if (value === undefined) unreadableBuddyTokens.push(buddy);
      else buddyTokens[buddy] = Redacted.make(value);
      continue;
    }
    const tool = toolTokenNameOf(name);
    if (tool !== undefined) {
      const value = openSecret(key, name, sealed);
      if (value === undefined) unreadableToolTokens.push(tool);
      else toolTokens[tool] = Redacted.make(value);
      continue;
    }
    const host = botHostOf(name);
    if (host !== undefined) {
      const value = openSecret(key, name, sealed);
      if (value === undefined) unreadableBotTokens.push(host);
      else botTokens[host] = Redacted.make(value);
      continue;
    }
    if (!isInstanceSettingKey(name) || !isSecretSettingKey(name)) continue;
    const value = openSecret(key, name, sealed);
    if (value === undefined) unreadable.push(name);
    else secrets[name] = Redacted.make(value);
  }
  return {
    values: validValues(kept.values),
    secrets,
    unreadable,
    botTokens,
    unreadableBotTokens,
    buddyTokens,
    unreadableBuddyTokens,
    toolTokens,
    unreadableToolTokens,
    problem: kept.problem,
  };
};

/**
 * The secrets with the one mission bot token of a release before spec 067 moved to the host of
 * the Gitea URL; a token the host has already wins. Without a URL that names a host, the old
 * token stays where it is: it was not used then either. `host` is the host it moved to.
 */
const movedBotToken = (
  sealed: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
  key: Buffer,
): { readonly sealed: Readonly<Record<string, string>>; readonly host?: string } => {
  const old = sealed[OLD_MISSION_BOT_TOKEN];
  const host = forgeHostOf(values[OLD_GITEA_SETTINGS.url]);
  if (old === undefined || host === undefined) return { sealed };
  const { [OLD_MISSION_BOT_TOKEN]: _moved, ...rest } = sealed;
  const name = botTokenName(host);
  if (name in rest) return { sealed: rest, host };
  const value = openSecret(key, OLD_MISSION_BOT_TOKEN, old);
  // A token that does not open cannot move; it is dropped with the old name, as entering it
  // again is the only way back.
  return value === undefined
    ? { sealed: rest, host }
    : { sealed: { ...rest, [name]: sealSecret(key, name, value) }, host };
};

/** What the one-time import takes: each setting set in the environment, else in the file. */
const importedOf = (source: ImportSource) => {
  const values: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  const imported: Array<string> = [];
  const skipped: Array<string> = [];
  for (const setting of INSTANCE_SETTINGS) {
    const raw = [source.environment[setting.envName], source.configFile?.[setting.envName]].find(
      (value) => value !== undefined && value.trim() !== '',
    );
    if (raw === undefined) {
      if (source.environment[setting.envName] !== undefined) skipped.push(setting.envName);
      continue;
    }
    const result = validateSetting(setting.key, raw);
    if (Result.isFailure(result)) {
      skipped.push(setting.envName);
      continue;
    }
    (setting.secret ? secrets : values)[setting.key] = result.success;
    imported.push(setting.envName);
  }
  // The one mission bot token before spec 067 becomes the token of the Gitea URL's host.
  const botToken = [
    source.environment[OLD_MISSION_BOT_TOKEN_ENV],
    source.configFile?.[OLD_MISSION_BOT_TOKEN_ENV],
  ].find((value) => value !== undefined && value.trim() !== '');
  const botHost = forgeHostOf(
    [source.environment[OLD_GITEA_SETTINGS.urlEnv], source.configFile?.[OLD_GITEA_SETTINGS.urlEnv]]
      .find((value) => value !== undefined && value.trim() !== '')
      ?.trim(),
  );
  const botTokens: Record<string, string> = {};
  if (botToken !== undefined && botHost !== undefined) {
    botTokens[botHost] = botToken.trim();
    imported.push(OLD_MISSION_BOT_TOKEN_ENV);
  } else if (botToken !== undefined) {
    skipped.push(OLD_MISSION_BOT_TOKEN_ENV);
  }
  return { values, secrets, botTokens, imported, skipped };
};

/** The names of the import that are still set, for the log that says they can be removed. */
const stillSetOf = (source: ImportSource | undefined) =>
  source === undefined
    ? []
    : [
        ...INSTANCE_SETTINGS.map((setting) => setting.envName),
        OLD_MISSION_BOT_TOKEN_ENV,
        ...OLD_GITEA_SETTINGS.envNames,
      ]
        .filter((name) => (source.environment[name] ?? '').trim() !== '')
        .sort();

/**
 * Opens the settings folder: makes it and the settings key when missing, and runs the one-time
 * import when the folder has no settings file yet. `fresh` tells whether it had none.
 */
export const openInstanceSettings = Effect.fn('InstanceSettings.open')(function* ({
  folder,
  importFrom,
  home = homedir(),
}: FileStoreOptions) {
  const settingsPath = join(folder, SETTINGS_FILE);
  const secretsPath = join(folder, SECRETS_FILE);
  yield* attempt(folder, 'made', async () => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await chmod(folder, 0o700);
  });
  const { key, created } = yield* attempt(KEY_FILE, 'read', () =>
    loadOrCreateKey(join(folder, KEY_FILE)),
  );

  const settingsText = yield* readText(settingsPath, SETTINGS_FILE);
  const secretsText = yield* readText(secretsPath, SECRETS_FILE);
  const storedSecrets =
    secretsText === undefined ? Option.some({ secrets: {} }) : decodeSecrets(secretsText);
  const secretsProblem = Option.isNone(storedSecrets)
    ? `${SECRETS_FILE} is not readable.`
    : undefined;
  const sealedBefore = Option.match(storedSecrets, {
    onNone: (): Readonly<Record<string, string>> => ({}),
    onSome: (file) => file.secrets,
  });
  const fresh = settingsText === undefined;
  let imported: ReadonlyArray<string> = [];
  let skipped: ReadonlyArray<string> = [];
  let kept: Kept;
  if (fresh) {
    const found = importFrom === undefined ? undefined : importedOf(importFrom);
    imported = found?.imported ?? [];
    skipped = found?.skipped ?? [];
    // A stored secret wins over the import; a damaged secrets file is left alone.
    const added = [
      ...Object.entries(found?.secrets ?? {}),
      ...Object.entries(found?.botTokens ?? {}).map(([host, value]): [string, string] => [
        botTokenName(host),
        value,
      ]),
    ].filter(([name]) => !(name in sealedBefore));
    const sealed = { ...sealedBefore };
    for (const [name, value] of added) sealed[name] = sealSecret(key, name, value);
    if (added.length > 0 && secretsProblem === undefined) {
      yield* writeAtomic(secretsPath, SECRETS_FILE, { version: 1, secrets: sealed });
    }
    yield* writeAtomic(settingsPath, SETTINGS_FILE, { version: 1, values: found?.values ?? {} });
    kept = {
      values: found?.values ?? {},
      sealed: secretsProblem === undefined ? sealed : {},
      problem: secretsProblem,
    };
  } else {
    const settings = decodeSettings(settingsText);
    const problems = [
      Option.isNone(settings) ? `${SETTINGS_FILE} is not readable.` : undefined,
      secretsProblem,
    ].filter((problem) => problem !== undefined);
    kept = {
      values: Option.match(settings, { onNone: () => ({}), onSome: (file) => file.values }),
      sealed: sealedBefore,
      problem: problems.length === 0 ? undefined : problems.join(' '),
    };
  }
  // The one mission bot token before spec 067 moves to its host once; a damaged file stays.
  const oldBotToken = OLD_MISSION_BOT_TOKEN in kept.sealed;
  const moved =
    secretsProblem === undefined ? movedBotToken(kept.sealed, kept.values, key) : undefined;
  if (moved?.host !== undefined) {
    yield* writeAtomic(secretsPath, SECRETS_FILE, { version: 1, secrets: moved.sealed });
    kept = { ...kept, sealed: moved.sealed };
  }
  // The Gitea settings before spec 067 go, once the bot token moved with their URL's host.
  const oldValues: ReadonlyArray<string> = [
    OLD_GITEA_SETTINGS.url,
    OLD_GITEA_SETTINGS.hosts,
  ].filter((name) => name in kept.values);
  if (oldValues.length > 0 && kept.problem?.includes(SETTINGS_FILE) !== true) {
    const values = Object.fromEntries(
      Object.entries(kept.values).filter(([name]) => !oldValues.includes(name)),
    );
    yield* writeAtomic(settingsPath, SETTINGS_FILE, { version: 1, values });
    kept = { ...kept, values };
  }
  if (OLD_GITEA_SETTINGS.token in kept.sealed && secretsProblem === undefined) {
    const { [OLD_GITEA_SETTINGS.token]: _dropped, ...sealed } = kept.sealed;
    yield* writeAtomic(secretsPath, SECRETS_FILE, { version: 1, secrets: sealed });
    kept = { ...kept, sealed };
  }
  let problems = {
    settings: kept.problem?.includes(SETTINGS_FILE) === true,
    secrets: secretsProblem !== undefined,
  };

  const ref = yield* SubscriptionRef.make(snapshotOf(kept, key));
  const lock = yield* Semaphore.make(1);

  const save = (change: InstanceSettingsChange) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const valueChanges = Object.entries(change.values ?? {}).filter(([name]) =>
            isInstanceSettingKey(name),
          );
          const secretChanges = [
            ...Object.entries(change.secrets ?? {}).filter(([name]) => isInstanceSettingKey(name)),
            ...Object.entries(change.botTokens ?? {})
              .filter(([host]) => botHostOf(botTokenName(host)) !== undefined)
              .map(([host, value]): [string, typeof value] => [botTokenName(host), value]),
            ...Object.entries(change.buddyTokens ?? {})
              .filter(([name]) => buddyTokenNameOf(buddyTokenName(name)) !== undefined)
              .map(([name, value]): [string, typeof value] => [buddyTokenName(name), value]),
            ...Object.entries(change.toolTokens ?? {})
              .filter(([name]) => toolTokenNameOf(toolTokenName(name)) !== undefined)
              .map(([name, value]): [string, typeof value] => [toolTokenName(name), value]),
          ];
          const values: Record<string, string> = { ...kept.values };
          for (const [name, value] of valueChanges) {
            if (value === null || value === undefined) delete values[name];
            else values[name] = value;
          }
          const sealed: Record<string, string> = { ...kept.sealed };
          for (const [name, value] of secretChanges) {
            if (value === null || value === undefined) delete sealed[name];
            else sealed[name] = sealSecret(key, name, Redacted.value(value));
          }
          // Only the file whose part changed is written: a damaged file the save does not touch
          // stays as it is.
          if (secretChanges.length > 0) {
            yield* writeAtomic(secretsPath, SECRETS_FILE, { version: 1, secrets: sealed });
            problems = { ...problems, secrets: false };
          }
          if (valueChanges.length > 0) {
            yield* writeAtomic(settingsPath, SETTINGS_FILE, { version: 1, values });
            problems = { ...problems, settings: false };
          }
          const problem = [
            problems.settings ? `${SETTINGS_FILE} is not readable.` : undefined,
            problems.secrets ? `${SECRETS_FILE} is not readable.` : undefined,
          ].filter((text) => text !== undefined);
          kept = { values, sealed, problem: problem.length === 0 ? undefined : problem.join(' ') };
          const snapshot = snapshotOf(kept, key);
          yield* SubscriptionRef.set(ref, snapshot);
          return snapshot;
        }),
      )
      .pipe(Effect.withSpan('InstanceSettings.save'));

  const settings = InstanceSettingsOutbound.of({
    home,
    current: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    save,
  });
  return {
    settings,
    fresh,
    imported,
    skipped,
    stillSet: fresh ? [] : stillSetOf(importFrom),
    newKey: created && Object.keys(sealedBefore).length > 0,
    /** The forge host the old mission bot token moved to at this start (spec 067). */
    movedBotToken: moved?.host,
    /** The old mission bot token stays: no Gitea URL names its host. */
    oldBotTokenLeft: oldBotToken && moved?.host === undefined,
  };
});

type Opened = Effect.Success<ReturnType<typeof openInstanceSettings>>;

/** Logs what opening did: a new settings key, the one-time import and what can be removed. */
export const logOpened = (opened: Opened) =>
  Effect.gen(function* () {
    if (opened.newKey) {
      yield* Effect.logWarning(
        'The settings key was missing and is made new: the saved secrets cannot be read; enter them again in the app.',
      );
    }
    if (opened.movedBotToken !== undefined) {
      yield* Effect.logInfo(
        `The mission bot token is now the token of ${opened.movedBotToken} (spec 067).`,
      );
    }
    if (opened.oldBotTokenLeft) {
      yield* Effect.logWarning(
        'The old mission bot token names no forge host: set a mission bot token per host in the app.',
      );
    }
    if (opened.imported.length > 0) {
      yield* Effect.logInfo(`Imported the settings ${opened.imported.join(', ')} once.`);
    }
    if (opened.skipped.length > 0) {
      yield* Effect.logWarning(
        `Did not import ${opened.skipped.join(', ')}: empty or not valid; set them in the app.`,
      );
    }
    if (opened.stillSet.length > 0) {
      yield* Effect.logInfo(
        `These environment settings are no longer read and can be removed: ${opened.stillSet.join(', ')}.`,
      );
    }
  });

/** The store as a layer; it logs what the one-time import did and what can be removed. */
export const layerFile = (options: FileStoreOptions) =>
  Layer.effect(
    InstanceSettingsOutbound,
    Effect.gen(function* () {
      const opened = yield* openInstanceSettings(options);
      yield* logOpened(opened);
      return opened.settings;
    }),
  );
