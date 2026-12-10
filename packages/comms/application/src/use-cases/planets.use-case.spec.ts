import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { TestClock } from 'effect/testing';
import {
  ForgeNotSupportedError,
  PlanetExistsError,
  PlanetNotFoundError,
  PlanetsStoreError,
  RepositoryNotFoundError,
} from '../errors.js';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { fakeIssue, fakeLayer, FakeState } from '../testing/fakes.js';
import { makePlanetRegistry } from './planet-registry.js';

const layer = () => PlanetsInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const repositories = [
  { name: 'zeta', path: '/work/zeta' },
  { name: 'beta', path: '/work/beta' },
  { name: 'app', path: '/work/app' },
];

describe('PlanetsInbound.list', () => {
  it.effect('offers the planets open in Herdr first, then the others by name', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.planets = repositories;
      state.registry = {
        planets: [
          { name: 'app', autonomy: 'manual' },
          { name: 'zeta', autonomy: 'manual' },
        ],
      };

      const listed = yield* PlanetsInbound.use((inbound) => inbound.list);

      expect(listed).toEqual({
        planets: [
          { name: 'app', open: true },
          { name: 'zeta', open: false },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('leaves out a registered planet whose folder is gone', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [{ name: 'gone', autonomy: 'manual' }] };

      const listed = yield* PlanetsInbound.use((inbound) => inbound.list);

      expect(listed).toEqual({ planets: [] });
    }).pipe(Effect.provide(layer())),
  );

  it.effect("reads only the planets' folders, not every repository below the root", () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.planets = repositories;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };

      yield* PlanetsInbound.use((inbound) => inbound.list);

      expect(state.rootReads).toBe(0);
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.others', () => {
  it.effect('lists the repositories below the root that are not planets, in the root order', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.planets = repositories;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };

      const others = yield* PlanetsInbound.use((inbound) => inbound.others);

      expect(others).toEqual({ repositories: ['zeta', 'beta'] });
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.register', () => {
  it.effect('registers a repository below the root at manual', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.planets = repositories;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };

      yield* PlanetsInbound.use((inbound) => inbound.register('beta'));

      expect(state.registry).toEqual({
        planets: [
          { name: 'app', autonomy: 'manual' },
          { name: 'beta', autonomy: 'manual' },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a planet already registered and a name no repository has', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };

      const again = yield* PlanetsInbound.use((inbound) => inbound.register('app')).pipe(
        Effect.flip,
      );
      const unknown = yield* PlanetsInbound.use((inbound) => inbound.register('../etc')).pipe(
        Effect.flip,
      );

      expect(again).toEqual(new PlanetExistsError({ planet: 'app' }));
      expect(unknown).toEqual(new RepositoryNotFoundError({ name: '../etc' }));
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reports a registry that cannot be saved', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [] };
      state.registryFailure = 'disk full';

      const error = yield* PlanetsInbound.use((inbound) => inbound.register('app')).pipe(
        Effect.flip,
      );

      expect(error).toEqual(new PlanetsStoreError({ reason: 'disk full' }));
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.unregister', () => {
  it.effect('removes the planet with its settings, and refuses one that is not a planet', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;

      yield* PlanetsInbound.use((inbound) => inbound.unregister('app'));
      const error = yield* PlanetsInbound.use((inbound) => inbound.unregister('app')).pipe(
        Effect.flip,
      );

      expect(state.registry).toEqual({ planets: [] });
      expect(error).toEqual(new PlanetNotFoundError({ planet: 'app' }));
    }).pipe(Effect.provide(layer())),
  );
});

describe('the seed', () => {
  const seed = Effect.flatMap(makePlanetRegistry, (registry) =>
    registry.seed(new Set(['pocket-cloud'])),
  );

  it.effect('registers the repositories on Gitea once, without pocket-cloud', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = 'none';
      state.planets = [
        { name: 'app', path: '/work/app' },
        { name: 'pocket-cloud', path: '/work/pocket-cloud' },
        { name: 'setup', path: '/work/setup' },
      ];
      state.origins.set('pocket-cloud', 'gitea:owner/pocket-cloud.git');
      state.origins.set('setup', 'git@github.com:owner/setup.git');

      yield* seed;

      expect(state.registry).toEqual({
        appsSeeded: true,
        planets: [{ name: 'app', autonomy: 'manual', apps: [] }],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('leaves the planets of a registry alone, and seeds no allowed app once', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = {
        planets: [
          { name: 'pocket-home', autonomy: 'missions' },
          { name: 'pocket-field', autonomy: 'manual' },
        ],
      };

      yield* seed;

      const seeded = {
        appsSeeded: true,
        planets: [
          { name: 'pocket-home', autonomy: 'missions', apps: [] },
          { name: 'pocket-field', autonomy: 'manual', apps: [] },
        ],
      };
      expect(state.registry).toEqual(seeded);
      state.registry = {
        ...seeded,
        planets: [{ name: 'pocket-home', autonomy: 'missions', apps: [] }],
      };
      yield* seed;
      expect(state.registry).toEqual({
        appsSeeded: true,
        planets: [{ name: 'pocket-home', autonomy: 'missions', apps: [] }],
      });
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.preflight', () => {
  const ready = (state: FakeState['Service']) => {
    state.giteaRepositories.set('owner/app', {
      defaultBranch: 'master',
      files: new Map([
        ['AGENTS.md', '# app\n\n```json mission-control\n{"verify":"make check"}\n```\n'],
        ['.github/workflows/ci.yml', 'on: push'],
      ]),
      runs: [{ status: 'completed', conclusion: 'success' }],
    });
  };

  it.effect('is go for a ready planet, at the chosen level', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state);

      const preflight = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));

      expect(preflight.result).toBe('go');
      expect(preflight.checks.map((check) => check.passed)).toEqual([
        true,
        true,
        true,
        true,
        true,
        true,
        true,
      ]);
      expect(preflight.autonomy).toEqual({ chosen: 'manual', effective: 'manual' });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('is no-go, with the reason, without a verify command or green CI', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.giteaRepositories.set('owner/app', {
        defaultBranch: 'main',
        files: new Map([
          ['AGENTS.md', '# app\n\n```json mission-control\n{"releases":[]}\n```\n'],
          ['.gitea/workflows/ci.yaml', 'on: push'],
          ['package.json', '{"scripts":{"verify":"pocket-ci verify"}}'],
        ]),
        runs: [{ status: 'running' }, { status: 'completed', conclusion: 'failure' }],
      });

      const preflight = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));

      expect(preflight.result).toBe('no-go');
      expect(preflight.checks.filter((check) => !check.passed)).toEqual([
        {
          check: 'ci-green',
          passed: false,
          reason: 'The newest finished run on main ended as failure; a newer run is still going.',
        },
        {
          check: 'verify-command',
          passed: false,
          reason: 'The `json mission-control` block of AGENTS.md names no `verify` command.',
        },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('is no-go, not an error, when Gitea cannot be reached or has no token', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.giteaFailure = 'Gitea cannot be reached.';

      const down = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      state.giteaFailure = undefined;
      state.giteaConfigured = false;
      yield* TestClock.adjust('61 seconds');
      const noToken = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));

      expect(down.result).toBe('no-go');
      expect(down.checks[1]?.reason).toBe('Not checked: Gitea cannot be reached.');
      expect(noToken.checks[1]?.reason).toBe('Not checked: tea has no login for gitea.');
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reads the forge logins again for a fresh preflight only (spec 067)', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(state.forgeRefreshes).toBe(0);
      yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(state.forgeRefreshes).toBe(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect(
    'fails every check for a planet whose origin has no forge, or a missing repository',
    () =>
      Effect.gen(function* () {
        const state = yield* FakeState;
        state.origins.set('app', 'git@github.com:owner/app.git');

        const elsewhere = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
        state.origins.set('app', 'gitea:owner/app.git');
        yield* TestClock.adjust('61 seconds');
        const missing = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));

        expect(elsewhere.checks[0]?.reason).toBe(
          'No forge CLI on this machine has a login for github.com.',
        );
        expect(missing.checks[1]?.reason).toBe(
          'Not checked: Gitea has no repository owner/app, or smotastic cannot read it.',
        );
        expect(missing.result).toBe('no-go');
      }).pipe(Effect.provide(layer())),
  );

  it.effect('reuses a preflight for 60 seconds, then reads Gitea again', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state);

      yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      const calls = state.giteaCalls.length;
      yield* TestClock.adjust('30 seconds');
      yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(state.giteaCalls.length).toBe(calls);

      yield* TestClock.adjust('31 seconds');
      yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(state.giteaCalls.length).toBeGreaterThan(calls);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reads again at once when asked for a fresh one (spec 035)', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state);

      yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      const calls = state.giteaCalls.length;
      yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(state.giteaCalls.length).toBeGreaterThan(calls);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('is no-go without the mission bot, and caps missions to manual', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state);
      state.bot.configured = false;
      state.registry = { planets: [{ name: 'app', autonomy: 'missions' }] };

      const preflight = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));

      expect(preflight.result).toBe('no-go');
      expect(preflight.checks.find((check) => check.check === 'mission-bot')).toEqual({
        check: 'mission-bot',
        passed: false,
        reason:
          'Missions have no bot token for gitea: set its mission bot token in Settings, under The forge.',
      });
      expect(preflight.autonomy).toEqual({ chosen: 'missions', effective: 'manual' });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('asks the bot of a GitLab planet, and names the host that has no bot token', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state);
      state.origins.set('app', 'git@gitlab.test:owner/app.git');
      state.registry = { planets: [{ name: 'app', autonomy: 'missions' }] };

      const withToken = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(withToken.checks.find((check) => check.check === 'mission-bot')).toMatchObject({
        passed: true,
      });

      state.bot.noTokenHosts.add('gitlab.test');
      const preflight = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));

      expect(preflight.checks[0]).toMatchObject({ check: 'forge', passed: true });
      expect(preflight.checks.find((check) => check.check === 'mission-bot')).toEqual({
        check: 'mission-bot',
        passed: false,
        reason:
          'Missions have no bot token for gitlab.test: set its mission bot token in Settings, under The forge.',
      });
      expect(preflight.autonomy).toEqual({ chosen: 'missions', effective: 'manual' });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a repository that is not a planet', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [] };

      const error = yield* PlanetsInbound.use((inbound) => inbound.preflight('app')).pipe(
        Effect.flip,
      );

      expect(error).toEqual(new PlanetNotFoundError({ planet: 'app' }));
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.choose', () => {
  it.effect('sets missions or autopilot, and refuses a repository that is not a planet', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };

      yield* PlanetsInbound.use((inbound) => inbound.choose('app', 'missions'));
      expect(state.registry).toEqual({ planets: [{ name: 'app', autonomy: 'missions' }] });
      yield* PlanetsInbound.use((inbound) => inbound.choose('app', 'autopilot'));
      const unknown = yield* PlanetsInbound.use((inbound) => inbound.choose('beta', 'manual')).pipe(
        Effect.flip,
      );

      expect(state.registry).toEqual({ planets: [{ name: 'app', autonomy: 'autopilot' }] });
      expect(unknown).toEqual(new PlanetNotFoundError({ planet: 'beta' }));
    }).pipe(Effect.provide(layer())),
  );

  it.effect('allows only manual on a forge Pocket Comms does not support (spec 041)', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [{ name: 'app', autonomy: 'manual' }] };
      state.origins.set('app', 'git@github.com:owner/app.git');

      const missions = yield* PlanetsInbound.use((inbound) =>
        inbound.choose('app', 'missions'),
      ).pipe(Effect.flip);
      const autopilot = yield* PlanetsInbound.use((inbound) =>
        inbound.choose('app', 'autopilot'),
      ).pipe(Effect.flip);
      expect(missions).toEqual(new ForgeNotSupportedError({ planet: 'app', host: 'github.com' }));
      expect(autopilot).toEqual(new ForgeNotSupportedError({ planet: 'app', host: 'github.com' }));
      expect(state.registry).toEqual({ planets: [{ name: 'app', autonomy: 'manual' }] });

      state.registry = { planets: [{ name: 'app', autonomy: 'missions' }] };
      yield* PlanetsInbound.use((inbound) => inbound.choose('app', 'manual'));
      expect(state.registry).toEqual({ planets: [{ name: 'app', autonomy: 'manual' }] });
    }).pipe(Effect.provide(layer())),
  );
});

