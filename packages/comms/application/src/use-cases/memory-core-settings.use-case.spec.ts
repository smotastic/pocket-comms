import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { MemoryCoreSettingsInbound } from '../ports/memory-core-settings.inbound.port.js';
import { fakeLayer, FakeState } from '../testing/fakes.js';

/** The inbound port, built (and so started) with the fake state as the test set it. */
const inbound = MemoryCoreSettingsInbound.pipe(Effect.provide(MemoryCoreSettingsInbound.layer));

const GITHUB = { host: 'github', url: 'https://github.com/smotastic/memory-core.git' } as const;

const valueOf = (token: Redacted.Redacted<string> | undefined) =>
  token === undefined ? undefined : Redacted.value(token);

describe('MemoryCoreSettingsInbound at the start', () => {
  it.effect('copies COMMS_MEMORY_CORE once as the app Gitea with the mission bot', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCore.configured = false;
      state.memoryCoreFacts = {
        ...state.memoryCoreFacts,
        seedUrl: 'gitea:smotastic/memory-core.git',
      };

      const settings = yield* (yield* inbound).settings;

      expect(state.memoryCoreSetting).toEqual({
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
      });
      expect(settings.setting).toEqual({
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
        tokenSet: false,
      });
      expect(state.memoryCore.remote?.address.cloneUrl).toBe(
        'http://localhost:3000/smotastic/memory-core.git',
      );
      expect(valueOf(state.memoryCore.remote?.token)).toBe('bot-token');
      expect(settings.status).toEqual({ state: 'unchecked' });
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('uses the saved setting and not COMMS_MEMORY_CORE once a setting exists', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreFacts = { ...state.memoryCoreFacts, seedUrl: 'gitea:other/core.git' };
      state.memoryCoreSetting = { ...GITHUB, access: 'token', token: Redacted.make('ghp_1') };

      yield* inbound;

      expect(state.memoryCore.remote?.address.cloneUrl).toBe(GITHUB.url);
      expect(valueOf(state.memoryCore.remote?.token)).toBe('ghp_1');
      expect(state.memoryCoreSetting?.url).toBe(GITHUB.url);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('has no memory core without a setting or a seed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;

      yield* inbound;

      expect(state.memoryCore.remote).toBeUndefined();
      expect(state.memoryCoreSetting).toBeUndefined();
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('reports a setting file that does not read as no memory core, with the reason', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreSettingFailure = 'memory-core.json is not readable.';
      state.memoryCore.status = { state: 'none' };

      const settings = yield* (yield* inbound).settings;

      expect(settings.status).toEqual({
        state: 'none',
        reason: 'memory-core.json is not readable.',
      });
    }).pipe(Effect.provide(fakeLayer())),
  );
  it.effect('says why a saved setting cannot be used', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreFacts = { appGiteaUrl: 'http://localhost:3000' };
      state.memoryCoreSetting = {
        host: 'gitea',
        url: 'http://localhost:3000/me/memory-core.git',
        access: 'mission-bot',
      };
      state.memoryCore.status = { state: 'none' };

      const settings = yield* (yield* inbound).settings;

      expect(settings.status).toEqual({
        state: 'none',
        reason: 'The memory core uses the mission bot, but this instance has no mission bot token.',
      });
      expect(state.memoryCore.remote).toBeUndefined();
    }).pipe(Effect.provide(fakeLayer())),
  );
});

