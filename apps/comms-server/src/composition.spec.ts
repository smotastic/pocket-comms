import { afterEach, describe, expect, it } from '@effect/vitest';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Layer from 'effect/Layer';
import { HttpRouter, HttpServer } from 'effect/http';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstanceSettingsOutbound } from '@pocket-comms/comms-application';
import { Forge, InstanceSettings, Repositories } from '@pocket-comms/comms-infrastructure';
import * as Effect from 'effect/Effect';
import { server } from './composition.js';

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
});

// A repositories root with `app`, whose origin is on the app's Gitea. Its git never sees the
// variables a git hook sets.
const repositoriesRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'planets-'));
  mkdirSync(join(root, 'app'));
  const env = { ...Repositories.gitEnvironment(process.env) };
  execFileSync('git', ['init', '--quiet'], { cwd: join(root, 'app'), env, stdio: 'pipe' });
  execFileSync('git', ['remote', 'add', 'origin', 'gitea:owner/app.git'], {
    cwd: join(root, 'app'),
    env,
    stdio: 'pipe',
  });
  return root;
};

const cli = (stdout: string, stderr = '', code = 0): Forge.CliAnswer => ({
  code,
  stdout: Buffer.from(stdout),
  stderr,
  missing: false,
});

/**
 * A machine whose `tea` is logged in to the Gitea at 127.0.0.1 (the host the alias `gitea`
 * names), or has no login; `gh` and `glab` are not installed. No test runs a real forge CLI.
 */
const fakeForge =
  (loggedIn: boolean): Forge.CliRunner =>
  (program, args) =>
    Effect.succeed(
      program === 'ssh'
        ? cli(`hostname ${args[1] === 'gitea' ? '127.0.0.1' : args[1]}\n`)
        : program !== 'tea'
          ? { ...cli('', '', 1), missing: true }
          : args[0] === 'logins'
            ? cli(
                JSON.stringify(
                  loggedIn ? [{ name: 'local', url: 'http://127.0.0.1:9', user: 'owner' }] : [],
                ),
              )
            : cli('[]', 'HTTP/1.1 200 OK\n'),
    );

// The server as `main.ts` composes it, served in process, with Herdr away and a fake forge CLI.
// Its settings are in a settings folder of its own; `save` changes them while it runs.
const serve = (
  planets = mkdtempSync(join(tmpdir(), 'planets-')),
  stateDir = mkdtempSync(join(tmpdir(), 'state-')),
  speech?: { readonly url: string; readonly model: string },
  multiplexer: 'herdr' | 'hc' = 'herdr',
  seedExclude: ReadonlyArray<string> = [],
  teaLoggedIn = true,
  /** The one mission bot token a release before spec 067 kept, with its Gitea URL. */
  oldBotToken?: string,
) => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  const values = {
    allowedLogin: 'smotastic@',
    multiplexer,
    herdrSocket: join(mkdtempSync(join(tmpdir(), 'no-herdr-')), 'herdr.sock'),
    hcSocket: join(mkdtempSync(join(tmpdir(), 'no-hc-')), 'hc.sock'),
    projectsFolder: planets,
    worktreesFolder: mkdtempSync(join(tmpdir(), 'worktrees-')),
    ...(seedExclude.length === 0 ? {} : { seedExclusions: seedExclude.join(',') }),
    ...(oldBotToken === undefined ? {} : { giteaUrl: 'http://127.0.0.1:9' }),
    ...(speech === undefined ? {} : { speechUrl: speech.url, speechModel: speech.model }),
  };
  const settingsDir = join(mkdtempSync(join(tmpdir(), 'settings-')), 'pocket-comms');
  mkdirSync(settingsDir, { recursive: true });
  writeFileSync(join(settingsDir, 'settings.json'), JSON.stringify({ version: 1, values }));
  if (oldBotToken !== undefined) {
    const key = randomBytes(32);
    writeFileSync(join(settingsDir, 'settings.key'), key, { mode: 0o600 });
    const sealed = InstanceSettings.sealSecret(key, 'missionBotToken', oldBotToken);
    writeFileSync(
      join(settingsDir, 'secrets.json'),
      JSON.stringify({ version: 1, secrets: { missionBotToken: sealed } }),
    );
  }
  const store = InstanceSettings.layerFile({ folder: settingsDir });
  const web = HttpRouter.toWebHandler(
    Layer.unwrap(
      Effect.gen(function* () {
        const kept = yield* InstanceSettingsOutbound;
        return server({
          settings: InstanceSettings.typedSettings(yield* kept.current, home),
          home,
          settingsDir,
          missionSettings: '/release/mission/claude-settings.json',
          stateDir,
          version: '0.40.0',
          forgeRun: fakeForge(teaLoggedIn),
        });
      }),
    ).pipe(
      Layer.provideMerge(store),
      Layer.provide(HttpServer.layerServices),
      // No brainstorm settings, whatever the environment of the test holds.
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
    ),
    { disableLogger: true },
  );
  dispose = web.dispose;
  return (path: string, init: RequestInit = {}) =>
    web.handler(
      new Request(`https://mini.tail5e6d.ts.net${path}`, {
        ...init,
        headers: {
          ...init.headers,
          host: 'mini.tail5e6d.ts.net',
          'tailscale-user-login': 'smotastic@github',
        },
      }),
    );
};

