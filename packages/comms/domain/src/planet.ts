import { FORGE_NAMES, type Forge } from './forge.js';
import { OTHER_GROUP, type Workspace } from './workspace.js';
import { DEPLOY_RECIPES, type PlanetProfileResult } from './profile.js';
import type { ReleaseSettingsResult } from './release.js';

// The rules of planets and preflight (spec 034, ADR 0018): which repositories are planets, their
// settings, and the checklist that says whether a planet is ready for missions. Preflight is
// computed only from facts; nothing here reads them.

/** How much Mission Control may do on a planet alone. */
export type AutonomyLevel = 'manual' | 'missions' | 'autopilot';

/** A planet's settings, kept in the registry. */
export interface PlanetSettings {
  readonly name: string;
  /** The level the owner chose: `manual`, `missions` (spec 035) or `autopilot` (spec 038). */
  readonly autonomy: AutonomyLevel;
  /** The apps its releases may deploy (spec 037); none until the owner allows one. */
  readonly apps?: ReadonlyArray<string> | undefined;
}

/** The planets the owner registered, by name. */
export interface PlanetRegistry {
  readonly planets: ReadonlyArray<PlanetSettings>;
  /** Whether the allowed apps of the planets were seeded once (spec 037). */
  readonly appsSeeded?: boolean | undefined;
}

const sorted = (planets: ReadonlyArray<PlanetSettings>): PlanetRegistry => ({
  planets: [...planets].sort((a, b) => a.name.localeCompare(b.name)),
});

/**
 * The registry the server starts with when it has none: every repository whose `origin` is on the
 * forge Pocket Comms reaches (spec 067), except the ones the instance leaves out (`COMMS_SEED_EXCLUDE`, spec 041), at
 * `manual`.
 */
export const seedPlanets = (
  repositories: ReadonlyArray<{ readonly name: string; readonly onForge: boolean }>,
  excluded: ReadonlySet<string>,
): PlanetRegistry =>
  sorted(
    repositories
      .filter((repository) => repository.onForge && !excluded.has(repository.name))
      .map((repository) => ({ name: repository.name, autonomy: 'manual' })),
  );

/** The registry with `name` added at `manual`; none when it is a planet already. */
export const registerPlanet = (
  registry: PlanetRegistry,
  name: string,
): PlanetRegistry | undefined =>
  registry.planets.some((planet) => planet.name === name)
    ? undefined
    : { ...registry, ...sorted([...registry.planets, { name, autonomy: 'manual' }]) };

/** The registry without `name` and its settings; none when it is not a planet. */
export const unregisterPlanet = (
  registry: PlanetRegistry,
  name: string,
): PlanetRegistry | undefined =>
  registry.planets.some((planet) => planet.name === name)
    ? { ...registry, planets: registry.planets.filter((planet) => planet.name !== name) }
    : undefined;

/** The levels the owner may choose: every level since spec 038. */
export const CHOOSABLE_LEVELS: ReadonlySet<AutonomyLevel> = new Set([
  'manual',
  'missions',
  'autopilot',
]);

/**
 * Whether the owner may choose `level` on a planet: on a forge Pocket Comms does not support only
 * manual, since missions and Autopilot need its issues, pull requests and CI (spec 041).
 */
export const levelAllowed = (level: AutonomyLevel, forgeSupported: boolean): boolean =>
  forgeSupported || level === 'manual';

/** The registry with the planet's chosen level set to `level`; none when it is not a planet. */
export const chooseAutonomy = (
  registry: PlanetRegistry,
  name: string,
  level: AutonomyLevel,
): PlanetRegistry | undefined =>
  CHOOSABLE_LEVELS.has(level) && registry.planets.some((planet) => planet.name === name)
    ? {
        ...registry,
        planets: registry.planets.map((planet) =>
          planet.name === name ? { ...planet, autonomy: level } : planet,
        ),
      }
    : undefined;

/**
 * The registry with the allowed apps seeded, once; none when they were seeded already. Every planet
 * without allowed apps gets none, until the owner allows one (spec 037; no seeded app since spec
 * 041).
 */
