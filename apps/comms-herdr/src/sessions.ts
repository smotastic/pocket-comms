// The pocket-sessions mod: the sidebar's sessions list. Each Herdr space is a session, with its
// colored avatar, its worktrees under their main checkout and git only where it is unusual
// (branch, ahead/behind). A session with one tab is one line; one with more tabs lists them under
// it, and a chevron folds them. Hover a session for + (a new tab in it). Click to switch,
// right-click for its menu, drag a session to reorder. Forked from Herdr's own "spaces" mod.
import { type AsyncContext, type Context, type Element, div, svg, View } from 'gpui-kit';
import { h_flex, ScrollHandle, v_flex } from 'gpui-base';
import {
  window as appWindow,
  exec,
  type FolderWatch,
  hc,
  layout,
  machines,
  openOverlay,
  type PaneInfo,
  panes,
  run,
  setShared,
  shared,
  type SpaceInfo,
  spaces,
  type TabInfo,
  theme,
  watchFolder,
} from 'herdr';
import {
  assignColors,
  type GitInfo,
  gitWhere,
  isRebuilt,
  type MachineFacts,
  moves,
  nestRows,
  parseCounts,
  spaceAvatar,
  tabHint,
  tabLabel,
  type Tree,
} from './sessions-model.js';
import { placeOf, repoName, whereKey } from './git-place.js';

type Theme = Record<string, string>;

interface Row {
  readonly w: SpaceInfo;
  readonly i: number;
  readonly g: GitInfo | null;
  readonly tree: Tree;
}

interface Repair {
  machine: MachineFacts;
  removed: boolean;
  busy: boolean;
  error?: string | null;
}

const RAIL_CELL = 32;
// A space's name and its git text never shrink below this, so a short one ("api") stays readable.
const SIDE_MIN = 48;
// Changes made outside Herdr (an editor's save, a commit in another app): looked for this often,
// in repos the list shows, while the window is in front.
const FALLBACK = 60_000;
// Places looked at together (two git runs each). All at once, a few hundred spaces run out of the
// app's open files or past a machine core's 16 running programs.
const AT_ONCE = 6;
const PALETTE = ['ansi6', 'ansi3', 'ansi4', 'ansi5', 'ansi2', 'ansi1'];
// What a stored color name looks like on an avatar: one strong color per hue, light and dark.
const MARK: Record<string, string> = {
  ansi6: '#22a99a',
  ansi3: '#e3814f',
  ansi4: '#5b8def',
  ansi5: '#8b7cf6',
  ansi2: '#3fae6a',
  ansi1: '#d9649a',
};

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
const rowHeight = (tree: Tree) => (tree ? 28 : 30);
const railCell = (el: Element) => h_flex().flex_none().justify_center().child(el);
const where = (s: SpaceInfo, ps: ReadonlyArray<PaneInfo>) =>
  whereKey(s.machine ?? null, placeOf(s, ps));
const keyParts = (key: string) => JSON.parse(key) as [string | null, string];
const tone = (t: Theme, status: string | null) => t[status ?? 'unknown'] ?? t['unknown'] ?? '';
const glyph = (status: string | null) => (status === 'blocked' || status === 'done' ? '●' : '·');

/** Both runs, finished: a place is not done while one of its runs still holds a slot. */
const both = async <A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> => {
  const [x, y] = await Promise.allSettled([a, b]);
  if (x.status === 'rejected') throw x.reason;
  if (y.status === 'rejected') throw y.reason;
  return [x.value, y.value];
};

const stored = <T>(key: string, fallback: T, valid: (value: unknown) => boolean): T => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
};

