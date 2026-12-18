import { describe, expect, it } from 'vitest';
import {
  allowApps,
  chooseAutonomy,
  seedAllowedApps,
  effectiveAutonomy,
  levelAllowed,
  planetWorkspaces,
  originHost,
  preflightOf,
  registerPlanet,
  seedPlanets,
  unregisterPlanet,
  type CiRun,
  type DeployFacts,
  type PreflightFacts,
  deployChecksOf,
} from './planet.js';
import { OTHER_GROUP, type Workspace } from './workspace.js';

const read = (
  overrides: Partial<Extract<PreflightFacts, { _tag: 'Read' }>> = {},
): PreflightFacts => ({
  _tag: 'Read',
  forge: { forge: 'gitea', user: 'smotastic' },
  defaultBranch: 'master',
  agentsMd: true,
  workflows: true,
  runs: [{ status: 'completed', conclusion: 'success' }],
  profile: {
    _tag: 'Profile',
    profile: {
      verify: 'pnpm verify:local',
      conventions: undefined,
      deploy: 'pocket-cloud',
      releases: [],
      migrations: [],
    },
  },
  bot: { _tag: 'Read', canPush: true, canWriteIssues: true },
  deploy: {
    settings: {
      _tag: 'Settings',
      settings: { releases: [{ tag: 'app-v', paths: [], app: 'pocket-app' }], migrations: [] },
    },
    recipe: 'pocket-cloud',
    script: true,
    apps: [{ app: 'pocket-app', ready: true, reason: 'pocket-app is ready.' }],
    planet: 'pocket-app',
    allowed: ['pocket-app'],
  },
  lastDeploy: { _tag: 'Fine' },
  ...overrides,
});

const check = (facts: PreflightFacts, name: string) =>
  preflightOf(facts).checks.find((candidate) => candidate.check === name);

describe('the seed', () => {
  const repositories = [
    { name: 'pocket-home', onForge: true },
    { name: 'pocket-cloud', onForge: true },
    { name: 'pocket-mission', onForge: true },
    { name: 'setup', onForge: false },
  ];

  it('registers the repositories on a forge at manual, but never the ones left out', () => {
    expect(seedPlanets(repositories, new Set(['pocket-cloud', 'pocket-mission']))).toEqual({
      planets: [{ name: 'pocket-home', autonomy: 'manual' }],
    });
  });

  it('leaves no repository out unless the instance says so (spec 041)', () => {
    expect(seedPlanets(repositories, new Set()).planets.map((planet) => planet.name)).toEqual([
      'pocket-cloud',
      'pocket-home',
      'pocket-mission',
    ]);
  });
});

describe('registering', () => {
  const registry = { planets: [{ name: 'app', autonomy: 'manual' as const }] };

  it('adds a planet at manual, in name order', () => {
    expect(registerPlanet(registry, 'api')).toEqual({
      planets: [
        { name: 'api', autonomy: 'manual' },
        { name: 'app', autonomy: 'manual' },
      ],
    });
  });

  it('refuses a planet that is registered already', () => {
    expect(registerPlanet(registry, 'app')).toBeUndefined();
  });

  it('removes a planet with its settings, and refuses one that is not registered', () => {
    expect(unregisterPlanet(registry, 'app')).toEqual({ planets: [] });
    expect(unregisterPlanet(registry, 'api')).toBeUndefined();
  });
});

describe('the workspaces of planets', () => {
  const workspace = (id: string, planet?: string): Workspace => ({
    id,
    label: id,
    group: planet === undefined ? OTHER_GROUP : { key: `/${planet}/.git`, name: planet },
    ...(planet === undefined ? {} : { planet, root: `/${planet}` }),
  });

  it('keeps a planet, and puts a repository that is not one under Other', () => {
    expect(
      planetWorkspaces(
        [workspace('w1', 'app'), workspace('w2', 'setup'), workspace('w3')],
        new Set(['app']),
      ),
    ).toEqual([
      workspace('w1', 'app'),
      { id: 'w2', label: 'w2', group: OTHER_GROUP, root: '/setup' },
      workspace('w3'),
    ]);
  });
});

