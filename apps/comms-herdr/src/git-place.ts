// Where a Herdr space is and which git repository holds it. The sessions list and the agents list
// use the same rules, so both agree on a space's repository.

const base = (path: string): string => path.replace(/\/+$/u, '').split('/').pop() ?? '';

/**
 * A repo's name from its git folder: the folder that holds .git, a bare repo's own name, or the
 * folder that holds a hidden bare repo (`<project>/.bare`).
 */
export const repoName = (common: string): string => {
  if (common.endsWith('/.git')) return base(common.slice(0, -5));
  const own = base(common);
  return own === '.bare' ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/u, '');
};

/** Where a space is now: its first terminal's live folder, else the folder it was made in. */
export const placeOf = (
  space: { readonly folder: string; readonly tabs?: ReadonlyArray<{ readonly id: string }> },
  panes: ReadonlyArray<{ readonly tab: string; readonly cwd: string | null }>,
): string => {
  const tabs = new Set((space.tabs ?? []).map((tab) => tab.id));
  return panes.find((pane) => tabs.has(pane.tab) && pane.cwd)?.cwd || space.folder;
};

/** The key of a place: its machine (null for this computer) and its folder. */
export const whereKey = (machine: string | null, place: string): string =>
  JSON.stringify([machine, place]);
