import * as ConfigProvider from 'effect/ConfigProvider';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The instance's one configuration file (spec 044, ADR 0025): `KEY=value` lines with the names of
 * the settings in `config.ts`. A setting in the environment wins over the file.
 */

/** Where the file is when `COMMS_CONFIG` names none, below the home folder. */
export const DEFAULT_CONFIG_FILE = join('.config', 'pocket-comms', 'comms.env');

type Environment = Readonly<Record<string, string | undefined>>;

/** The file `COMMS_CONFIG` names, or the default one; `named` tells which. */
export const configFilePath = (env: Environment, home: string) => {
  const named = env['COMMS_CONFIG']?.trim() ?? '';
  return named === ''
    ? { path: join(home, DEFAULT_CONFIG_FILE), named: false }
    : { path: named, named: true };
};

export type ParsedConfigFile =
  | { readonly _tag: 'Read'; readonly values: Readonly<Record<string, string>> }
  /** `line` counts from 1. */
  | { readonly _tag: 'BadLine'; readonly line: number };

const SETTING = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/u;

/** One pair of matching quotes around a value is removed. */
const unquote = (value: string) =>
  value.length >= 2 &&
  (value.startsWith('"') || value.startsWith("'")) &&
  value.endsWith(value.charAt(0))
    ? value.slice(1, -1)
    : value;

/** Blank lines and lines that start with `#` are skipped; any other line must be `KEY=value`. */
export const parseConfigFile = (text: string): ParsedConfigFile => {
  const values: Record<string, string> = {};
  const lines = text.split(/\r?\n/u);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = SETTING.exec(line);
    if (match === null) return { _tag: 'BadLine', line: index + 1 };
    const [, key = '', value = ''] = match;
    values[key] = unquote(value.trim());
  }
  return { _tag: 'Read', values };
};

/** The file cannot be used; the message names the file, and the line when one is wrong. */
export class ConfigFileError extends Data.TaggedError('ConfigFileError')<{
  readonly message: string;
}> {}

export interface ConfigFile {
  /** The file read, or undefined when the default file is not there. */
  readonly path: string | undefined;
  readonly values: Readonly<Record<string, string>>;
}

const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

/**
 * Reads the configuration file. A missing default file is no file; a missing named file, an
 * unreadable file and a bad line fail.
 */
export const readConfigFile = (
  env: Environment,
  home: string,
): Effect.Effect<ConfigFile, ConfigFileError> =>
  Effect.gen(function* () {
    const { path, named } = configFilePath(env, home);
    const text = yield* Effect.try({
      try: (): string | undefined => readFileSync(path, 'utf8'),
      catch: (error) => error,
    }).pipe(
      Effect.catchIf(
        (error) => !named && isMissing(error),
        () => Effect.succeed(undefined),
      ),
      Effect.mapError(
        (error) =>
          new ConfigFileError({
            message: isMissing(error)
              ? `The configuration file ${path} does not exist.`
              : `The configuration file ${path} cannot be read: ${String(error)}`,
          }),
      ),
    );
    if (text === undefined) return { path: undefined, values: {} };
    const parsed = parseConfigFile(text);
    if (parsed._tag === 'BadLine') {
      return yield* new ConfigFileError({
        message: `Line ${parsed.line} of the configuration file ${path} is not KEY=value.`,
      });
    }
    return { path, values: parsed.values };
  });

/** The settings: the environment first, then the file. */
export const configProvider = (
  file: Readonly<Record<string, string>>,
  env: Environment,
): ConfigProvider.ConfigProvider =>
  ConfigProvider.orElse(
    ConfigProvider.fromEnv({ env: definedOnly(env) }),
    ConfigProvider.fromEnv({ env: { ...file } }),
  );

const definedOnly = (env: Environment): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
