// The agents list's logic (the pocket-agents mod): Herdr's built-in agents list, with one change.
// "Grouped by repo" puts the agents of every worktree of one git repository in one group, where
// Herdr's own list makes one group per space (one per worktree).

export type Status = 'working' | 'blocked' | 'done' | 'idle';

/** How urgent a status is: the higher, the more it needs the owner. */
export const RANK: Readonly<Record<string, number>> = { blocked: 4, done: 3, working: 2, idle: 1 };
export const SECTION: Readonly<Record<number, string>> = {
  4: 'Needs you',
  3: 'Done',
  2: 'Working',
  1: 'Idle',
};
const SECTION_STATUS: Readonly<Record<number, Status>> = { 4: 'blocked', 3: 'done', 2: 'working' };

/** The two views the list offers; the choice is Herdr's shared `agents.sort`. */
export const SORTS = [
  { id: 'priority', label: 'Priority', icon: 'clock' },
  { id: 'grouped', label: 'Grouped by repo', icon: 'layers' },
] as const;
export type Sort = (typeof SORTS)[number];

export const sortOf = (stored: unknown): Sort => SORTS.find((s) => s.id === stored) ?? SORTS[0];

/**
 * Drops what an agent puts before its title: a status glyph or spinner and the separator after it
 * ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " or "[ . ] " mark. It stops at an
 * opening bracket or quote ("[web] login") and at an emoji ("🔴 login"), except known status marks.
 */
export const cleanTitle = (title: string | null | undefined): string =>
  (title ?? '')
    .replace(
      /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u,
      '',
    )
    .trim();

interface PaneFacts {
  readonly tab: string;
  readonly terminal: string | null;
  readonly focused: boolean;
  readonly program?: { readonly agent: boolean } | null;
}

/** Each tab's lead terminal: its first agent, else its focused terminal, else its first one. */
export const leadPanes = <P extends PaneFacts>(panes: ReadonlyArray<P>): Map<string, P> => {
  const leads = new Map<string, P>();
  for (const p of panes) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    const better =
      !current ||
      (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)));
    if (better) leads.set(p.tab, p);
  }
  return leads;
};

interface LeadFacts {
  readonly title?: string | null;
  readonly terminal?: string | null;
  readonly address?: string;
  readonly program?: { readonly name?: string; readonly key?: string } | null;
}

/**
 * A tab's title in the list: the lead terminal's own title when nobody named the tab and the title
 * tells something (not a path, not a host, not the program), else the tab's name.
 */
export const tabTitle = (
  tab: { readonly name: string; readonly named: boolean },
  lead: LeadFacts | undefined,
): string => {
  const program = lead?.program?.name;
  const live = cleanTitle(lead?.title);
  // cleanTitle would strip a path's leading ~ or /: test the title with only its glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/u.test((lead?.title ?? '').replace(/^[^\p{L}\p{N}~/]+/u, ''));
  const telling =
    live !== '' &&
    live !== (lead?.terminal ?? lead?.address) &&
    live !== program &&
    !path &&
    !live.includes('@') &&
    live.toLowerCase() !== lead?.program?.key;
  return (tab.name === program || !tab.named) && telling ? live : tab.name;
};

/**
 * A sub-agent's status. A listed one (it has a pane) keeps its own. Another one counts an error as
 * blocked and is never done: it reports to its parent, and the parent's done is the news.
 */
export const kidStatus = (
  kid: { readonly address: string; readonly status?: string | null },
  listed: ReadonlyMap<string, string>,
): string | null => {
  const own = listed.get(kid.address);
  if (own !== undefined) return own;
  const status = kid.status ?? null;
  return status === 'error' ? 'blocked' : status === 'done' ? 'idle' : status;
};

/** How long ago, short: "<1m", "5m", "3h", "2d". */
export const duration = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
};

interface TerminalFacts {
  readonly address: string;
  readonly parent?: string | null;
  readonly state?: string;
}

/** A sub-agent row: the terminal and the tree lines in front of it. */
export interface SubRow<T> {
  readonly t: T;
  readonly lines: ReadonlyArray<string>;
}

/** The live sub-agents of `address`, depth first, each with its tree lines. */
export const subTree = <T extends TerminalFacts>(
  all: ReadonlyArray<T>,
  address: string,
  lead: ReadonlyArray<string> = [],
): Array<SubRow<T>> => {
  const kids = all.filter((k) => k.parent === address && k.state === 'live');
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [
      { t: k, lines: [...lead, last ? '└' : '├'] },
      ...subTree(all, k.address, [...lead, last ? '' : '│']),
    ];
  });
};

interface AgentFacts {
  readonly address: string;
  readonly space: string;
  readonly space_name: string;
  readonly pinned: boolean;
}