const isObject = (value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export default class Sessions extends View {
  private git: Record<string, GitInfo | null> = {};
  private checked: Record<string, number> = {};
  private unsure = new Set<string>();
  private pending = new Set<string>();
  private refreshing = false;
  private busy: Record<string, boolean> = {};
  private ready: Record<string, boolean> = {};
  private at: Record<string, string> = {};
  private watching = new Map<string, FolderWatch>();
  private shown = new Set<string>();
  private born: Record<string, number> = {};
  private pressed: string | null = null;
  private over: string | null = null;
  private hovered: string | null = null;
  // The list's position; Herdr wants it made in init().
  private scroll: ScrollHandle | undefined;
  private activeAt = -1;
  private revealed: string | undefined;
  private revealedAt = -1;
  private remotes: Array<MachineFacts> = [];
  private reconnecting: Record<string, Repair> = {};
  private folded = new Set<string | null>();
  private shut = new Set<string>();
  private ordering: { key: string; at: number; machines: Array<string | null> } | null = null;
  private copiedLogin: string | null = null;
  private ps: ReadonlyArray<PaneInfo> = [];

  override init(_props: unknown, cx: AsyncContext): void {
    // Spaces made while this runs wait (at most a moment) for their git, so a worktree appears
    // under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.scroll = ScrollHandle.new();
    // A repair left from the last run waits for a new click; a broken one is dropped.
    this.reconnecting = Object.fromEntries(
      Object.entries(stored<Record<string, unknown>>('machines.reconnecting', {}, isObject))
        .filter((entry): entry is [string, Repair] => isObject(entry[1]))
        .map(([name, repair]) => [name, { ...repair, busy: false }]),
    );
    this.folded = new Set(stored<Array<string | null>>('machines.folded', [], Array.isArray));
    this.shut = new Set(stored<Array<string>>('sessions.folded', [], Array.isArray));
    this.refreshMachines(cx);
    cx.timer.every(15_000, (cx) => this.refreshMachines(cx));
    // Git is read again only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  private checkNew(cx: Context): void {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a command or an
  // agent's turn just ended (a checkout, a commit, edits), those on a machine that is back, and
  // repos in view whose fallback is due.
  private due(now: number, sp: ReadonlyArray<SpaceInfo>, ps: ReadonlyArray<PaneInfo>): Set<string> {
    const at: Record<string, string> = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => keyParts(k)[1]));
    for (const k of Object.keys(this.git)) {
      if (keys.has(k)) continue;
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).flatMap((g) => (g ? [g.repo] : [])));
    for (const [repo, watch] of this.watching) {
      if (repos.has(whereKey(null, repo))) continue;
      this.watching.delete(repo);
      watch.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    }
    this.at = at;
    const spaceOf: Record<string, SpaceInfo> = {};
    for (const s of sp) for (const tab of s.tabs ?? []) spaceOf[tab.id] = s;
    const busy: Record<string, boolean> = {};
    for (const p of ps) {
      const space = spaceOf[p.tab];
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === 'working' || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        for (const k of this.sameRepo(at[space.id] ?? '', keys)) due.add(k);
      }
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === 'ready';
      const name = m.name ?? '';
      if (ready && this.ready[name] === false) {
        for (const k of keys) if (keyParts(k)[0] === m.name) due.add(k);
      }
      this.ready[name] = ready;
    }
    if (appWindow()?.active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        const fresh = now - (this.checked[k] ?? 0) <= FALLBACK;
        if (asks && !this.folded.has(keyParts(k)[0]) && !fresh) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  private sameRepo(key: string, keys: ReadonlySet<string>): Array<string> {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  private refreshMachines(cx: Context): void {
    cx.spawn(async (cx) => {
      try {
        const r = await hc(['machine', 'ls', '--json']);
        if (r.code === 0) {
          const list = (JSON.parse(r.stdout) as { machines?: Array<MachineFacts> }).machines;
          this.remotes = (list ?? []).filter((m) => !m.temporary);
        }
      } catch {
        // No machine list this time: the last one stays.
      }
      cx.notify();
    });
  }

  private saveRepairs(): void {
    localStorage.setItem('machines.reconnecting', JSON.stringify(this.reconnecting));
  }

  private reconnect(machine: MachineFacts, cx: Context): void {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = (this.reconnecting[name] ??= { machine, removed: false, busy: false });
    state.busy = true;
    state.error = null;
    this.saveRepairs();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const ask = async (args: Array<string>) => {
          const r = await hc([...args, '--json']);
          if (r.code === 0) return;
          let error: string | undefined;
          try {
            error = (JSON.parse(r.stdout || r.stderr) as { error?: { message?: string } }).error
              ?.message;
          } catch {
            // Not JSON: the raw text says it.
          }
          throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
        };
        if (!state.removed) {
          await ask(['machine', 'rm', name]);
          state.removed = true;
          this.saveRepairs();
        }
        const args = ['machine', 'add', ...(machine.via ? ['--via'] : []), machine.target ?? name];
        args.push('--name', name);
        if (machine.session) args.push('--session', machine.session);
        if (machine.temporary) args.push('--temp');
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem('machines.folded', JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        state.busy = false;
      }
      this.saveRepairs();
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  private refreshGit(keys: Iterable<string>, cx: Context): void {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const batch = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(
          Array.from({ length: Math.min(AT_ONCE, batch.length) }, async () => {
            while (next < batch.length) await this.check(batch[next++] ?? '', cx);
          }),
        );
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  private async check(key: string, cx: Context): Promise<void> {
    const [on, cwd] = keyParts(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Reads of refs only: no scan of the worktree. Two reads: a folder name may hold a newline.
      const [top, common] = await both(
        exec('git', ['rev-parse', '--path-format=absolute', '--show-toplevel'], { cwd, on }),
        exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, on }),
      );
      if (top.code !== 0 || common.code !== 0) {
        // Only git's own "no" is kept as no repo; anything else is asked again.
        const said = top.code !== 0 ? top.stderr : common.stderr;
        if (/not a git repository/iu.test(said)) this.git[key] = null;
        else {
          this.unsure.add(key);
          this.git[key] ??= null;
        }
        return;
      }
      const topDir = top.stdout.replace(/\n$/u, '');
      const repo = common.stdout.replace(/\n$/u, '');
      const [branch, counts] = await both(
        exec('git', ['symbolic-ref', '-q', 'HEAD'], { cwd, on }),
        exec('git', ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], { cwd, on }),
      );
      const [ahead, behind] = parseCounts(counts);
      this.git[key] = {
        name: repoName(repo),
        branch:
          branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//u, '') : '(detached)',
        ahead,
        behind,
        repo: whereKey(on, repo),
        linked: repo !== `${topDir}/.git`,
      };
      if (!on) this.watch(repo, cx);
    } catch {
      // Could not ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  private watch(repo: string, cx: Context): void {
    if (this.watching.has(repo)) return;
    const first = watchFolder(repo);
    this.watching.set(repo, first);
    cx.spawn(async (cx) => {
      let current = first;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = whereKey(null, repo);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {
        // The watch was taken back: the fallback looks again.
      }
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  private menu(w: SpaceInfo): void {
    // A popup is as tall as its items; the height is only the most.
    openOverlay({
      mod: 'menu',
      kind: 'popup',
      width: 200,
      height: 260,
      props: { tab: 'space', target: { id: w.id } },
    });
  }

  private orderingDue(now: number): boolean {
    const ordering = this.ordering;
    return Boolean(
      ordering &&
      now - ordering.at >= 1000 &&
      ordering.machines.every((name) =>
        machines().some((m) => m.name === name && m.layout === 'ready'),
      ),
    );
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  private ordered(): Array<Row> {
    const sp = spaces();
    const ps = this.ps;
    const ready = (w: SpaceInfo) =>
      this.shown.has(w.id) ||
      where(w, ps) in this.git ||
      Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const out = nestRows(sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null })));
    // A move can lose a sync conflict: let the echo settle before trying again.
    const order = sp.map((w) => w.id);
    const target = out.map((r) => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    const calls = moves(order, target);
    if (calls.length === 0) this.ordering = null;
    else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set<string | null>();
      for (const call of calls) {
        run('space.move', call);
        moved.add(sp.find((w) => w.id === call.id)?.machine ?? null);
      }
      this.ordering = { key, at: Date.now(), machines: [...moved] };
    }
    return out.filter((r) => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one is not this computer.
  private grouped(t: Theme, collapsed: boolean): Array<Element> {
    const rows = this.ordered();
    const draw = (r: Row) => (collapsed ? this.compact(r, t) : this.row(r, t));
    // Where the active space's row lands among the children: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [
      ...new Set([
        ...rows.flatMap((r) => (r.w.machine ? [r.w.machine] : [])),
        ...this.remotes.map((m) => m.name),
        ...Object.keys(this.reconnecting),
      ]),
    ].sort();
    const loading = (m: string | null) => {
      const state = machines().find((k) => k.name === m)?.layout;
      return (
        state === 'loading' ||
        (!state && this.remotes.some((k) => k.name === m && k.state === 'connected')) ||
        spaces().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id))
      );
    };
    const loadingRow = (m: string | null) =>
      h_flex()
        .id(`machine-loading-${m ?? 'local'}`)
        .h(28)
        .flex_none()
        .px(collapsed ? 0 : 8)
        .items_center()
        .when(collapsed, (el) => el.justify_center())
        .text_size(12)
        .text_color(t['dim'] ?? '')
        .child(collapsed ? '…' : 'Loading…');
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      this.activeAt = rows.findIndex((r) => r.w.active);
      return rows.map(draw);
    }
    return [null, ...remote].flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = m === null ? undefined : this.reconnecting[m];
      const machine = this.remotes.find((k) => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === 'connected';
      const rebuilt = isRebuilt(machine) || Boolean(repair);
      const login = machine?.state === 'needs_login' ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const state = (machine?.state ?? 'asleep').replace(/_/gu, ' ');
      const icon = svg(`mods/workspace-chrome/${m ? 'server' : 'monitor'}.svg`)
        .size(13)
        .flex_none();
      const badge = div()
        .absolute()
        .right(-3)
        .bottom(-2)
        .size(6)
        .rounded(3)
        .border_1()
        .border_color(t['chrome'] ?? '')
        .bg((connected ? t['ansi2'] : t['dim']) ?? '');
      const head = h_flex()
        .id(`machine-${m ?? 'local'}`)
        .h(26)
        .flex_none()
        .px(collapsed ? 0 : 8)
        .gap(7)
        .items_center()
        .text_size(11)
        .text_color(t['dim'] ?? '')
        .when(collapsed, (el) =>
          el
            .mt(4)
            .w(RAIL_CELL)
            .justify_center()
            .rounded(6)
            .tooltip(
              login
                ? `${m} needs a login: run ${login}. Click for Copy.`
                : m
                  ? `${m} · ${connected ? 'connected' : state}`
                  : 'This computer',
            ),
        )
        .cursor_pointer()
        .hover((s) => s.bg(t['hover'] ?? ''))
        .on_click((_e, cx) => {
          if (collapsed && login) {
            run('app.settings', { section: 'machines' });
            return;
          }
          if (folded) this.folded.delete(m);
          else this.folded.add(m);
          localStorage.setItem('machines.folded', JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, (el) =>
          el.child(
            div()
              .id(`machine-logout-${m}`)
              .flex_none()
              .text_color(t['blocked'] ?? '')
              .tooltip('Agents stop when you disconnect. Click for the fix.')
              .on_click((_e, cx) => {
                cx.stop_propagation();
                openOverlay({ mod: 'machine-add', kind: 'dialog', width: 560 });
              })
              .child('⚠'),
          ),
        )
        .when(!collapsed, (el) => el.child(icon))
        .when(collapsed, (el) =>
          el.child(
            div()
              .relative()
              .flex_none()
              .child(icon)
              .when(Boolean(m), (el) => el.child(badge)),
          ),
        )
        .when(!collapsed, (el) =>
          el
            .child(
              div()
                .flex_1()
                .truncate()
                .child(m ?? 'This computer'),
            )
            .when(!connected && !rebuilt && !login, (el) =>
              el.child(div().flex_none().child(state)),
            )
            .when(rebuilt && machine !== undefined, (el) =>
              el.child(
                h_flex()
                  .flex_none()
                  .gap(3)
                  .items_center()
                  .child(
                    div()
                      .max_w(140)
                      .truncate()
                      .child(repair?.error || 'rebuilt ·'),
                  )
                  .child(
                    div()
                      .id(`machine-connect-${m}`)
                      .text_color((repair?.error ? t['blocked'] : t['muted']) ?? '')
                      .hover((s) => s.text_color(t['foreground'] ?? ''))
                      .tooltip(
                        repair?.error ||
                          'This machine was rebuilt or replaced. Click to connect to the new one.',
                      )
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        if (machine) this.reconnect(machine, cx);
                      })
                      .child(repair?.busy ? 'Connecting…' : 'Connect'),
                  ),
              ),
            )
            .when(connected, (el) =>
              el.child(
                div()
                  .id(`machine-add-${m ?? 'local'}`)
                  .flex_none()
                  .px(4)
                  .rounded(4)
                  .hover((s) => s.bg(t['hover'] ?? '').text_color(t['foreground'] ?? ''))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    run('space.new', { machine: m ?? '' });
                  })
                  .child('+'),
              ),
            )
            .child(
              div()
                .size(6)
                .rounded(3)
                .flex_none()
                .bg((connected ? t['ansi2'] : t['dim']) ?? ''),
            )
            .child(
              svg(`mods/workspace-chrome/chevron-${folded ? 'right' : 'down'}.svg`)
                .size(11)
                .flex_none(),
            ),
        );
      const empty = h_flex()
        .id(`machine-new-${m ?? 'local'}`)
        .h(28)
        .flex_none()
        .px(collapsed ? 0 : 8)
        .gap(7)
        .items_center()
        .rounded(7)
        .text_size(12)
        .text_color(t['dim'] ?? '')
        .hover((s) => s.bg(t['hover'] ?? '').text_color(t['foreground'] ?? ''))
        .on_click(() => run('space.new', { machine: m ?? '' }))
        .when(collapsed, (el) =>
          el
            .w(RAIL_CELL)
            .rounded(6)
            .justify_center()
            .tooltip(`New space on ${m ?? 'this computer'}`)
            .child(
              h_flex()
                .size(18)
                .rounded(5)
                .border_1()
                .border_color(t['dim'] ?? '')
                .items_center()
                .justify_center()
                .child(svg('mods/workspace-chrome/plus.svg').size(10)),
            ),
        )
        .when(!collapsed, (el) =>
          el.child(svg('mods/workspace-chrome/plus.svg').size(12)).child('New space there'),
        );
      if (!collapsed && rebuilt) {
        before += 1;
        return [head];
      }
      const cell = collapsed ? railCell : (el: Element) => el;
      const guidance =
        !collapsed && login
          ? [
              v_flex()
                .px(8)
                .pb(6)
                .gap(3)
                .flex_none()
                .child(
                  div()
                    .text_size(11)
                    .text_color(t['blocked'] ?? '')
                    .child('needs a login: run'),
                )
                .child(
                  h_flex()
                    .gap(5)
                    .items_center()
                    .child(
                      div()
                        .flex_1()
                        .min_w(0)
                        .truncate()
                        .tooltip(login)
                        .text_size(11)
                        .text_color(t['muted'] ?? '')
                        .child(login),
                    )
                    .child(
                      div()
                        .id(`machine-login-copy-${m}`)
                        .flex_none()
                        .px(5)
                        .py(2)
                        .rounded(4)
                        .text_size(11)
                        .text_color(t['foreground'] ?? '')
                        .bg(t['raised'] ?? '')
                        .cursor_pointer()
                        .hover((s) => s.bg(t['hover'] ?? ''))
                        .on_click((_e, cx) => {
                          cx.stop_propagation();
                          cx.write_to_clipboard(login);
                          this.copiedLogin = login;
                          cx.notify();
                        })
                        .child(this.copiedLogin === login ? 'Copied' : 'Copy'),
                    ),
                ),
            ]
          : [];
      const body = folded
        ? []
        : mine.length
          ? mine.map(draw)
          : [loading(m) ? loadingRow(m) : cell(empty)];
      const items = [cell(head), ...guidance, ...body];
      const first = folded ? -1 : mine.findIndex((r) => r.w.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what is unusual, after the name: "herdr · spike ↑2 ↓1".
  private gitTail(g: GitInfo, tree: Tree, name: string, t: Theme): Element {
    const text = gitWhere(g, tree, name);
    return h_flex()
      .flex_auto()
      .min_w(text ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t['dim'] ?? '')
      .when(Boolean(text), (el) => el.child(div().min_w(0).truncate().child(text)))
      .when(g.ahead > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_color(t['ansi2'] ?? '')
            .child(`↑${g.ahead}`),
        ),
      )
      .when(g.behind > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_color(t['ansi1'] ?? '')
            .child(`↓${g.behind}`),
        ),
      );
  }

  private statusDot(status: string | null | undefined, t: Theme): Element {
    return status === 'working' || status === 'blocked' || status === 'done'
      ? div().flex_none().size(7).rounded(4).bg(tone(t, status))
      : div();
  }

  // One session: its line, then (with more than one tab, unfolded) one row per tab.
  private row(r: Row, t: Theme): Element {
    const { w, tree } = r;
    const tabs = (w.tabs ?? []).filter((tab) => !tab.settled || tab.active);
    const single = tabs.length <= 1;
    const shut = !single && this.shut.has(w.id);
    const head = this.head(r, t, tabs, single, shut);
    if (single || shut) return head;
    const indent = tree ? 52 : 30;
    return v_flex()
      .flex_none()
      .child(head)
      .children(
        tabs.map((tab) => {
          const on = w.active && tab.active;
          return h_flex()
            .id(`session-tab-${tab.id}`)
            .h(26)
            .ml(indent)
            .px(8)
            .gap(8)
            .flex_none()
            .items_center()
            .rounded(7)
            .text_size(12.5)
            .text_color((on ? t['foreground'] : t['muted']) ?? '')
            .when(on, (el) => el.bg(t['selected'] ?? ''))
            .when(!on, (el) => el.hover((s) => s.bg(t['hover'] ?? '')))
            .on_click(() => {
              run('space.select', { id: w.id });
              run('tab.select', { id: tab.id });
            })
            .child(div().flex_1().min_w(0).truncate().child(tabLabel(tab, this.ps)))
            .child(this.statusDot(tab.status, t));
        }),
      );
  }

  private head(
    { w, i, g, tree }: Row,
    t: Theme,
    tabs: ReadonlyArray<TabInfo>,
    single: boolean,
    shut: boolean,
  ): Element {
    const on = w.active && single;
    const only = single ? tabs[0] : undefined;
    const hint = only ? tabHint(only, this.ps) : '';
    const status = single ? only?.status : shut ? w.status : null;
    const hovered = this.hovered === w.id;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex((s) => s.id === this.pressed);
    const colors = (shared('space.colors') ?? {}) as Record<string, string>;
    const color = colors[w.id] ?? 'ansi6';
    const fill = color.startsWith('#') ? color : (MARK[color] ?? t[color] ?? '');
    const stopDrag = () => {
      this.pressed = null;
      this.over = null;
    };
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight(tree))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t['selected'] ?? ''))
      .when(!on, (el) => el.hover((s) => s.bg(t['hover'] ?? '')))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) =>
        el.child(
          div()
            .absolute()
            .left(0)
            .right(0)
            .h(2)
            .bg(t['accent'] ?? '')
            .when(fromIndex < i, (line) => line.bottom(0))
            .when(fromIndex > i, (line) => line.top(0)),
        ),
      )
      .on_mouse_down('left', () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find((s) => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up('left', (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        stopDrag();
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex((s) => s.id === w.id);
          if (index !== -1) run('space.move', { id: from, index: index + 1 });
        } else if (from === w.id) run('space.select', { id: w.id });
        cx.notify();
      })
      .on_mouse_down('right', () => this.menu(w))
      .on_hover((over, cx) => {
        const next = over ? w.id : this.hovered === w.id ? null : this.hovered;
        if (next !== this.hovered) {
          this.hovered = next;
          cx.notify();
        }
      })
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), (el) =>
            el.pl(22).child(
              svg('mods/workspace-chrome/branch.svg')
                .size(13)
                .flex_none()
                .text_color(t['dim'] ?? ''),
            ),
          )
          .when(!tree, (el) =>
            el.child(
              h_flex()
                .size(18)
                .flex_none()
                .rounded(5)
                .bg(fill)
                .items_center()
                .justify_center()
                .text_size(10.5)
                .font_bold()
                .text_color('#ffffff')
                .child(spaceAvatar(w.name)),
            ),
          )
          .child(
            div()
              .flex_initial()
              .min_w(SIDE_MIN)
              .truncate()
              .text_color(t['foreground'] ?? '')
              .when(!single, (el) => el.font_semibold())
              .child(w.name),
          )
          .when(Boolean(hint), (el) =>
            el.child(
              div()
                .flex_initial()
                .min_w(0)
                .truncate()
                .text_size(11.5)
                .text_color(t['muted'] ?? '')
                .child(hint),
            ),
          )
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          .child(this.statusDot(status, t))
          .when(hovered, (el) =>
            el.child(
              div()
                .id(`session-add-${w.id}`)
                .flex_none()
                .size(18)
                .rounded(4)
                .flex()
                .items_center()
                .justify_center()
                .text_color(t['dim'] ?? '')
                .hover((s) => s.bg(t['hover'] ?? '').text_color(t['foreground'] ?? ''))
                .tooltip('New tab in this session')
                .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
                .on_mouse_up('left', (_e, cx) => {
                  cx.stop_propagation();
                  stopDrag();
                  run('tab.new', { space: w.id });
                  cx.notify();
                })
                .child(svg('mods/workspace-chrome/plus.svg').size(11)),
            ),
          )
          .when(!single, (el) =>
            el.child(
              div()
                .id(`session-fold-${w.id}`)
                .flex_none()
                .size(16)
                .flex()
                .items_center()
                .justify_center()
                .text_color(t['dim'] ?? '')
                .hover((s) => s.text_color(t['foreground'] ?? ''))
                .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
                .on_mouse_up('left', (_e, cx) => {
                  cx.stop_propagation();
                  stopDrag();
                  if (shut) this.shut.delete(w.id);
                  else this.shut.add(w.id);
                  localStorage.setItem('sessions.folded', JSON.stringify([...this.shut]));
                  cx.notify();
                })
                .child(
                  svg(`mods/workspace-chrome/chevron-${shut ? 'right' : 'down'}.svg`).size(11),
                ),
            ),
          ),
      );
  }

  private compact({ w, i }: Row, t: Theme): Element {
    return railCell(
      h_flex()
        .id(`space-${w.id}`)
        .relative()
        .w(RAIL_CELL)
        .h(26)
        .rounded(6)
        .justify_center()
        .items_center()
        .when(w.active, (el) => el.bg(t['selected'] ?? ''))
        .when(!w.active, (el) => el.hover((s) => s.bg(t['hover'] ?? '')))
        .on_click(() => run('space.select', { id: w.id }))
        .child(
          div()
            .text_color((w.active ? t['foreground'] : t['muted']) ?? '')
            .child(String(i + 1)),
        )
        .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))),
    );
  }

  override render(): Element {
    const t = theme();
    this.ps = panes(); // read once per draw: each read copies every pane
    const collapsed = narrow();
    const sp = spaces();
    const { colors, changed } = assignColors(
      sp,
      (shared('space.colors') ?? {}) as Record<string, string>,
      PALETTE,
    );
    if (changed) setShared('space.colors', colors);
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes.
    const active = sp.find((s) => s.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll?.scroll_to_item(this.activeAt);
    }
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t['chrome'] ?? '')
      .text_size(13)
      .child(
        h_flex()
          .h(31)
          .pl(16)
          .pr(10)
          .items_center()
          .justify_between()
          .text_size(11.5)
          .text_color(t['dim'] ?? '')
          .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
          .when(!collapsed, (el) => el.child('Sessions'))
          .child(
            div()
              .id('space-new')
              .size(26)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .hover((s) => s.bg(t['hover'] ?? '').text_color(t['foreground'] ?? ''))
              .on_click(() => run('space.new'))
              .child(svg('mods/workspace-chrome/plus.svg').size(14)),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .px(collapsed ? 0 : 8)
          .pb(14)
          .overflow_y_scrollbar()
          .mode('always')
          .when(this.scroll !== undefined, (el) =>
            this.scroll ? el.track_scroll(this.scroll) : el,
          )
          // A block above growing, or the window resizing, shrinks the list: keep the active
          // space in view.
          .on_size_change((_size, cx) => {
            if (this.activeAt < 0) return;
            this.scroll?.scroll_to_item(this.activeAt);
            cx.notify();
          })
          .on_mouse_up('left', (_e, cx) => {
            this.pressed = null;
            cx.notify();
          })
          .children(list),
      );
  }
}