export const seedAllowedApps = (registry: PlanetRegistry): PlanetRegistry | undefined =>
  registry.appsSeeded === true
    ? undefined
    : {
        appsSeeded: true,
        planets: registry.planets.map((planet) => ({
          ...planet,
          apps: planet.apps ?? [],
        })),
      };

/** The registry with the planet's allowed apps set to `apps`; none when it is not a planet. */
export const allowApps = (
  registry: PlanetRegistry,
  name: string,
  apps: ReadonlyArray<string>,
): PlanetRegistry | undefined =>
  registry.planets.some((planet) => planet.name === name)
    ? {
        ...registry,
        planets: registry.planets.map((planet) =>
          planet.name === name ? { ...planet, apps: [...new Set(apps)].sort() } : planet,
        ),
      }
    : undefined;

/** The workspaces with every one on a repository that is not a planet moved to Other. */
export const planetWorkspaces = (
  workspaces: ReadonlyArray<Workspace>,
  planets: ReadonlySet<string>,
): ReadonlyArray<Workspace> =>
  workspaces.map((workspace) => {
    if (workspace.planet === undefined || planets.has(workspace.planet)) return workspace;
    const { planet: _repository, ...rest } = workspace;
    return { ...rest, group: OTHER_GROUP };
  });

/** One run of a planet's CI for a push, as its forge lists it. */
export interface CiRun {
  /** `completed` once it ended; anything else means it is still going. */
  readonly status: string;
  /** How a completed run ended, such as `success`, `failure` or `cancelled`. */
  readonly conclusion?: string;
}

/** The forge a planet's origin is on, and the user its CLI is logged in as (spec 067). */
export interface PlanetForge {
  readonly forge: Forge;
  readonly user: string;
}

/** What preflight is computed from, read from the planet's default branch on its forge. */
export type PreflightFacts =
  /**
   * The origin has no forge Pocket Comms can reach (spec 067): `message` says why and names the
   * command that fixes it; none when the origin is not a repository URL.
   */
  | { readonly _tag: 'NoForge'; readonly message: string | undefined }
  | { readonly _tag: 'Unreadable'; readonly forge: PlanetForge; readonly reason: string }
  | {
      readonly _tag: 'Read';
      readonly forge: PlanetForge;
      readonly defaultBranch: string;
      readonly agentsMd: boolean;
      readonly workflows: boolean;
      /** The push runs on the default branch, newest first; none when the forge lists none. */
      readonly runs: ReadonlyArray<CiRun> | undefined;
      /** The planet's profile from its AGENTS.md, or why it has none (spec 041). */
      readonly profile: PlanetProfileResult;
      /** What the mission bot may do on the repository (spec 035). */
      readonly bot: BotFacts;
      /** What the deploy checks read (spec 036). */
      readonly deploy: DeployFacts;
      /** The planet's latest deploy (spec 036). */
      readonly lastDeploy: LastDeployFacts;
    };

/** What the deploy checks read: the Mission Control block and pocket-cloud's deploy script. */
export interface DeployFacts {
  /** The releases of the AGENTS.md block, or why there are none. */
  readonly settings: ReleaseSettingsResult;
  /** The deploy recipe the planet's profile names (spec 041). */
  readonly recipe: string | undefined;
  /** Whether the server knows pocket-cloud's deploy script (`COMMS_DEPLOY_SCRIPT`). */
  readonly script: boolean;
  /** What the deploy script says of each app the releases name. */
  readonly apps: ReadonlyArray<{
    readonly app: string;
    readonly ready: boolean;
    readonly reason: string;
  }>;
  /** The planet's name and the apps the owner allows it to deploy (spec 037). */
  readonly planet: string;
  readonly allowed: ReadonlyArray<string>;
}

/** The planet's latest deploy, as the mission log and its fix issue say. */
export type LastDeployFacts =
  | { readonly _tag: 'Fine' }
  | {
      readonly _tag: 'RolledBack';
      readonly what: string;
      readonly fixIssue: number | undefined;
      /** How it failed, such as "rolled back" or "is down" (spec 037); "rolled back" when none. */
      readonly how?: string | undefined;
    };

