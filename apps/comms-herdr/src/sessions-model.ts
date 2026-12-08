// The sessions list's logic (the pocket-sessions mod): each Herdr space is a session, with a
// colored avatar, its worktrees under their main checkout and git only where it is unusual.

/** One place's git, as the list shows it. `repo` is the where() key of its git folder. */
export interface GitInfo {
  readonly name: string;
  readonly branch: string;
  readonly ahead: number;
  readonly behind: number;
  readonly repo: string;
  /** A linked worktree: its top folder differs from the repo's own. */
  readonly linked: boolean;
}

/** A machine as `hc machine ls --json` lists it. */
export interface MachineFacts {
  readonly name: string;
  readonly state?: string;
  readonly why?: string;
  readonly via?: string;
  readonly target?: string;
  readonly session?: string;
  readonly temporary?: boolean;
  readonly keeps_running_after_logout?: boolean;
}

/** The machine was rebuilt or replaced: another core answers at its address. */
export const isRebuilt = (machine: MachineFacts | undefined): boolean =>
  machine?.state === 'unreachable' &&
  /^a different core answers there \("[^"]+"\)$/u.test(machine.why ?? '');

/** The tree mark of a worktree row, or null for a row at the top. */
export type Tree = '├─' | '└─' | null;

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

// The whole leading emoji, also a newer pictograph drawn as emoji without VS16. A trailing
// selector, modifier or joiner would mean only part of a glyph matched.
const EMOJI =
  /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

/** The avatar of a space: its leading emoji, else its first letter in upper case. */
export const spaceAvatar = (name: string): string =>
  EMOJI.exec(name)?.[0] ?? [...name][0]?.toUpperCase() ?? '?';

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

/** Ahead and behind from `git rev-list --left-right --count HEAD...@{upstream}`. */
export const parseCounts = (run: {
  readonly code: number;
  readonly stdout: string;
}): readonly [number, number] => {
  if (run.code !== 0) return [0, 0];
  const [ahead = 0, behind = 0] = run.stdout.trim().split(/\s+/u).map(Number);
  return [ahead, behind];
};

/**
 * The git text after a session's name, only what is unusual: "herdr · spike". The repo or the
 * branch goes when the name already says it, master and main go, and a worktree row has no repo.
 */
export const gitWhere = (git: GitInfo, tree: Tree, name: string): string => {
  const full = name.toLowerCase();
  const emoji = EMOJI.exec(name)?.[0];
  const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : full;
  const same = (text: string) => text.toLowerCase() === full || text.toLowerCase() === label;
  const branch =
    same(git.branch) || git.branch === 'master' || git.branch === 'main' ? '' : git.branch;
  const repo = tree !== null || same(git.name) ? '' : git.name;
  return [repo, branch].filter(Boolean).join(' · ');
};

/** The rows in order, each worktree moved under the first space of its main checkout. */
export const nestRows = <R extends { readonly g: GitInfo | null }>(
  list: ReadonlyArray<R>,
): Array<R & { readonly tree: Tree }> => {
  const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g?.repo));
  const nested = (r: R) => Boolean(r.g?.linked && mains.has(r.g.repo));
  const out: Array<R & { readonly tree: Tree }> = [];
  const placed = new Set<string>();
  for (const r of list) {
    if (nested(r)) continue;
    out.push({ ...r, tree: null });
    if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
    const repo = r.g.repo;
    placed.add(repo);
    const kids = list.filter((k) => nested(k) && k.g?.repo === repo);
    kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? '└─' : '├─' }));
  }
  return out;
};

/** The `space.move` calls that turn `order` into `target`; each index counts the moves before. */
export const moves = (
  order: ReadonlyArray<string>,
  target: ReadonlyArray<string>,
): Array<{ readonly id: string; readonly index: number }> => {
  const now = [...order];
  const out: Array<{ id: string; index: number }> = [];
  target.forEach((id, i) => {
    const from = now.indexOf(id);
    if (from === i || from === -1) return;
    out.push({ id, index: i + 1 });
    now.splice(i, 0, ...now.splice(from, 1));
  });
  return out;
};

/**
 * Each space's avatar color: known colors stay, gone spaces drop out, and a new space gets the
 * palette's least used color. The home space ("~") gets none.
 */
export const assignColors = (
  spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  stored: Readonly<Record<string, string>>,
  palette: ReadonlyArray<string>,
): { readonly colors: Record<string, string>; readonly changed: boolean } => {
  const ids = new Set(spaces.map((s) => s.id));
  const colors = Object.fromEntries(Object.entries(stored).filter(([id]) => ids.has(id)));
  let changed = Object.keys(colors).length !== Object.keys(stored).length;
  const uses = (color: string) => Object.values(colors).filter((c) => c === color).length;
  for (const s of spaces) {
    if (colors[s.id] || s.name === '~') continue;
    colors[s.id] = palette.reduce((best, c) => (uses(c) < uses(best) ? c : best));
    changed = true;
  }
  return { colors, changed };
};

interface TabFacts {
  readonly id: string;
  readonly named: boolean;
  readonly name: string;
  readonly index: number;
}

interface PaneFacts {
  readonly tab: string;
  readonly terminal: string | null;
  readonly title: string;
  readonly program?: { readonly name: string; readonly shell: boolean } | null;
}

const firstTerminal = (tab: TabFacts, panes: ReadonlyArray<PaneFacts>) =>
  panes.find((p) => p.tab === tab.id && p.terminal);

/** A tab's label: its own name, else what its first terminal runs ("Claude Code", "zsh"). */
export const tabLabel = (tab: TabFacts, panes: ReadonlyArray<PaneFacts>): string => {
  if (tab.named) return tab.name;
  const pane = firstTerminal(tab, panes);
  return pane?.program?.name || pane?.title || `Tab ${tab.index}`;
};

/** The text after the name of a one-tab session, only when it says something: no bare shell. */
export const tabHint = (tab: TabFacts, panes: ReadonlyArray<PaneFacts>): string => {
  if (tab.named) return tab.name;
  const pane = firstTerminal(tab, panes);
  return pane && !pane.program?.shell ? (pane.program?.name ?? '') : '';
};
