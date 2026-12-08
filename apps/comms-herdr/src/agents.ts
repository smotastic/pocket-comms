// The pocket-agents mod: the sidebar's agents list, by priority or grouped by repo. A parent agent
// takes its most urgent sub-agent's place. A copy of Herdr's built-in `agents` mod (Herdr rewrites
// that one on every start) with one change: "Grouped by repo" puts the agents of all worktrees of
// one git repository in one group (`agents-model.ts`).
import { type AsyncContext, type Context, div, type Element, image, svg, View } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import {
  type AgentInfo,
  agents,
  closeOverlay,
  exec,
  focused,
  layout,
  openOverlay,
  type PaneInfo,
  panes,
  type Program,
  props,
  run,
  setAgentOrder,
  setShared,
  shared,
  type SpaceInfo,
  spaces,
  type TerminalInfo,
  terminals,
  theme,
  window as appWindow,
} from 'herdr';
import {
  type Changes,
  details,
  duration,
  type Group,
  groupAgents,
  kidStatus,
  leadPanes,
  pinsToKeep,
  RANK,
  SORTS,
  sortOf,
  stampChanges,
  type SubRow,
  subTree,
  tabTitle,
} from './agents-model.js';
import { placeOf, repoName, whereKey } from './git-place.js';

type Theme = Record<string, string>;
type Repo = { readonly id: string; readonly name: string };

/** The mod's own name: its sort menu opens this mod as a popup. */
const MOD = 'pocket-agents';
/** A place git could not answer for (a machine away) is asked again after this. */
const RETRY_MS = 30_000;

const find = (node: unknown, id: string): { size?: { px?: number } } | null => {
  if (node === null || typeof node !== 'object') return null;
  const n = node as { id?: unknown; children?: unknown };
  if (n.id === id) return n as { size?: { px?: number } };
  for (const child of Array.isArray(n.children) ? n.children : []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
};

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), 'sidebar')?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
const toggleSidebar = () => {
  const width = find(layout(), 'sidebar')?.size?.px;
  if (!narrow()) setShared('sidebar.width', width);
  // Mods made before the rail went by width still read the flag.
  setShared('sidebar.collapsed', !narrow());
  const rail = appWindow()?.platform === 'macos' ? 76 : 44;
  run('layout.resize', {
    id: 'sidebar',
    px: narrow() ? ((shared('sidebar.width') as number | undefined) ?? 268) : rail,
  });
};

const where = (s: SpaceInfo, ps: ReadonlyArray<PaneInfo>) =>
  whereKey(s.machine ?? null, placeOf(s, ps));

/** A theme color by name; '' (none) when the theme has no such color. */
const color = (t: Theme, name: string | null | undefined, fallback?: string) =>
  (name ? t[name] : undefined) ?? (fallback ? t[fallback] : undefined) ?? '';

/** The agent's icon from the app's program table: a one-color glyph or a picture. */
const icon = (program: Program | null | undefined, size: number, tint: string): Element | null => {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(tint)
    : image(program.icon).w(size).h(size).flex_none();
};

const isSortMenu = () => Boolean((props() as { sortMenu?: boolean } | null)?.sortMenu);

const stored = <T>(key: string, fallback: T, valid: (value: unknown) => boolean): T => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
};

export default class Agents extends View {
  private folded = new Set<string>();
  /** Each agent's last status and when it changed (ms), kept across restarts. */
  private changed: Changes = {};
  private pendingPins: Array<string> = [];
  private askedPins = new Set<string>();
  /** where() -> its repository, or null: not a repository. */
  private repos: Record<string, Repo | null> = {};
  /** where() -> when git was last asked. */
  private asked: Record<string, number> = {};
  private listed = new Map<string, string>();
  private hovered: string | null = null;