describe('preflight', () => {
  it('is go when every check passes, in the fixed order', () => {
    const preflight = preflightOf(read());
    expect(preflight.result).toBe('go');
    expect(preflight.checks.map(({ check, passed }) => [check, passed])).toEqual([
      ['forge', true],
      ['agents-md', true],
      ['ci-workflow', true],
      ['ci-green', true],
      ['verify-command', true],
      ['mission-bot', true],
      ['last-deploy', true],
    ]);
  });

  it('fails every check when the planet has no forge, with the fix (spec 067)', () => {
    const message =
      'github.com is GitHub, but gh is not installed on this machine. Install it: brew install gh';
    const preflight = preflightOf({ _tag: 'NoForge', message });
    expect(preflight.result).toBe('no-go');
    expect(preflight.checks.every((each) => !each.passed)).toBe(true);
    expect(preflight.checks[0]).toEqual({ check: 'forge', passed: false, reason: message });
    const rest = 'Not checked: the planet has no forge Pocket Comms can reach.';
    expect(preflight.checks[1]?.reason).toBe(rest);
    expect(preflight.deploy.checks[0]?.reason).toBe(rest);
    expect(preflightOf({ _tag: 'NoForge', message: undefined }).checks[0]?.reason).toBe(
      'Its origin is not a repository URL.',
    );
  });

  it('fails every check but the forge, with the reason, when the forge cannot be read', () => {
    const preflight = preflightOf({
      _tag: 'Unreadable',
      forge: { forge: 'gitea', user: 'smotastic' },
      reason: 'Gitea cannot be reached.',
    });
    expect(preflight.result).toBe('no-go');
    expect(preflight.checks[0]).toEqual({
      check: 'forge',
      passed: true,
      reason: 'The repository is on Gitea, as smotastic.',
    });
    expect(preflight.checks[1]?.reason).toBe('Not checked: Gitea cannot be reached.');
    expect(preflight.checks.slice(1).every((each) => !each.passed)).toBe(true);
    expect(preflight.deploy.checks[0]?.reason).toBe('Not checked: Gitea cannot be reached.');
  });

  it('fails without an AGENTS.md or a CI workflow', () => {
    expect(check(read({ agentsMd: false }), 'agents-md')).toEqual({
      check: 'agents-md',
      passed: false,
      reason: 'master has no AGENTS.md at its top level.',
    });
    expect(check(read({ workflows: false }), 'ci-workflow')?.passed).toBe(false);
    expect(preflightOf(read({ workflows: false })).result).toBe('no-go');
  });

  describe('CI green', () => {
    const runs = (...list: ReadonlyArray<CiRun>) => read({ runs: list });

    it('judges the newest finished run, a newer one still going shown but not counted', () => {
      const failed = check(
        runs({ status: 'running' }, { status: 'completed', conclusion: 'failure' }),
        'ci-green',
      );
      expect(failed).toEqual({
        check: 'ci-green',
        passed: false,
        reason: 'The newest finished run on master ended as failure; a newer run is still going.',
      });
      expect(
        check(
          runs({ status: 'waiting' }, { status: 'completed', conclusion: 'success' }),
          'ci-green',
        ),
      ).toEqual({
        check: 'ci-green',
        passed: true,
        reason: 'The newest finished run on master succeeded; a newer run is still going.',
      });
    });

    it('skips cancelled and skipped runs', () => {
      expect(
        check(
          runs(
            { status: 'completed', conclusion: 'cancelled' },
            { status: 'completed', conclusion: 'skipped' },
            { status: 'completed', conclusion: 'success' },
          ),
          'ci-green',
        )?.passed,
      ).toBe(true);
    });

    it('fails when no run has finished, or the runs cannot be read', () => {
      expect(check(runs({ status: 'running' }), 'ci-green')?.reason).toBe(
        'No CI run on master has finished yet.',
      );
      expect(check(read({ runs: undefined }), 'ci-green')).toEqual({
        check: 'ci-green',
        passed: false,
        reason: "The forge does not list this planet's CI runs.",
      });
    });
  });

  describe('verify command (spec 041)', () => {
    const profile = (verify: string | undefined) =>
      read({
        profile: {
          _tag: 'Profile',
          profile: {
            verify,
            conventions: undefined,
            deploy: undefined,
            releases: [],
            migrations: [],
          },
        },
      });

    it('passes when the profile names a verify command', () => {
      expect(check(profile('make check'), 'verify-command')).toEqual({
        check: 'verify-command',
        passed: true,
        reason: 'The profile names the verify command `make check`.',
      });
    });

    it('fails when the profile names none, or there is no usable profile', () => {
      expect(check(profile(undefined), 'verify-command')).toEqual({
        check: 'verify-command',
        passed: false,
        reason: 'The `json mission-control` block of AGENTS.md names no `verify` command.',
      });
      expect(preflightOf(profile(undefined)).result).toBe('no-go');
      expect(
        check(read({ profile: { _tag: 'Invalid', reason: 'No block.' } }), 'verify-command'),
      ).toEqual({ check: 'verify-command', passed: false, reason: 'No block.' });
    });
  });
});

