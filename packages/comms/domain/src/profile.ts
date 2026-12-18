// A planet's profile (spec 041, ADR 0022): the `json mission-control` block of its AGENTS.md. It
// says how the planet is checked (`verify`, `conventions`), how it deploys (`deploy`) and what it
// releases (spec 036).

/** One release of a planet: the tags it is cut as, and what ships and deploys it. */
export interface Release {
  /** The tag prefix, such as `pocket-galaxy-v`; a tag is the prefix and `major.minor.patch`. */
  readonly tag: string;
  /** The path patterns whose changes ship in it; none means every change does. */
  readonly paths: ReadonlyArray<string>;
  /** The release workflow its tag starts, such as `release.yml`; none waits for nothing. */
  readonly workflow?: string | undefined;
  /** The app pocket-cloud's deploy script deploys; none means the release is published only. */
  readonly app?: string | undefined;
}

/** The deploy recipes Pocket Comms knows: pocket-cloud's `deploy.sh` only. */
export const DEPLOY_RECIPES: ReadonlySet<string> = new Set(['pocket-cloud']);

/** What a planet declares in its profile. */
export interface PlanetProfile {
  /** The planet's local checks, the command an agent runs before it ships. */
  readonly verify: string | undefined;
  /** The command that checks a branch name, commit subject or pull request title. */
  readonly conventions: string | undefined;
  /** The deploy recipe, by name, such as `pocket-cloud`. */
  readonly deploy: string | undefined;
  readonly releases: ReadonlyArray<Release>;
  /** The path patterns of the planet's database migrations. */
  readonly migrations: ReadonlyArray<string>;
  /**
   * `none` when the planet has no CI (spec 072, ADR 0033): its verify command is then the gate
   * before a mission's merge. Absent when it has CI.
   */
  readonly ci?: 'none' | undefined;
}

export type PlanetProfileResult =
  | { readonly _tag: 'Profile'; readonly profile: PlanetProfile }
  | { readonly _tag: 'Invalid'; readonly reason: string };

const BLOCK = /^```json[ \t]+mission-control[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/mu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): ReadonlyArray<string> | undefined =>
  value === undefined
    ? []
    : Array.isArray(value) && value.every((each) => typeof each === 'string' && each.length > 0)
      ? (value as ReadonlyArray<string>)
      : undefined;

const optionalName = (value: unknown): string | undefined | false =>
  value === undefined ? undefined : typeof value === 'string' && value.length > 0 ? value : false;

const optionalCommand = (value: unknown): string | undefined | false =>
  value === undefined
    ? undefined
    : typeof value === 'string' && value.trim() !== ''
      ? value.trim()
      : false;

const notA = (field: string, what: string) =>
  `The \`${field}\` of the \`json mission-control\` block is not ${what}.`;

const TAG_PREFIX = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

const releasesOf = (value: unknown): ReadonlyArray<Release> | string => {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    return 'The `releases` of the `json mission-control` block are not a list.';
  const releases: Array<Release> = [];
  for (const entry of value as ReadonlyArray<unknown>) {
    if (!isRecord(entry) || typeof entry['tag'] !== 'string' || !TAG_PREFIX.test(entry['tag'])) {
      return 'A release of the `json mission-control` block has no valid `tag`.';
    }
    const paths = strings(entry['paths']);
    const workflow = optionalName(entry['workflow']);
    const app = optionalName(entry['app']);
    if (paths === undefined || workflow === false || app === false) {
      return `The release ${entry['tag']} of the \`json mission-control\` block is invalid.`;
    }
    releases.push({ tag: entry['tag'], paths, workflow, app });
  }
  if (new Set(releases.map((release) => release.tag)).size !== releases.length) {
    return 'Two releases of the `json mission-control` block share a tag.';
  }
  return releases;
};

/** The profile of a planet from its AGENTS.md, or why it has no usable one. */
export const profileOf = (agentsMd: string | undefined): PlanetProfileResult => {
  const invalid = (reason: string): PlanetProfileResult => ({ _tag: 'Invalid', reason });
  if (agentsMd === undefined) return invalid('The planet has no AGENTS.md.');
  const block = BLOCK.exec(agentsMd);
  if (block === null) return invalid('AGENTS.md has no `json mission-control` block.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(block[1] ?? '');
  } catch {
    return invalid('The `json mission-control` block of AGENTS.md is not valid JSON.');
  }
  if (!isRecord(parsed)) return invalid('The `json mission-control` block is not an object.');
  const verify = optionalCommand(parsed['verify']);
  const conventions = optionalCommand(parsed['conventions']);
  const deploy = optionalCommand(parsed['deploy']);
  if (verify === false) return invalid(notA('verify', 'a command'));
  if (conventions === false) return invalid(notA('conventions', 'a command'));
  if (deploy === false) return invalid(notA('deploy', 'a recipe name'));
  const migrations = strings(parsed['migrations']);
  if (migrations === undefined) {
    return invalid('The `migrations` of the `json mission-control` block are not path patterns.');
  }
  const releases = releasesOf(parsed['releases']);
  if (typeof releases === 'string') return invalid(releases);
  const ci = parsed['ci'];
  if (ci !== undefined && ci !== 'none') return invalid(notA('ci', '`none`'));
  return {
    _tag: 'Profile',
    profile: {
      verify,
      conventions,
      deploy,
      releases,
      migrations,
      ...(ci === 'none' ? { ci } : {}),
    },
  };
};