  override init(_props: unknown, cx: AsyncContext): void {
    if (isSortMenu()) return;
    this.changed = stored<Changes>(
      'changed',
      {},
      (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
    );
    this.pendingPins = stored<Array<string>>('pins', [], Array.isArray);
    this.savePins();
    this.lookRepos(cx);
    cx.timer.every(1000, (cx) => this.lookRepos(cx));
    cx.timer.every(30_000, (cx) => cx.notify());
  }

  // Asks git for the repository of each space it does not know yet. All worktrees of one
  // repository share one git common folder, so that folder is the repository's identity.
  private lookRepos(cx: Context): void {
    const ps = panes();
    const now = Date.now();
    for (const s of spaces()) {
      const key = where(s, ps);
      const [on, cwd] = JSON.parse(key) as [string | null, string];
      if (!cwd || key in this.repos || now - (this.asked[key] ?? 0) < RETRY_MS) continue;
      this.asked[key] = now;
      cx.spawn(async (cx) => {
        try {
          const r = await exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
            cwd,
            on,
          });
          if (r.code === 0) {
            const common = r.stdout.replace(/\n$/u, '');
            this.repos[key] = { id: whereKey(on, common), name: repoName(common) };
          } else if (/not a git repository/iu.test(r.stderr)) this.repos[key] = null;
        } catch {
          // The machine is away: asked again after RETRY_MS.
        }
        cx.notify();
      });
    }
  }

  private track(list: ReadonlyArray<AgentInfo>, now: number): void {
    const { changed, dirty } = stampChanges(this.changed, list, now);
    if (!dirty) return;
    this.changed = changed;
    localStorage.setItem('changed', JSON.stringify(changed));
  }

  private savePins(): void {
    if (this.pendingPins.length) localStorage.setItem('pins', JSON.stringify(this.pendingPins));
    else localStorage.removeItem('pins');
  }

  // Keeps pins from an older list until their terminal is back, each until herdr-core shows it.
  private migratePins(all: ReadonlyArray<TerminalInfo>): void {
    if (!this.pendingPins.length) return;
    const { keep, pin } = pinsToKeep(this.pendingPins, all, this.askedPins);
    for (const address of pin) {
      this.askedPins.add(address);
      run('terminal.pin', { terminal: address, pinned: true });
    }
    if (keep.length === this.pendingPins.length) return;
    this.pendingPins = keep;
    this.savePins();
  }

  private since(a: AgentInfo): number {
    return this.changed[a.address]?.at ?? 0;
  }

  private sortMenu(t: Theme): Element {
    const on = sortOf(shared('agents.sort')).id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(color(t, 'popover'))
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(color(t, 'dim')).child('Sort agents'))
      .children(
        SORTS.map((s) =>
          h_flex()
            .id(`sort-${s.id}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(color(t, 'foreground'))
            .hover((el) => el.bg(color(t, 'hover')))
            .on_click(() => {
              setShared('agents.sort', s.id);
              closeOverlay(String((props() as { overlay?: unknown }).overlay ?? ''));
            })
            .child(
              svg(`mods/workspace-chrome/${s.icon}.svg`)
                .size(14)
                .flex_none()
                .text_color(color(t, 'muted')),
            )
            .child(div().flex_1().child(s.label))
            .when(s.id === on, (el) =>
              el.child(
                svg('mods/workspace-chrome/check.svg')
                  .size(14)
                  .flex_none()
                  .text_color(color(t, 'foreground')),
              ),
            ),
        ),
      );
  }

  private subRow(
    t: Theme,
    s: SubRow<TerminalInfo>,
    shown: string | null | undefined,
    compact: boolean,
  ): Element {
    const k = s.t;
    const status = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, color(t, 'foreground'));
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(color(t, 'raised')))
      .hover((el) => el.bg(color(t, 'hover')))
      .on_click(() =>
        this.listed.has(k.address)
          ? run('pane.focus', { terminal: k.address })
          : run('terminal.peek', { terminal: k.address }),
      )
      .children(
        s.lines.map((line) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(17)
            .mr(4)
            .flex_none()
            .when(Boolean(line), (el) => el.border_l(1.5).border_color(color(t, 'input')))
            .when(line === '└' || line === '├', (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(pic !== null, (el) => (pic ? el.child(div().mr(8).child(pic)) : el))
      .child(
        div()
          .flex_1()
          .truncate()
          .text_color(color(t, on ? 'foreground' : 'muted'))
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .child(this.status(t, status, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  private status(t: Theme, status: string | null, compact = false): Element {
    const blocked = color(t, 'blocked');
    if (status === 'working') {
      return svg('mods/workspace-chrome/spinner.svg')
        .size(12)
        .mx(1)
        .flex_none()
        .text_color(color(t, 'working'))
        .spin(900);
    }
    if (status === 'blocked' && compact) {
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(`${blocked}26`)
        .text_size(10.5)
        .font_bold()
        .text_color(blocked)
        .flex()
        .items_center()
        .justify_center()
        .child('!');
    }
    if (status === 'blocked') {
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(5)
        .bg(`${blocked}26`)
        .text_size(10.5)
        .font_semibold()
        .text_color(blocked)
        .flex()
        .items_center()
        .child('Needs you');
    }
    // Idle: a ring; done: a dot.
    if (status === 'idle') {
      return div()
        .size(7)
        .mx(3)
        .flex_none()
        .rounded(4)
        .border(1.5)
        .border_color(color(t, 'idle', 'dim'));
    }
    return div()
      .size(7)
      .mx(3)
      .flex_none()
      .rounded(4)
      .bg(status === 'done' ? color(t, 'done') : `${color(t, 'dim')}00`);
  }

  override render(): Element {
    const t = theme();
    if (isSortMenu()) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf(shared('agents.sort'));
    const byPriority = sort.id === 'priority';
    const all = terminals();
    const now = Date.now();
    let list: ReadonlyArray<AgentInfo> = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    this.migratePins(all);
    const shown = focused()?.agent;
    this.track(list, now);

    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows it, it gets no row
    // of its own, unless it is pinned.
    const nested = new Set(
      collapsed ? [] : list.flatMap((a) => subTree(all, a.address).map((s) => s.t.address)),
    );
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map<string, number>();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    // A helper's done is its own row's news: it does not pull a working parent out of Working.
    const kidRank = (k: TerminalInfo) => {
      const s = kidStatus(k, this.listed);
      return RANK[s === 'done' ? 'idle' : (s ?? '')] ?? 0;
    };
    const urgency = new Map(
      list.map((a) => [
        a.address,
        Math.max(RANK[a.status] ?? 0, ...subTree(all, a.address).map((s) => kidRank(s.t))),
      ]),
    );
    const rankOf = (a: AgentInfo) => urgency.get(a.address) ?? 0;
    if (byPriority) {
      list = [...list].sort(
        (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq,
      );
    }

    // The pane and space lists are read once: every read copies the whole list.
    const ps = panes();
    const allSpaces = spaces();
    const spaceById = new Map(allSpaces.map((s) => [s.id, s]));
    const repoOf = (a: AgentInfo) => {
      const s = spaceById.get(a.space);
      return s ? (this.repos[where(s, ps)] ?? null) : null;
    };
    const groups = groupAgents({ agents: list, byPriority, rankOf, repoOf });
    list = groups.flatMap((g) => g.members);
    setAgentOrder(list.map((a) => a.address));

    // A row reads "space · detail": the detail is a tab someone named or the agent's own title.
    const leads = leadPanes(ps);
    const tabs = new Map(allSpaces.flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    const labels = new Map(
      list.map((a) => {
        const tab = tabs.get(a.tab);
        const many = (tabCounts.get(a.tab) ?? 0) > 1;
        const text = tab
          ? tabTitle(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab))
          : a.title || a.program?.name || '';
        return [a.address, text];
      }),
    );
    const detail = details(list, labels);

    const fold = (a: AgentInfo, subs: ReadonlyArray<SubRow<TerminalInfo>>) => {
      const top = subs
        .map((s) => kidStatus(s.t, this.listed))
        .reduce<
          string | null
        >((most, s) => ((RANK[s ?? ''] ?? 0) > (RANK[most ?? ''] ?? 0) ? s : most), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(color(t, open ? 'dim' : top, 'dim'))
        .cursor_pointer()
        .hover((el) => el.bg(color(t, 'hover')).text_color(color(t, 'foreground')))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address);
          cx.notify();
        })
        .child(
          svg(`mods/workspace-chrome/chevron-${open ? 'down' : 'right'}.svg`)
            .size(11)
            .flex_none(),
        )
        .when(!open, (el) => el.child(String(subs.length)));
    };

    const row = (a: AgentInfo, i: number, subs: ReadonlyArray<SubRow<TerminalInfo>>): Element => {
      const pic = icon(a.program, 16, color(t, 'foreground'));
      const more = detail.get(a.address) ?? null;
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes('/') ? (a.address.split('/')[0] ?? null) : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(color(t, 'selected')))
          .hover((el) => el.bg(color(t, 'hover')))
          .on_click(() => run('pane.focus', { pane: a.pane }))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .whitespace_nowrap()
              .text_right()
              .text_color(color(t, a.focused ? 'foreground' : 'muted'))
              .child(String(i + 1)),
          )
          .child(
            h_flex()
              .w(14)
              .flex_none()
              .items_center()
              .justify_center()
              .child(this.status(t, a.status, true)),
          );
      }
      const when = this.since(a);
      const idle = a.status === 'idle' && !a.focused;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(color(t, 'dim'))
        .cursor_pointer()
        .hover((el) => el.bg(color(t, 'hover')).text_color(color(t, 'foreground')))
        .tooltip(a.pinned ? 'Unpin' : 'Pin to the top')
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run('terminal.pin', { terminal: a.address, pinned: !a.pinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${a.pinned ? 'pin-off' : 'pin'}.svg`).size(13));
      // A repo's header does not say which worktree: every row names its space (the worktree).
      const name = a.space_name || labels.get(a.address) || '';
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(color(t, 'selected')))
        .cursor_pointer()
        .hover((el) => el.bg(color(t, 'hover')))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run('pane.focus', { pane: a.pane }))
        .when(pic !== null, (el) =>
          el.child(
            div()
              .id(`agent-fold-${a.address}`)
              .when(subs.length > 0, (el) =>
                el.on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.toggleFold(a.address);
                  cx.notify();
                }),
              )
              .child(pic ?? div()),
          ),
        )
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(5)
            .items_center()
            .child(
              div()
                .min_w(0)
                .max_w(more ? 120 : 200)
                .truncate()
                .text_color(color(t, idle ? 'muted' : 'foreground'))
                .child(name),
            )
            .when(Boolean(more), (el) =>
              el.child(
                div().flex_1().min_w(0).truncate().text_color(color(t, 'dim')).child(`· ${more}`),
              ),
            ),
        )
        .when(machine !== null, (el) =>
          el.child(
            div()
              .text_size(10)
              .text_color(color(t, 'dim'))
              .child(machine ?? ''),
          ),
        )
        .when(subs.length > 0, (el) => el.child(fold(a, subs)))
        .when(this.hovered === a.address, (el) => el.child(pin))
        .when(this.hovered !== a.address && when > 0, (el) =>
          el.child(
            div()
              .flex_none()
              .text_size(11)
              .text_color(color(t, 'dim'))
              .child(duration(now - when)),
          ),
        )
        .child(this.status(t, a.status, byPriority && !a.pinned));
    };

    const withKids = (a: AgentInfo, i: number): Array<Element> => {
      const subs = collapsed ? [] : subTree(all, a.address);
      const head = row(a, i, subs);
      if (this.folded.has(a.address)) return [head];
      return [head, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // A group's header folds the group. Folded, it says how many and the most urgent status.
    const header = (g: Group<AgentInfo>) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce<string | null>(
        (most, a) => ((RANK[a.status] ?? 0) > (RANK[most ?? ''] ?? 0) ? a.status : most),
        null,
      );
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((el) => el.text_color(color(t, 'foreground')))
        .on_click((_e, cx) => {
          this.toggleFold(g.id);
          cx.notify();
        })
        .child(
          div()
            .truncate()
            .text_color(color(t, g.status, 'dim'))
            .child(g.label),
        )
        .when(byPriority || !open, (el) =>
          el.child(div().text_color(color(t, 'dim')).child(String(g.members.length))),
        )
        .child(div().flex_1())
        .when(!open, (el) =>
          el
            .when(!byPriority && top !== null && top !== 'idle', (el) =>
              el.child(this.status(t, top, true)),
            )
            .child(
              svg('mods/workspace-chrome/chevron-right.svg')
                .size(11)
                .flex_none()
                .text_color(color(t, 'dim')),
            ),
        );
    };

    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [
          header(g),
          ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids)),
        ]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(color(t, 'chrome'))
      .border_t(1)
      .border_color(color(t, 'border'))
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(color(t, 'dim')).child('Agents'))
            .child(
              div()
                .id('ag-sort')
                .text_size(11)
                .text_color(color(t, 'dim'))
                .hover((el) => el.text_color(color(t, 'foreground')))
                .on_click(() =>
                  openOverlay({
                    mod: MOD,
                    kind: 'popup',
                    width: 200,
                    height: 140,
                    props: { sortMenu: true },
                  }),
                )
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(
          div()
            .px(12)
            .text_size(12)
            .text_color(color(t, 'dim'))
            .child(
              'No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.',
            ),
        ),
      )
      .child(
        v_flex()
          .id('ag-list')
          .flex_1()
          .min_h(0)
          .px(collapsed ? 0 : 8)
          .overflow_y_scrollbar()
          .mode('always')
          .children(rows),
      )
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id('collapse')
                .text_size(13)
                .text_color(color(t, 'dim'))
                .hover((el) => el.text_color(color(t, 'foreground')))
                .on_click(toggleSidebar)
                .child('»'),
            ),
        ),
      );
  }

  private toggleFold(id: string): void {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
  }
}