describe('preflight of a planet without CI (spec 072)', () => {
  const withoutCi = (releases: ReadonlyArray<{ readonly tag: string }> = []) =>
    read({
      workflows: false,
      runs: [],
      profile: {
        _tag: 'Profile',
        profile: {
          verify: 'make check',
          conventions: undefined,
          deploy: undefined,
          releases: releases.map((release) => ({ ...release, paths: [] })),
          migrations: [],
          ci: 'none',
        },
      },
    });

  it('passes the CI checks when the profile says so, and keeps the verify command as the gate', () => {
    const preflight = preflightOf(withoutCi());
    const reason = 'The profile says the planet has no CI.';
    expect(check(withoutCi(), 'ci-workflow')).toEqual({
      check: 'ci-workflow',
      passed: true,
      reason,
    });
    expect(check(withoutCi(), 'ci-green')).toEqual({ check: 'ci-green', passed: true, reason });
    expect(preflight.result).toBe('go');
    expect(preflight.withoutCi).toEqual({ verify: 'make check' });
  });

  it('is no-go when a planet without CI names releases', () => {
    expect(check(withoutCi([{ tag: 'app-v' }]), 'ci-workflow')).toEqual({
      check: 'ci-workflow',
      passed: false,
      reason: 'A planet without CI cannot name releases.',
    });
    expect(preflightOf(withoutCi([{ tag: 'app-v' }])).result).toBe('no-go');
  });

  it('names no gate for a planet with CI', () => {
    expect(preflightOf(read()).withoutCi).toBeUndefined();
  });
});

describe('the effective autonomy level', () => {
  it('is the chosen level on go, and manual on no-go', () => {
    expect(effectiveAutonomy('missions', 'go', true)).toBe('missions');
    expect(effectiveAutonomy('missions', 'go', false)).toBe('missions');
    expect(effectiveAutonomy('missions', 'no-go', true)).toBe('manual');
    expect(effectiveAutonomy('manual', 'go', true)).toBe('manual');
  });

  it('keeps autopilot only when the planet deploys, else missions (spec 038)', () => {
    expect(effectiveAutonomy('autopilot', 'go', true)).toBe('autopilot');
    expect(effectiveAutonomy('autopilot', 'go', false)).toBe('missions');
    expect(effectiveAutonomy('autopilot', 'no-go', true)).toBe('manual');
  });
});

describe('the mission bot check', () => {
  it('names the forge host that needs a bot token', () => {
    expect(check(read({ bot: { _tag: 'NoToken', host: 'github.com' } }), 'mission-bot')).toEqual({
      check: 'mission-bot',
      passed: false,
      reason:
        'Missions have no bot token for github.com: set its mission bot token in Settings, under The forge.',
    });
  });

  it('fails without a token, without push, and with the reason when Gitea cannot say', () => {
    expect(check(read({ bot: { _tag: 'NoToken' } }), 'mission-bot')).toEqual({
      check: 'mission-bot',
      passed: false,
      reason:
        'Missions have no bot token: set the mission bot token of the forge host in Settings.',
    });
    expect(
      check(read({ bot: { _tag: 'Read', canPush: false, canWriteIssues: true } }), 'mission-bot')
        ?.passed,
    ).toBe(false);
    expect(
      preflightOf(read({ bot: { _tag: 'Read', canPush: false, canWriteIssues: true } })).result,
    ).toBe('no-go');
    expect(
      check(read({ bot: { _tag: 'Unreadable', reason: 'Gitea refused the bot.' } }), 'mission-bot')
        ?.reason,
    ).toBe('Gitea refused the bot.');
  });

  it('passes only when the token may push and write issues, and names a missing write:issue', () => {
    expect(check(read({}), 'mission-bot')).toEqual({
      check: 'mission-bot',
      passed: true,
      reason: 'The mission bot may push to the repository and write its issues.',
    });
    const noIssues = read({ bot: { _tag: 'Read', canPush: true, canWriteIssues: false } });
    expect(check(noIssues, 'mission-bot')).toEqual({
      check: 'mission-bot',
      passed: false,
      reason: "The mission bot's token lacks issue write access (write:issue).",
    });
    expect(preflightOf(noIssues).result).toBe('no-go');
  });
});