describe('the composed server', () => {
  it('answers 503 for the agents while Herdr is away', async () => {
    const response = await serve()('/api/v1/agents');

    expect(response.status).toBe(503);
  });

  it('seeds the planets when it starts without a registry', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    const call = serve(repositoriesRoot(), stateDir);

    await call('/api/v1/agents');

    expect(JSON.parse(readFileSync(join(stateDir, 'planets.json'), 'utf-8'))).toEqual({
      version: 1,
      appsSeeded: true,
      planets: [{ name: 'app', autonomy: 'manual', apps: [] }],
    });
  });

  it('leaves the repositories COMMS_SEED_EXCLUDE names out of the seed (spec 041)', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    const call = serve(repositoriesRoot(), stateDir, undefined, 'herdr', ['app']);

    await call('/api/v1/agents');

    expect(JSON.parse(readFileSync(join(stateDir, 'planets.json'), 'utf-8'))).toEqual({
      version: 1,
      appsSeeded: true,
      planets: [],
    });
  });

  it('answers 503 for the planets while Herdr is away', async () => {
    expect((await serve()('/api/v1/planets')).status).toBe(503);
  });

  it("lists a Gitea planet's issues through tea (spec 067)", async () => {
    const response = await serve(repositoriesRoot())('/api/v1/planets/app/issues');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      _tag: 'Listed',
      repository: {
        forge: 'gitea',
        owner: 'owner',
        name: 'app',
        url: 'http://127.0.0.1:9/owner/app',
      },
      issues: [],
    });
  });

  it('says how to reach the forge of a planet no CLI is logged in to (spec 067)', async () => {
    // Without a forge the seed registers nothing; the owner registered `app` by hand.
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    writeFileSync(
      join(stateDir, 'planets.json'),
      JSON.stringify({
        version: 1,
        appsSeeded: true,
        planets: [{ name: 'app', autonomy: 'manual', apps: [] }],
      }),
    );
    const call = serve(repositoriesRoot(), stateDir, undefined, 'herdr', [], false);
    const response = await call('/api/v1/planets/app/issues');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      _tag: 'NoForge',
      reason: expect.stringContaining('tea login add --url https://127.0.0.1'),
    });
  });

  it('starts with a local memory core that keeps a note in the state folder (spec 066)', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    const call = serve(undefined, stateDir);

    const settings = await call('/api/v1/memory/settings');
    expect(await settings.json()).toMatchObject({
      setting: { access: 'local' },
      status: { state: 'local' },
    });
    const created = await call('/api/v1/memory/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'local-note',
        summary: 'A note on this machine.',
        planet: null,
        tags: [],
        body: '# A note on this machine',
      }),
    });

    expect(created.status).toBe(201);
    expect(existsSync(join(stateDir, 'memory-core', 'notes', 'local-note.md'))).toBe(true);
  });

  it("moves the old mission bot token to the Gitea URL's host at the start (spec 067)", async () => {
    // The Gitea URL of the old release names the host; the setting itself is gone after the move.
    const call = serve(undefined, undefined, undefined, 'herdr', [], true, 'old-bot-secret');
    const response = await call('/api/v1/settings/mission-bot-tokens');
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ hosts: [{ host: '127.0.0.1', status: 'set' }] });
    expect(text).not.toContain('old-bot-secret');
  });

  it('refuses a restart when no service manager runs it', async () => {
    const response = await serve()('/api/v1/settings/restart', { method: 'POST' });
    expect(response.status).toBe(409);
  });

  it('answers 404 for the issues of an unknown planet', async () => {
    expect((await serve()('/api/v1/planets/nope/issues')).status).toBe(404);
  });

  it('says that the brainstorm is not set up without a model, and still serves', async () => {
    const response = await serve()('/api/v1/brainstorm');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      _tag: 'NotSetUp',
      reason: 'Set COMMS_BRAINSTORM_PROVIDER and COMMS_BRAINSTORM_MODEL.',
    });
  });

  it('serves an empty activity timeline while Herdr is away', async () => {
    const response = await serve()('/api/v1/activity');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ events: [] });
  });

  it.each(['herdr', 'hc'] as const)(
    'works with %s as its multiplexer and names it while it is away',
    async (multiplexer) => {
      const response = await serve(undefined, undefined, undefined, multiplexer)('/api/v1/events');
      const reader = response.body?.getReader();
      const first = await reader?.read();
      await reader?.cancel();

      expect(new TextDecoder().decode(first?.value)).toContain(
        `"_tag":"Unavailable","multiplexer":"${multiplexer}"`,
      );
    },
  );

  it('is not ready while Herdr is away', async () => {
    expect((await serve()('/health/ready')).status).toBe(503);
  });

  it('makes the push keys in the state folder and keeps them', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    const first = await serve(undefined, stateDir)('/api/v1/push/key');
    const { publicKey } = (await first.json()) as { publicKey: string };
    await dispose?.();

    const again = await serve(undefined, stateDir)('/api/v1/push/key');

    expect(first.status).toBe(200);
    expect(await again.json()).toEqual({ publicKey });
    expect(existsSync(join(stateDir, 'push', 'vapid.json'))).toBe(true);
  });

  it('keeps the push keys and devices that comms kept in `push/` before pocket-push', async () => {
    // The files of a server from before pocket-push, so a deploy keeps every device subscribed.
    const stateDir = mkdtempSync(join(tmpdir(), 'state-'));
    const publicKey =
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    const privateKey = Buffer.alloc(32, 1).toString('base64url');
    mkdirSync(join(stateDir, 'push'));
    writeFileSync(
      join(stateDir, 'push', 'vapid.json'),
      JSON.stringify({ version: 1, publicKey, privateKey }),
    );
    const iphone = {
      endpoint: 'https://web.push.apple.com/QGuQyavXutnMH',
      keys: { p256dh: 'p', auth: 'a' },
    };
    writeFileSync(
      join(stateDir, 'push', 'subscriptions.json'),
      JSON.stringify({ version: 1, subscriptions: [iphone] }),
    );
    const call = serve(undefined, stateDir);

    const key = await call('/api/v1/push/key');
    const removed = await call('/api/v1/push/subscriptions/remove', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://push.example/other' }),
    });

    expect(await key.json()).toEqual({ publicKey });
    expect(removed.status).toBe(204);
    expect(JSON.parse(readFileSync(join(stateDir, 'push', 'subscriptions.json'), 'utf-8'))).toEqual(
      { version: 1, subscriptions: [iphone] },
    );
    expect(existsSync(join(stateDir, 'vapid.json'))).toBe(false);
  });

  it('is live while it runs, and says which version runs', async () => {
    const live = await serve()('/health/live');

    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: 'live', version: '0.40.0' });
  });
});

describe('voice messages in the composed server', () => {
  const voiceMessage = {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2]),
  };

  it('are not set up without the speech settings', async () => {
    const response = await serve()('/api/v1/speech/transcriptions', voiceMessage);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:speech-not-set-up',
    });
  });

  it('go to the speech service the settings name', async () => {
    const speech = { url: 'http://127.0.0.1:9/v1', model: 'Systran/faster-whisper-small' };

    const response = await serve(
      undefined,
      undefined,
      speech,
    )('/api/v1/speech/transcriptions', voiceMessage);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:speech-unavailable',
      detail: 'The speech service cannot be reached.',
    });
  });
});