export interface Group<A> {
  readonly id: string;
  readonly label: string;
  /** The status the header's color says, for a priority section. */
  readonly status: Status | null;
  readonly members: Array<A>;
}

/**
 * The list's groups, pinned agents first. By priority: one section per rank. By repo: one group
 * per git repository, holding the agents of all its worktrees in the order they come; a space
 * without a known repository is a group of its own.
 */
export const groupAgents = <A extends AgentFacts>({
  agents,
  byPriority,
  rankOf,
  repoOf,
}: {
  readonly agents: ReadonlyArray<A>;
  readonly byPriority: boolean;
  readonly rankOf: (a: A) => number;
  readonly repoOf: (a: A) => { readonly id: string; readonly name: string } | null;
}): Array<Group<A>> => {
  const pinned = agents.filter((a) => a.pinned);
  const groups: Array<Group<A>> = pinned.length
    ? [{ id: 'pinned', label: 'Pinned', status: null, members: pinned }]
    : [];
  const byId = new Map<string, Group<A>>();
  for (const a of agents) {
    if (a.pinned) continue;
    const rank = rankOf(a) || (RANK['idle'] ?? 1);
    const repo = byPriority ? null : repoOf(a);
    const id = byPriority ? `sec-${rank}` : repo ? `repo-${repo.id}` : `sp-${a.space}`;
    let group = byId.get(id);
    if (!group) {
      group = {
        id,
        label: byPriority ? (SECTION[rank] ?? '') : repo?.name || a.space_name || '',
        status: byPriority ? (SECTION_STATUS[rank] ?? null) : null,
        members: [],
      };
      byId.set(id, group);
      groups.push(group);
    }
    group.members.push(a);
  }
  return groups;
};

/**
 * The detail after each row's space name: the tab's title, but never an automatic tab number,
 * unless two rows of one space would otherwise read the same.
 */
export const details = (
  agents: ReadonlyArray<{ readonly address: string; readonly space_name: string }>,
  labels: ReadonlyMap<string, string>,
): Map<string, string | null> => {
  const label = (address: string) => labels.get(address) ?? '';
  const detail = new Map(
    agents.map((a) => [a.address, /^\d+$/u.test(label(a.address)) ? null : label(a.address)]),
  );
  const seen = new Map<string, number>();
  for (const a of agents) {
    const key = `${a.space_name}\u0000${detail.get(a.address) ?? ''}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const a of agents) {
    const bare = (seen.get(`${a.space_name}\u0000`) ?? 0) > 1;
    if (detail.get(a.address) == null && bare) detail.set(a.address, label(a.address));
  }
  return detail;
};

export type Changes = Record<string, { readonly s: string; readonly at: number }>;

const MONTH_MS = 30 * 86_400_000;

/**
 * Stamps the agents whose status changed. Done and idle count as one: looking at a finished agent
 * turns done into idle, and looking is not the agent doing anything. When something changed, the
 * agents gone for 30 days drop out (the list alone is empty right after a start).
 */
export const stampChanges = (
  changed: Readonly<Changes>,
  agents: ReadonlyArray<{ readonly address: string; readonly status: string }>,
  now: number,
): { readonly changed: Changes; readonly dirty: boolean } => {
  const next: Changes = { ...changed };
  let dirty = false;
  for (const a of agents) {
    const s = a.status === 'done' ? 'idle' : a.status;
    if (next[a.address]?.s === s) continue;
    next[a.address] = { s, at: now };
    dirty = true;
  }
  if (!dirty) return { changed, dirty };
  const listed = new Set(agents.map((a) => a.address));
  for (const [address, change] of Object.entries(next)) {
    if (!listed.has(address) && now - change.at > MONTH_MS) delete next[address];
  }
  return { changed: next, dirty };
};

/**
 * Pins kept from an older list: each stays until its terminal is back and herdr-core shows its pin
 * label, so a failed write does not lose the pin. `pin`: terminals to pin now, each asked once.
 */
export const pinsToKeep = (
  pending: ReadonlyArray<string>,
  terminals: ReadonlyArray<{
    readonly address: string;
    readonly state?: string;
    readonly labels?: Readonly<Record<string, string>> | null;
  }>,
  asked: ReadonlySet<string>,
): { readonly keep: Array<string>; readonly pin: Array<string> } => {
  const live = new Map(terminals.filter((t) => t.state === 'live').map((t) => [t.address, t]));
  const pin: Array<string> = [];
  const keep = pending.filter((address) => {
    const terminal = live.get(address);
    if (!terminal) return true;
    if (terminal.labels?.['herdr.pinned']) return false;
    if (!asked.has(address)) pin.push(address);
    return true;
  });
  return { keep, pin };
};