describe('choosing a level', () => {
  const registry = { planets: [{ name: 'app', autonomy: 'manual' as const }] };

  it('lets the owner choose missions or manual on a planet', () => {
    expect(chooseAutonomy(registry, 'app', 'missions')).toEqual({
      planets: [{ name: 'app', autonomy: 'missions' }],
    });
  });

  it('lets the owner choose autopilot (spec 038)', () => {
    expect(chooseAutonomy(registry, 'app', 'autopilot')).toEqual({
      planets: [{ name: 'app', autonomy: 'autopilot' }],
    });
  });

  it('refuses a repository that is not a planet', () => {
    expect(chooseAutonomy(registry, 'api', 'missions')).toBeUndefined();
  });

  it('allows only manual on a forge Pocket Comms does not support (spec 041)', () => {
    expect(levelAllowed('manual', false)).toBe(true);
    expect(levelAllowed('missions', false)).toBe(false);
    expect(levelAllowed('autopilot', false)).toBe(false);
    expect(levelAllowed('missions', true)).toBe(true);
    expect(levelAllowed('autopilot', true)).toBe(true);
  });
});

describe('the deploy checks and the last deploy (spec 036)', () => {
  const deploy = (facts: Partial<DeployFacts> = {}): DeployFacts => ({
    settings: {
      _tag: 'Settings',
      settings: { releases: [{ tag: 'app-v', paths: [], app: 'pocket-app' }], migrations: [] },
    },
    recipe: 'pocket-cloud',
    script: true,
    apps: [{ app: 'pocket-app', ready: true, reason: 'ready' }],
    planet: 'pocket-app',
    allowed: ['pocket-app'],
    ...facts,
  });

  it('deploys when the block, the script and every app pass, without changing go', () => {
    const preflight = preflightOf(read());
    expect(preflight.result).toBe('go');
    expect(preflight.deploy.deploys).toBe(true);
    expect(preflight.deploy.checks.map((each) => each.check)).toEqual([
      'deploy-recipe',
      'release-settings',
      'deploy-script',
      'deploy-apps',
    ]);
  });

  it('does not deploy, but stays go, without a block, a script or a ready app', () => {
    const none = preflightOf(
      read({ deploy: deploy({ settings: { _tag: 'Invalid', reason: 'No block.' } }) }),
    );
    expect(none.result).toBe('go');
    expect(none.deploy.deploys).toBe(false);
    expect(none.deploy.checks[1]).toEqual({
      check: 'release-settings',
      passed: false,
      reason: 'No block.',
    });
    expect(preflightOf(read({ deploy: deploy({ script: false }) })).deploy.deploys).toBe(false);
    const unready = preflightOf(
      read({
        deploy: deploy({ apps: [{ app: 'pocket-app', ready: false, reason: 'No health URL.' }] }),
      }),
    );
    expect(unready.deploy.checks[3]).toEqual({
      check: 'deploy-apps',
      passed: false,
      reason: 'No health URL.',
    });
  });

  it('deploys an app only with a deploy recipe Pocket Comms knows (spec 041)', () => {
    const none = deployChecksOf(deploy({ recipe: undefined }));
    expect(none.deploys).toBe(false);
    expect(none.checks[0]).toEqual({
      check: 'deploy-recipe',
      passed: false,
      reason: 'AGENTS.md names no deploy recipe.',
    });
    expect(deployChecksOf(deploy({ recipe: 'kamal' })).checks[0]).toEqual({
      check: 'deploy-recipe',
      passed: false,
      reason: 'kamal is not a deploy recipe Pocket Comms knows.',
    });
    expect(deployChecksOf(deploy()).checks[0]).toEqual({
      check: 'deploy-recipe',
      passed: true,
      reason: 'The profile names the deploy recipe pocket-cloud.',
    });
  });

  it('deploys a published-only release without the script being asked', () => {
    const published = deploy({
      settings: {
        _tag: 'Settings',
        settings: { releases: [{ tag: 'design-v', paths: [] }], migrations: [] },
      },
      apps: [],
      script: false,
    });
    expect(deployChecksOf(published).checks.map((each) => each.passed)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(deployChecksOf({ ...published, recipe: undefined }).checks[0]).toEqual({
      check: 'deploy-recipe',
      passed: true,
      reason: 'No release names an app; no deploy recipe is needed.',
    });
  });

  it('is no-go while the last deploy rolled back', () => {
    const preflight = preflightOf(
      read({ lastDeploy: { _tag: 'RolledBack', what: 'app-v0.2.0', fixIssue: 7 } }),
    );
    expect(preflight.result).toBe('no-go');
    expect(
      check(
        read({ lastDeploy: { _tag: 'RolledBack', what: 'app-v0.2.0', fixIssue: 7 } }),
        'last-deploy',
      ),
    ).toEqual({
      check: 'last-deploy',
      passed: false,
      reason:
        'The last deploy (app-v0.2.0) rolled back; close #7 or resume the planet once it is fixed.',
    });
    expect(
      check(
        read({
          lastDeploy: {
            _tag: 'RolledBack',
            what: 'app-v0.2.0',
            fixIssue: undefined,
            how: 'is down',
          },
        }),
        'last-deploy',
      )?.reason,
    ).toBe('The last deploy (app-v0.2.0) is down; resume the planet once it is fixed.');
  });

  it('does not deploy an app the planet does not allow (spec 037)', () => {
    const facts = deploy({ planet: 'pocket-learning', allowed: [] });
    const checked = deployChecksOf(facts);
    expect(checked.deploys).toBe(false);
    expect(checked.checks[3]).toEqual({
      check: 'deploy-apps',
      passed: false,
      reason: 'pocket-app is not allowed for pocket-learning.',
    });
    expect(checked.apps).toEqual([{ app: 'pocket-app', allowed: false }]);
    expect(deployChecksOf(deploy()).apps).toEqual([{ app: 'pocket-app', allowed: true }]);
  });
});

describe('allowed apps (spec 037)', () => {
  it('seeds no app once and keeps what the owner set (spec 041)', () => {
    const registry = {
      planets: [
        { name: 'pocket-home', autonomy: 'manual' },
        { name: 'pocket-factory', autonomy: 'manual' },
        { name: 'pocket-lens', autonomy: 'missions', apps: [] },
      ],
    } as const;
    const seeded = seedAllowedApps(registry);
    expect(seeded).toEqual({
      appsSeeded: true,
      planets: [
        { name: 'pocket-home', autonomy: 'manual', apps: [] },
        { name: 'pocket-factory', autonomy: 'manual', apps: [] },
        { name: 'pocket-lens', autonomy: 'missions', apps: [] },
      ],
    });
    expect(seeded === undefined ? 'none' : seedAllowedApps(seeded)).toBeUndefined();
  });

  it('sets the allowed apps of a planet, and keeps the seed marker', () => {
    const registry = { appsSeeded: true, planets: [{ name: 'a', autonomy: 'manual' }] } as const;
    expect(allowApps(registry, 'a', ['y', 'x', 'y'])).toEqual({
      appsSeeded: true,
      planets: [{ name: 'a', autonomy: 'manual', apps: ['x', 'y'] }],
    });
    expect(allowApps(registry, 'b', ['x'])).toBeUndefined();
    expect(chooseAutonomy(registry, 'a', 'missions')?.appsSeeded).toBe(true);
    expect(registerPlanet(registry, 'b')?.appsSeeded).toBe(true);
  });
});

describe('originHost (spec 041)', () => {
  it.each([
    ['https://github.com/owner/repo.git', 'github.com'],
    ['http://localhost:3000/owner/repo.git', 'localhost'],
    ['ssh://git@gitea.example:2222/owner/repo.git', 'gitea.example'],
    ['git@github.com:owner/repo.git', 'github.com'],
    ['gitea:smotastic/pocket-comms.git', 'gitea'],
    ['/srv/git/repo.git', undefined],
    ['', undefined],
  ])('reads the host of %s', (url, host) => {
    expect(originHost(url)).toBe(host);
  });
});