/** Whether the mission bot may push to a repository and write its issues, as its forge says. */
export type BotFacts =
  /** No bot token for the repository's forge host; a stored fact before spec 067 has none. */
  | { readonly _tag: 'NoToken'; readonly host?: string | undefined }
  | { readonly _tag: 'Unreadable'; readonly reason: string }
  | {
      readonly _tag: 'Read';
      readonly canPush: boolean;
      /** Whether the token has `write:issue`, for a mission's labels and comments. */
      readonly canWriteIssues: boolean;
    };

export const PREFLIGHT_CHECKS = [
  'forge',
  'agents-md',
  'ci-workflow',
  'ci-green',
  'verify-command',
  'mission-bot',
  'last-deploy',
] as const;

/** The checks that decide whether a planet deploys; they never change go or no-go (spec 036). */
export const DEPLOY_CHECKS = [
  'deploy-recipe',
  'release-settings',
  'deploy-script',
  'deploy-apps',
] as const;

export type DeployCheckName = (typeof DEPLOY_CHECKS)[number];

export type PreflightCheckName = (typeof PREFLIGHT_CHECKS)[number];

export interface PreflightCheck {
  readonly check: PreflightCheckName | DeployCheckName;
  readonly passed: boolean;
  /** One sentence that says why. */
  readonly reason: string;
}

export type PreflightResult = 'go' | 'no-go';

export interface Preflight {
  readonly result: PreflightResult;
  readonly checks: ReadonlyArray<PreflightCheck>;
  /**
   * The gate before a mission's merge on a planet whose profile says it has no CI (spec 072, ADR
   * 0033): its verify command. None for a planet with CI.
   */
  readonly withoutCi?: { readonly verify: string } | undefined;
  /** Whether the planet deploys its missions, and why (spec 036). */
  readonly deploy: {
    readonly deploys: boolean;
    readonly checks: ReadonlyArray<PreflightCheck>;
    /** The apps its releases name, each allowed or not (spec 037). */
    readonly apps: ReadonlyArray<{ readonly app: string; readonly allowed: boolean }>;
  };
}

const lastDeploy = (facts: LastDeployFacts): Omit<PreflightCheck, 'check'> => {
  if (facts._tag === 'Fine') return { passed: true, reason: 'The last deploy did not roll back.' };
  const how = facts.how ?? 'rolled back';
  return {
    passed: false,
    reason:
      facts.fixIssue === undefined
        ? `The last deploy (${facts.what}) ${how}; resume the planet once it is fixed.`
        : `The last deploy (${facts.what}) ${how}; close #${facts.fixIssue} or resume the planet once it is fixed.`,
  };
};

/** Whether the planet names a deploy recipe Pocket Comms knows, when a release names an app. */
const deployRecipe = (
  recipe: string | undefined,
  apps: ReadonlyArray<string>,
): Omit<PreflightCheck, 'check'> =>
  recipe === undefined
    ? apps.length === 0
      ? { passed: true, reason: 'No release names an app; no deploy recipe is needed.' }
      : { passed: false, reason: 'AGENTS.md names no deploy recipe.' }
    : DEPLOY_RECIPES.has(recipe)
      ? { passed: true, reason: `The profile names the deploy recipe ${recipe}.` }
      : { passed: false, reason: `${recipe} is not a deploy recipe Pocket Comms knows.` };