describe('MemoryCoreSettingsInbound.save', () => {
  it.effect('checks and keeps a GitHub setting, and never answers the token', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.gitHostUsers.set('ghp_new', { id: 12, login: 'smotastic' });

      const answer = yield* (yield* inbound).save({ ...GITHUB, access: 'token', token: 'ghp_new' });

      expect(answer).toEqual({
        setting: { ...GITHUB, access: 'token', tokenSet: true },
        missionBotAvailable: true,
        author: { name: 'smotastic', email: '12+smotastic@users.noreply.github.com' },
        status: { state: 'connected', user: 'smotastic', at: expect.any(String) },
      });
      expect(JSON.stringify(answer)).not.toContain('ghp_new');
      expect(valueOf(state.memoryCoreSetting?.token)).toBe('ghp_new');
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('keeps the saved token when none is sent for the same host and server', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreSetting = { ...GITHUB, access: 'token', token: Redacted.make('ghp_old') };
      state.gitHostUsers.set('ghp_old', { login: 'smotastic' });

      yield* (yield* inbound).save({
        host: 'github',
        url: 'https://github.com/smotastic/other.git',
        access: 'token',
      });

      expect(valueOf(state.memoryCoreSetting?.token)).toBe('ghp_old');
      expect(state.memoryCoreSetting?.url).toBe('https://github.com/smotastic/other.git');
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('asks for a token on another server or host', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreSetting = { ...GITHUB, access: 'token', token: Redacted.make('ghp_old') };

      const refused = yield* Effect.flip(
        (yield* inbound).save({
          host: 'gitlab',
          url: 'https://gitlab.com/me/core.git',
          access: 'token',
        }),
      );

      expect(refused).toMatchObject({
        _tag: 'InvalidInputError',
        issues: [{ field: 'token', message: 'Give a token for this repository.' }],
      });
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('names every failed field before anything is checked', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;

      const refused = yield* Effect.flip(
        (yield* inbound).save({
          host: 'github',
          url: 'git@github.com:a/b.git',
          access: 'mission-bot',
        }),
      );

      expect(refused._tag).toBe('InvalidInputError');
      expect(state.memoryCoreSetting).toBeUndefined();
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('keeps the old setting when the git host refuses the token', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const before = { ...GITHUB, access: 'token', token: Redacted.make('ghp_old') } as const;
      state.memoryCoreSetting = before;

      const refused = yield* Effect.flip(
        (yield* inbound).save({ ...GITHUB, access: 'token', token: 'ghp_bad' }),
      );

      expect(refused).toMatchObject({
        _tag: 'GitHostRefusedError',
        reason: 'GitHub refused the token.',
      });
      expect(state.memoryCoreSetting).toBe(before);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('keeps the old setting when the move is refused', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreFacts = { ...state.memoryCoreFacts, seedUrl: 'gitea:me/memory-core.git' };
      state.memoryCore.moveRefused = 'The memory core has commits that are not pushed yet.';
      state.gitHostUsers.set('ghp_new', { login: 'smotastic' });

      const refused = yield* Effect.flip(
        (yield* inbound).save({ ...GITHUB, access: 'token', token: 'ghp_new' }),
      );

      expect(refused._tag).toBe('MemoryCoreMoveRefusedError');
      expect(state.memoryCoreSetting?.access).toBe('mission-bot');
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('saves the mission bot for the app Gitea with the bot token, keeping no token', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.gitHostUsers.set('bot-token', { login: 'mission-bot' });

      const answer = yield* (yield* inbound).save({
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
        token: 'ignored',
      });

      expect(state.memoryCoreSetting).toEqual({
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
      });
      expect(answer.setting?.tokenSet).toBe(false);
      expect(answer.author?.name).toBe('mission-bot');
    }).pipe(Effect.provide(fakeLayer())),
  );
});

describe('MemoryCoreSettingsInbound.refresh', () => {
  it.effect('hands the memory core the new mission bot token after the forge changed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreSetting = {
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
      };
      const memoryCoreSettings = yield* inbound;
      expect(valueOf(state.memoryCore.remote?.token)).toBe('bot-token');

      state.memoryCoreFacts = { ...state.memoryCoreFacts, missionBotToken: Redacted.make('new') };
      yield* memoryCoreSettings.refresh;

      expect(valueOf(state.memoryCore.remote?.token)).toBe('new');
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('leaves a memory core with its own token as it is', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCoreSetting = { ...GITHUB, access: 'token', token: Redacted.make('ghp_1') };
      const memoryCoreSettings = yield* inbound;
      state.memoryCoreFacts = { ...state.memoryCoreFacts, missionBotToken: Redacted.make('new') };
      yield* memoryCoreSettings.refresh;
      expect(valueOf(state.memoryCore.remote?.token)).toBe('ghp_1');
    }).pipe(Effect.provide(fakeLayer())),
  );
});
