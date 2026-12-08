// The forges' names as the app shows them (spec 067): each planet's forge comes from its origin.

export type ForgeKind = 'gitea' | 'github' | 'gitlab';

/** The forge's name as the app shows it. */
export const FORGE_NAMES: Readonly<Record<ForgeKind, string>> = {
  gitea: 'Gitea',
  github: 'GitHub',
  gitlab: 'GitLab',
};

/** The forge's name, or "the forge" when it is not known, such as for a pull request kept before. */
export const forgeName = (forge: ForgeKind | undefined): string =>
  forge === undefined ? 'the forge' : FORGE_NAMES[forge];