/** The deploy checks of a planet (spec 036, requirement 3; the recipe since spec 041). */
export const deployChecksOf = (facts: DeployFacts): Preflight['deploy'] => {
  const settings = facts.settings;
  const apps =
    settings._tag === 'Settings'
      ? settings.settings.releases.flatMap((release) =>
          release.app === undefined ? [] : [release.app],
        )
      : [];
  const notReady = facts.apps.filter((each) => apps.includes(each.app) && !each.ready);
  const notAllowed = [...new Set(apps)].filter((app) => !facts.allowed.includes(app));
  const checks: ReadonlyArray<PreflightCheck> = [
    { check: 'deploy-recipe', ...deployRecipe(facts.recipe, apps) },
    {
      check: 'release-settings',
      ...(settings._tag === 'Settings'
        ? {
            passed: true,
            reason: `AGENTS.md names ${settings.settings.releases.length === 1 ? 'one release' : `${settings.settings.releases.length} releases`}.`,
          }
        : { passed: false, reason: settings.reason }),
    },
    {
      check: 'deploy-script',
      ...(facts.script
        ? { passed: true, reason: "The server knows pocket-cloud's deploy script." }
        : {
            passed: false,
            reason: 'The server has no deploy script (COMMS_DEPLOY_SCRIPT).',
          }),
    },
    {
      check: 'deploy-apps',
      ...(settings._tag !== 'Settings'
        ? { passed: false, reason: 'Not checked: AGENTS.md names no release.' }
        : apps.length === 0
          ? { passed: true, reason: 'Its releases are published only; nothing to deploy.' }
          : notAllowed.length > 0
            ? {
                passed: false,
                reason: notAllowed
                  .map((app) => `${app} is not allowed for ${facts.planet}.`)
                  .join(' '),
              }
            : !facts.script
              ? { passed: false, reason: 'Not checked: the server has no deploy script.' }
              : notReady.length > 0
                ? { passed: false, reason: notReady.map((each) => each.reason).join(' ') }
                : apps.some((app) => !facts.apps.some((each) => each.app === app))
                  ? { passed: false, reason: 'The deploy script was not asked about every app.' }
                  : {
                      passed: true,
                      reason: `The deploy script can deploy, check and roll back ${apps.join(', ')}.`,
                    }),
    },
  ];
  return {
    deploys: checks.every((each) => each.passed),
    checks,
    apps: [...new Set(apps)].map((app) => ({ app, allowed: facts.allowed.includes(app) })),
  };
};

const onForge = ({ forge, user }: PlanetForge) =>
  `The repository is on ${FORGE_NAMES[forge]}, as ${user}.`;

const URL_ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/]+)/iu;
const SCP_ORIGIN = /^(?:[^@/:]+@)?([^:/]+):(?!\/\/)/u;

/**
 * The host of a git origin, such as `github.com` of `git@github.com:owner/repo.git` or
 * `https://github.com/owner/repo`; none for a local path (spec 041).
 */
export const originHost = (url: string): string | undefined =>
  (URL_ORIGIN.exec(url) ?? SCP_ORIGIN.exec(url))?.[1] ?? undefined;

const IGNORED_CONCLUSIONS: ReadonlySet<string> = new Set(['cancelled', 'skipped']);

const ciGreen = (
  branch: string,
  runs: ReadonlyArray<CiRun> | undefined,
): Omit<PreflightCheck, 'check'> => {
  if (runs === undefined) {
    return { passed: false, reason: "The forge does not list this planet's CI runs." };
  }
  const finished = runs.findIndex(
    (run) => run.status === 'completed' && !IGNORED_CONCLUSIONS.has(run.conclusion ?? ''),
  );
  const run = runs[finished];
  if (run === undefined) {
    return { passed: false, reason: `No CI run on ${branch} has finished yet.` };
  }
  const going = runs.slice(0, finished).some((newer) => newer.status !== 'completed');
  const still = going ? '; a newer run is still going' : '';
  return run.conclusion === 'success'
    ? { passed: true, reason: `The newest finished run on ${branch} succeeded${still}.` }
    : {
        passed: false,
        reason: `The newest finished run on ${branch} ended as ${run.conclusion ?? 'unknown'}${still}.`,
      };
};

const missionBot = (bot: BotFacts): Omit<PreflightCheck, 'check'> => {
  switch (bot._tag) {
    case 'NoToken':
      return {
        passed: false,
        reason:
          bot.host === undefined || bot.host === ''
            ? 'Missions have no bot token: set the mission bot token of the forge host in Settings.'
            : `Missions have no bot token for ${bot.host}: set its mission bot token in Settings, under The forge.`,
      };
    case 'Unreadable':
      return { passed: false, reason: bot.reason };
    case 'Read':
      if (!bot.canPush) {
        return { passed: false, reason: 'The mission bot may not push to the repository.' };
      }
      return bot.canWriteIssues
        ? {
            passed: true,
            reason: 'The mission bot may push to the repository and write its issues.',
          }
        : {
            passed: false,
            reason: "The mission bot's token lacks issue write access (write:issue).",
          };
  }
};