describe('PlanetsInbound.preflight: deploy (spec 036)', () => {
  const agentsMd = (block: string) => `# app\n\n\`\`\`json mission-control\n${block}\n\`\`\`\n`;
  const ready = (state: FakeState['Service'], agents: string) => {
    state.giteaRepositories.set('owner/app', {
      defaultBranch: 'master',
      files: new Map([
        ['AGENTS.md', agents],
        ['.github/workflows/ci.yml', 'on: push'],
      ]),
      runs: [{ status: 'completed', conclusion: 'success' }],
    });
    state.registry = {
      appsSeeded: true,
      planets: [{ name: 'app', autonomy: 'missions', apps: ['pocket-app'] }],
    };
  };
  const block =
    '{"verify":"make check","deploy":"pocket-cloud","releases":[{"tag":"app-v","app":"pocket-app"}]}';

  it.effect('deploys when AGENTS.md names a release whose app the script can deploy', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, agentsMd(block));
      const preflight = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(preflight.deploy.deploys).toBe(true);
      expect(preflight.deploy.checks.map((check) => check.passed)).toEqual([
        true,
        true,
        true,
        true,
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('does not deploy without a block, without a script, or with an unready app', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, '# app');
      const none = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(none.result).toBe('no-go');
      expect(none.deploy.deploys).toBe(false);
      expect(none.deploy.checks[1]?.reason).toContain('no `json mission-control` block');

      ready(state, agentsMd(block));
      state.deploy.checks.set('pocket-app', { ready: false, reason: 'No health URL.' });
      const unready = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(unready.deploy.checks[3]).toEqual({
        check: 'deploy-apps',
        passed: false,
        reason: 'No health URL.',
      });

      state.deploy.configured = false;
      const noScript = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(noScript.deploy.checks[2]?.passed).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('is no-go after a rolled-back deploy until its fix issue is closed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, agentsMd(block));
      state.issues.set('owner/app', [fakeIssue({ number: 9 })]);
      state.missions = {
        seenAt: 0,
        missions: [
          {
            id: 'm-1',
            planet: 'app',
            repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' },
            issue: { number: 3, title: 'Three', url: 'http://gitea.test/owner/app/issues/3' },
            lane: 'hop',
            state: 'rolled-back',
            sentAt: 1,
            finishedAt: 2,
            versions: ['app-v0.2.0'],
            fixIssue: 9,
          },
        ],
      };
      const paused = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(paused.result).toBe('no-go');
      expect(paused.autonomy.effective).toBe('manual');
      expect(paused.checks.find((check) => check.check === 'last-deploy')?.reason).toBe(
        'The last deploy (app-v0.2.0) rolled back; close #9 or resume the planet once it is fixed.',
      );

      state.issues.set('owner/app', [fakeIssue({ number: 9, state: 'closed' })]);
      const fixed = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(fixed.result).toBe('go');
    }).pipe(Effect.provide(layer())),
  );

  it.effect('names only the release that rolled back, not one deployed before it (issue 144)', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, agentsMd(block));
      state.issues.set('owner/app', [fakeIssue({ number: 9 })]);
      state.missions = {
        seenAt: 0,
        missions: [
          {
            id: 'm-1',
            planet: 'app',
            repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' },
            issue: { number: 3, title: 'Three', url: 'http://gitea.test/owner/app/issues/3' },
            lane: 'hop',
            state: 'rolled-back',
            sentAt: 1,
            finishedAt: 2,
            versions: ['app-v0.2.0', 'web-v0.1.1'],
            releases: [
              { tag: 'app-v0.2.0', outcome: 'deployed' },
              { tag: 'web-v0.1.1', outcome: 'rolled-back' },
            ],
            fixIssue: 9,
          },
        ],
      };
      const paused = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(paused.checks.find((check) => check.check === 'last-deploy')?.reason).toBe(
        'The last deploy (web-v0.1.1) rolled back; close #9 or resume the planet once it is fixed.',
      );
    }).pipe(Effect.provide(layer())),
  );

  it.effect('pauses on any deploy failure, without a fix issue too, and sees it at once', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, agentsMd(block));
      const first = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(first.result).toBe('go');
      const down = {
        id: 'm-2',
        planet: 'app',
        repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' },
        issue: { number: 4, title: 'Four', url: 'http://gitea.test/owner/app/issues/4' },
        lane: 'hop',
        state: 'down',
        sentAt: 1,
        finishedAt: 2,
        versions: ['app-v0.3.0'],
      } as const;
      state.missions = { seenAt: 0, missions: [down] };
      // Within the 60 seconds of reuse: a new failure is seen at once (spec 037, requirement 9).
      const paused = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(paused.result).toBe('no-go');
      expect(paused.checks.find((check) => check.check === 'last-deploy')?.reason).toBe(
        'The last deploy (app-v0.3.0) is down; resume the planet once it is fixed.',
      );
      state.missions = { seenAt: 0, missions: [{ ...down, resumedAt: 3 }] };
      const resumed = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(resumed.result).toBe('go');
    }).pipe(Effect.provide(layer())),
  );

  it.effect('deploys only the apps the owner allows, and lets the owner allow them', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, agentsMd(block));
      state.registry = { appsSeeded: true, planets: [{ name: 'app', autonomy: 'missions' }] };
      const refused = yield* PlanetsInbound.use((inbound) => inbound.preflight('app', true));
      expect(refused.deploy.deploys).toBe(false);
      expect(refused.deploy.checks[3]?.reason).toBe('pocket-app is not allowed for app.');
      expect(refused.deploy.apps).toEqual([{ app: 'pocket-app', allowed: false }]);

      yield* PlanetsInbound.use((inbound) => inbound.allowApps('app', ['pocket-app']));
      expect(state.registry).toEqual({
        appsSeeded: true,
        planets: [{ name: 'app', autonomy: 'missions', apps: ['pocket-app'] }],
      });
      const allowed = yield* PlanetsInbound.use((inbound) => inbound.preflight('app'));
      expect(allowed.deploy.deploys).toBe(true);
      const gone = yield* PlanetsInbound.use((inbound) => inbound.allowApps('nope', [])).pipe(
        Effect.flip,
      );
      expect(gone._tag).toBe('PlanetNotFoundError');
    }).pipe(Effect.provide(layer())),
  );
});
