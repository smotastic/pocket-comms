import * as Config from 'effect/Config';
import * as Option from 'effect/Option';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The server listens on the loopback interface only; `tailscale serve`, or a browser on the
 * machine itself, is the way in (ADR 0029).
 */
export const HOST = '127.0.0.1';

/** An optional setting; an empty value counts as none. */
const optionalString = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((value) => value.trim() !== '')),
  );

/**
 * What the server needs before it can read its settings: the folders, the install's paths and
 * whether a service manager runs it. Every other setting is in the settings folder (ADR 0028).
 */
export const bootstrapConfig = Config.all({
  settingsDir: Config.String('COMMS_SETTINGS_DIR').pipe(
    Config.withDefault(join(homedir(), '.config', 'pocket-comms')),
  ),
  // The owner data: the brainstorm, images, push devices, planets and missions.
  stateDir: Config.String('COMMS_STATE_DIR').pipe(
    Config.withDefault(join(homedir(), '.pocket-comms')),
  ),
  webDist: optionalString('COMMS_WEB_DIST'),
  // pocket-cloud's deploy script (ADR 0020); none leaves deploys off.
  deployScript: optionalString('COMMS_DEPLOY_SCRIPT'),
  // Read only for the one-time copy into the memory core setting; the owner sets it in the app.
  memoryCore: optionalString('COMMS_MEMORY_CORE'),
  // Set by the service the `pocket-comms` command writes: only then can the server restart itself.
  service: Config.String('COMMS_SERVICE').pipe(
    Config.withDefault(''),
    Config.map((value) => value.trim() !== '' && value.trim() !== '0'),
  ),
});

/**
 * The release's version from its `VERSION` file (the release tarball writes it, ADR 0025), which
 * `/health/live` reports; `dev` when the server runs from the sources.
 */
export const releaseVersion = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim() || 'dev';
  } catch {
    return 'dev';
  }
};

/**
 * Voice messages need both speech settings and an http URL; otherwise they stay off and the log
 * says why.
 */
export type SpeechSettings =
  | { readonly _tag: 'On'; readonly url: string; readonly model: string }
  | { readonly _tag: 'Off' }
  | { readonly _tag: 'HalfSet' }
  | { readonly _tag: 'BadUrl' };

const isHttpUrl = (url: string) => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export const speechSettings = (
  url: Option.Option<string>,
  model: Option.Option<string>,
): SpeechSettings => {
  if (Option.isSome(url) && Option.isSome(model)) {
    if (!isHttpUrl(url.value)) return { _tag: 'BadUrl' };
    return { _tag: 'On', url: url.value, model: model.value };
  }
  return Option.isNone(url) && Option.isNone(model) ? { _tag: 'Off' } : { _tag: 'HalfSet' };
};