const verifyCommand = (profile: PlanetProfileResult): Omit<PreflightCheck, 'check'> => {
  if (profile._tag === 'Invalid') return { passed: false, reason: profile.reason };
  return profile.profile.verify === undefined
    ? {
        passed: false,
        reason: 'The `json mission-control` block of AGENTS.md names no `verify` command.',
      }
    : {
        passed: true,
        reason: `The profile names the verify command \`${profile.profile.verify}\`.`,
      };
};

const NO_CI = 'The profile says the planet has no CI.';

/** Preflight of a planet: every check with its reason, go only when every check passes. */
export const preflightOf = (facts: PreflightFacts): Preflight => {
  if (facts._tag !== 'Read') {
    // An unreadable forge is still the planet's forge: the forge passes, the rest is not checked.
    const forge: Omit<PreflightCheck, 'check'> =
      facts._tag === 'NoForge'
        ? { passed: false, reason: facts.message ?? 'Its origin is not a repository URL.' }
        : { passed: true, reason: onForge(facts.forge) };
    const rest =
      facts._tag === 'NoForge'
        ? 'Not checked: the planet has no forge Pocket Comms can reach.'
        : `Not checked: ${facts.reason}`;
    return {
      result: 'no-go',
      checks: PREFLIGHT_CHECKS.map((check) =>
        check === 'forge' ? { check, ...forge } : { check, passed: false, reason: rest },
      ),
      deploy: {
        deploys: false,
        checks: DEPLOY_CHECKS.map((check) => ({ check, passed: false, reason: rest })),
        apps: [],
      },
    };
  }
  const branch = facts.defaultBranch;
  const profile = facts.profile._tag === 'Profile' ? facts.profile.profile : undefined;
  const noCi = profile?.ci === 'none';
  const ciChecks: ReadonlyArray<PreflightCheck> = noCi
    ? [
        profile.releases.length > 0
          ? {
              check: 'ci-workflow',
              passed: false,
              reason: 'A planet without CI cannot name releases.',
            }
          : { check: 'ci-workflow', passed: true, reason: NO_CI },
        { check: 'ci-green', passed: true, reason: NO_CI },
      ]
    : [
        {
          check: 'ci-workflow',
          ...(facts.workflows
            ? { passed: true, reason: `${branch} has a CI workflow.` }
            : {
                passed: false,
                reason: `${branch} has no workflow in .gitea/workflows or .github/workflows.`,
              }),
        },
        { check: 'ci-green', ...ciGreen(branch, facts.runs) },
      ];
  const checks: ReadonlyArray<PreflightCheck> = [
    { check: 'forge', passed: true, reason: onForge(facts.forge) },
    {
      check: 'agents-md',
      ...(facts.agentsMd
        ? { passed: true, reason: `${branch} has an AGENTS.md.` }
        : { passed: false, reason: `${branch} has no AGENTS.md at its top level.` }),
    },
    ...ciChecks,
    { check: 'verify-command', ...verifyCommand(facts.profile) },
    { check: 'mission-bot', ...missionBot(facts.bot) },
    { check: 'last-deploy', ...lastDeploy(facts.lastDeploy) },
  ];
  return {
    result: checks.every((each) => each.passed) ? 'go' : 'no-go',
    checks,
    deploy: deployChecksOf(facts.deploy),
    ...(noCi && profile.verify !== undefined ? { withoutCi: { verify: profile.verify } } : {}),
  };
};

/**
 * The level in effect: the chosen one, lowered to `manual` on no-go, and autopilot to `missions`
 * when the planet does not deploy (spec 038, requirement 2); never raised.
 */
export const effectiveAutonomy = (
  chosen: AutonomyLevel,
  result: PreflightResult,
  deploys: boolean,
): AutonomyLevel =>
  result !== 'go' ? 'manual' : chosen === 'autopilot' && !deploys ? 'missions' : chosen;
