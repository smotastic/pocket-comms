import {
  InvalidInputError,
  parseRemote,
  parseRepositoryUrl,
  validateLocalSetting,
  validateMemoryCoreSetting,
  type LocalMemoryCoreSetting,
  type RemoteMemoryCoreSetting,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import type {
  MemoryCoreSettingInputDto,
  MemoryCoreSettingsDto,
} from '../dto/memory-core-settings.dto.js';
import { MemoryCoreOutbound, type MemoryCoreRemote } from '../ports/memory-core.outbound.port.js';
import {
  MemoryCoreSettingsOutbound,
  type StoredMemoryCoreSetting,
  type StoredRemoteSetting,
} from '../ports/memory-core-settings.outbound.port.js';

// The memory core's setting (spec 056). At the start it loads the saved setting, copies
// `COMMS_MEMORY_CORE` once when there is none, else keeps a local memory core (spec 066), and
// hands the memory core its repository. A save is
// checked by the memory core (the git host and git) before the setting is kept. The token never
// leaves this use case except towards the memory core and the store.

const tokenIssue = (message: string) =>
  new InvalidInputError({ issues: [{ field: 'token', message }] });

export const makeMemoryCoreSettings = Effect.gen(function* () {
  const memoryCoreSettingsOutbound = yield* MemoryCoreSettingsOutbound;
  const memoryCoreOutbound = yield* MemoryCoreOutbound;
  // The facts follow the forge's settings, so they are read at each use.
  const facts = () => memoryCoreSettingsOutbound.facts;
  let saved: StoredMemoryCoreSetting | undefined;
  let loadFailure: string | undefined;
  /** Why the saved setting cannot be used, such as a mission bot setting without a bot. */
  let useFailure: string | undefined;

  /** The repository a saved setting names, with its token; none when it cannot be used. */
  const remoteOf = (setting: StoredRemoteSetting): MemoryCoreRemote | string => {
    const address = parseRepositoryUrl(setting.host, setting.url);
    if (Result.isFailure(address)) {
      return address.failure.issues.map((issue) => issue.message).join(' ');
    }
    const token = setting.access === 'mission-bot' ? facts().missionBotToken : setting.token;
    if (token === undefined) {
      return setting.access === 'mission-bot'
        ? 'The memory core uses the mission bot, but this instance has no mission bot token.'
        : 'The memory core setting has no token.';
    }
    return { host: setting.host, address: address.success, token };
  };

  /** The one-time copy of `COMMS_MEMORY_CORE` (requirement 5): the app's Gitea, the mission bot. */
  const seedOf = (seedUrl: string): RemoteMemoryCoreSetting | undefined => {
    const repository = parseRemote(seedUrl);
    const gitea = facts().appGiteaUrl?.replace(/\/+$/u, '');
    if (repository === undefined || gitea === undefined) return undefined;
    const url = `${gitea}/${repository.owner}/${repository.name}.git`;
    const checked = validateMemoryCoreSetting(
      { host: 'gitea', url, access: 'mission-bot' },
      { appGiteaUrl: gitea, missionBot: facts().missionBotToken !== undefined },
    );
    return Result.isSuccess(checked) ? checked.success.setting : undefined;
  };

  const start = Effect.gen(function* () {
    const loaded = yield* memoryCoreSettingsOutbound.load.pipe(
      Effect.catchTag('MemoryCoreSettingsStoreError', (error) =>
        Effect.as(
          Effect.logWarning('The memory core setting cannot be read').pipe(
            Effect.annotateLogs({ reason: error.reason }),
            Effect.andThen(Effect.sync(() => void (loadFailure = error.reason))),
          ),
          undefined,
        ),
      ),
    );
    if (loaded === undefined) return;
    if (Option.isSome(loaded)) {
      saved = loaded.value;
      if (facts().seedUrl !== undefined) {
        yield* Effect.logInfo(
          'COMMS_MEMORY_CORE is no longer read: the memory core is set in the app. Remove it.',
        );
      }
    } else if (facts().seedUrl === undefined) {
      // A new instance starts with a local memory core (spec 066, requirement 4). When its
      // setting cannot be kept, the memory core is still local; the next start tries again.
      const local: LocalMemoryCoreSetting = { access: 'local' };
      saved = local;
      yield* memoryCoreSettingsOutbound.save(local).pipe(
        Effect.tap(() => Effect.logInfo('The memory core starts local, with no remote.')),
        Effect.catchTag('MemoryCoreSettingsStoreError', (error) =>
          Effect.logWarning(
            'The memory core starts local, but its setting cannot be kept; the next start tries again',
          ).pipe(Effect.annotateLogs({ reason: error.reason })),
        ),
      );
    } else {
      const seed = seedOf(facts().seedUrl ?? '');
      if (seed === undefined) {
        yield* Effect.logWarning(
          'COMMS_MEMORY_CORE cannot be copied: it names no repository on the app Gitea with a mission bot. Set the memory core in the app.',
        );
      } else {
        yield* memoryCoreSettingsOutbound.save(seed).pipe(
          Effect.tap(() =>
            Effect.logInfo('COMMS_MEMORY_CORE was copied to the memory core setting; remove it.'),
          ),
          Effect.tap(() => Effect.sync(() => void (saved = seed))),
          Effect.catchTag('MemoryCoreSettingsStoreError', (error) =>
            Effect.logWarning('COMMS_MEMORY_CORE cannot be copied').pipe(
              Effect.annotateLogs({ reason: error.reason }),
            ),
          ),
        );
      }
    }
    if (saved === undefined) return;
    if (saved.access === 'local') return yield* memoryCoreOutbound.use('local');
    const remote = remoteOf(saved);
    if (typeof remote === 'string') {
      useFailure = remote;
      yield* Effect.logWarning('The memory core setting cannot be used').pipe(
        Effect.annotateLogs({ reason: remote }),
      );
      return;
    }
    yield* memoryCoreOutbound.use(remote);
  });

  /** The setting as answered: never the token, only whether one is kept. */
  const viewOf = (setting: StoredMemoryCoreSetting) =>
    setting.access === 'local'
      ? { access: 'local' as const }
      : {
          host: setting.host,
          url: setting.url,
          access: setting.access,
          tokenSet: setting.access === 'token' && setting.token !== undefined,
        };

  yield* start;

  const settings = Effect.gen(function* () {
    const connection = yield* memoryCoreOutbound.connection;
    const failure = loadFailure ?? useFailure;
    const status =
      failure !== undefined ? { state: 'none' as const, reason: failure } : connection.status;
    return {
      setting: saved === undefined ? undefined : viewOf(saved),
      missionBotAvailable:
        facts().missionBotToken !== undefined && facts().appGiteaUrl !== undefined,
      author: connection.author,
      status,
    } satisfies MemoryCoreSettingsDto;
  }).pipe(Effect.withSpan('MemoryCoreSettings.settings'));

  /** The token of a save: the one sent, else the saved one for the same host and server. */
  const tokenFor = (setting: RemoteMemoryCoreSetting, sent: string | undefined, server: string) => {
    if (setting.access === 'mission-bot') {
      const botToken = facts().missionBotToken;
      return botToken === undefined
        ? Effect.fail(tokenIssue('This instance has no mission bot.'))
        : Effect.succeed(botToken);
    }
    const given = sent?.trim() ?? '';
    if (given !== '') return Effect.succeed(Redacted.make(given));
    const kept = saved?.access === 'token' ? saved : undefined;
    const keep =
      kept?.token !== undefined &&
      kept.host === setting.host &&
      Result.match(parseRepositoryUrl(kept.host, kept.url), {
        onFailure: () => false,
        onSuccess: (address) => address.server === server,
      });
    return keep && kept?.token !== undefined
      ? Effect.succeed(kept.token)
      : Effect.fail(tokenIssue('Give a token for this repository.'));
  };

  /** The owner's save of the local memory core (spec 066, requirements 12, 13 and 16). */
  const saveLocal = (input: MemoryCoreSettingInputDto) =>
    Effect.gen(function* () {
      const local = yield* Effect.fromResult(validateLocalSetting(input));
      yield* memoryCoreOutbound.connectLocal(memoryCoreSettingsOutbound.save(local));
      saved = local;
      loadFailure = undefined;
      useFailure = undefined;
      return yield* settings;
    });

  const save = (input: MemoryCoreSettingInputDto) =>
    Effect.gen(function* () {
      if (input.access === 'local') return yield* saveLocal(input);
      const { setting, address } = yield* Effect.fromResult(
        validateMemoryCoreSetting(
          { ...input, host: input.host ?? '', url: input.url ?? '' },
          {
            appGiteaUrl: facts().appGiteaUrl,
            missionBot: facts().missionBotToken !== undefined,
          },
        ),
      );
      const token = yield* tokenFor(setting, input.token, address.server);
      const stored: StoredMemoryCoreSetting =
        setting.access === 'token' ? { ...setting, token } : setting;
      yield* memoryCoreOutbound.connect(
        { host: setting.host, address, token },
        memoryCoreSettingsOutbound.save(stored),
      );
      saved = stored;
      loadFailure = undefined;
      useFailure = undefined;
      return yield* settings;
    }).pipe(Effect.withSpan('MemoryCoreSettings.save'));

  /**
   * Hands the memory core the saved setting again, with the forge's current facts: a memory core
   * on the mission bot follows a new mission bot token or Gitea URL without a restart.
   */
  const refresh = Effect.gen(function* () {
    if (saved?.access !== 'mission-bot') return;
    const remote = remoteOf(saved);
    if (typeof remote === 'string') {
      useFailure = remote;
      return yield* Effect.logWarning('The memory core setting cannot be used').pipe(
        Effect.annotateLogs({ reason: remote }),
      );
    }
    useFailure = undefined;
    yield* memoryCoreOutbound.use(remote);
  }).pipe(Effect.withSpan('MemoryCoreSettings.refresh'));

  return { settings, save, refresh };
});
