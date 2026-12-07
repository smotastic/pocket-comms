// First: the web APIs the Herdr engine lacks, before Effect's modules load (ADR 0027).
import './platform.js';
import type { Missions } from '@pocket-comms/comms-contract';
import { type AsyncContext, type Context, div, type Task, View } from 'gpui-kit';
import { h_flex, InputState, TextareaState, v_flex } from 'gpui-base';
import { agents, checking, props, run, window as appWindow } from 'herdr';
import { heroOf } from './hero-model.js';
import { heroView } from './ui/hero.js';
import { gradientBar, neonSign, scanlines, Sizes } from './ui/neon.js';
import {
  type BrainstormView,
  decisionFor,
  emptyBrainstorm,
  foldEntries,
  rowsOf,
} from './brainstorm-model.js';
import { type Comms, type Lane, makeComms, type Proposal } from './comms.js';
import { herdrFetchOf } from './herdr-fetch.js';
import { type OpenIssue, planetRows } from './missions-model.js';
import { CALL_TIMEOUT_MS, misunderstood, type Notice, type Outcome, timedOut } from './notice.js';
import { IDLE_MS, nextTick } from './poll.js';
import { NEON } from './theme.js';
import { brainstormTab } from './ui/brainstorm-tab.js';
import { issueKey, missionsTab } from './ui/missions-tab.js';
import { button, label, noticeLine } from './ui/parts.js';

type Tab = 'brainstorm' | 'missions';

/** The address a check renders with: it reads nothing, but draws the whole column. */
const CHECK_SERVER = 'https://comms.invalid';

/** A string prop of the layout's block, trimmed; none when it is missing or blank. */
const propOf = (given: unknown, name: string): string | undefined => {
  if (typeof given !== 'object' || given === null || !(name in given)) return undefined;
  const value: unknown = Reflect.get(given, name);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

/** The instance's address (spec 057, requirement 2). */
const serverOf = (given: unknown) => propOf(given, 'server')?.replace(/\/+$/u, '');

/** The layout's props: the local access token, for an instance without Tailscale. */
const tokenOf = (given: unknown) => propOf(given, 'token');

/** The layout block that shows the column, which the Hide button and the palette toggle. */
export const BLOCK = 'comms';

/** Pocket Comms in the Herdr app (spec 057): the brainstorm and the missions. */
export default class PocketComms extends View {
  private tab: Tab = 'brainstorm';
  private server: string | undefined;
  private comms: Comms | undefined;
  private input: InputState | undefined;
  private closed = false;
  private timer: Task | undefined;
  /** The last failed read, shown above the tabs until a read works again. */
  private notice: Notice | undefined;
  /** The failed actions, by the row they belong to. */
  private readonly notices = new Map<string, Notice>();

  private notSetUp: string | undefined;
  private answering = false;
  private brainstorm: BrainstormView = emptyBrainstorm;
  private confirmingReset = false;

  private missions: typeof Missions.Type | undefined;
  private missionsReadAt = 0;
  private planets: ReadonlyArray<string> | undefined;
  /** The planets shown open, with their issues under them. */
  private readonly open = new Set<string>();
  private readonly issues = new Map<string, ReadonlyArray<OpenIssue> | string>();
  /** What is typed in the input, kept from its change events as Herdr's own prompt does. */
  private text = '';
  /** The hero (props.mode "hero") draws the sidebar's Relay Station; the column is the rest. */
  private hero = false;
  private readonly sizes = new Sizes();
  /** The rows whose action is on its way. */
  private readonly busy = new Set<string>();
  /** The issue whose start panel is open, and its notes. */
  private startKey: string | undefined;
  private notes: TextareaState | undefined;

  override init(_props: unknown, cx: AsyncContext) {
    // The hero reads only Herdr's live agents: no server, no reads.
    this.hero = propOf(props(), 'mode') === 'hero';
    if (this.hero) return;
    this.server = serverOf(props()) ?? (checking() ? CHECK_SERVER : undefined);
    if (this.server === undefined) return;
    this.input = InputState.new({ placeholder: 'Tell Pi an idea…' });
    this.input.on('change', () => {
      this.text = this.input?.value() ?? '';
    });
    this.input.on('submit', (_event, cx) => this.send(cx));
    // A check loads and renders the view once; it reads nothing.
    if (checking()) return;
    this.comms = makeComms(this.server, herdrFetchOf(globalThis), tokenOf(props()));
    this.tick(cx, true);
  }

  override async close() {
    this.closed = true;
    this.timer?.cancel();
    this.input?.release();
    this.notes?.release();
    await this.comms?.dispose();
  }

  /** Reads (when asked), then sets the next tick; a read that throws does not stop the ticks. */
  private tick(cx: AsyncContext, read: boolean) {
    if (this.closed) return;
    cx.spawn(async (cx) => {
      try {
        if (read) await this.read();
      } catch (error) {
        this.notice = { kind: 'refused', text: misunderstood(error) };
      }
      if (this.closed) return;
      cx.notify();
      const next = nextTick({ visible: appWindow()?.visible ?? false, answering: this.answering });
      this.timer = cx.timer.after(next.delay, (cx) => this.tick(cx, next.read));
    });
  }

  private async read() {
    const comms = this.comms;
    if (comms === undefined || this.closed) return;
    let notice: Notice | undefined;
    const settle = <A>(outcome: Outcome<A>): A | undefined => {
      if (outcome.ok) return outcome.value;
      notice ??= outcome.notice;
      return undefined;
    };
    const state = settle(await comms.brainstormState());
    if (state !== undefined) {
      this.notSetUp = state._tag === 'NotSetUp' ? state.reason : undefined;
      this.answering = state._tag === 'Ready' && state.answering;
      const entries = settle(await comms.brainstormEntries(this.brainstorm.after));
      if (entries !== undefined) this.brainstorm = foldEntries(this.brainstorm, entries);
    }
    if (Date.now() - this.missionsReadAt >= IDLE_MS) {
      this.missionsReadAt = Date.now();
      const missions = settle(await comms.missions());
      if (missions !== undefined) this.missions = missions;
      const planets = settle(await comms.planets());
      if (planets !== undefined) this.planets = planets.planets.map((planet) => planet.name);
      for (const planet of this.open) await this.readIssues(comms, planet);
    }
    // Set once, after the read, so a failure that lasts does not blink.
    this.notice = notice;
  }

  /** Runs an action, keeps its failure on its row, and reads again. */
  private act<A>(
    cx: Context,
    key: string,
    action: (comms: Comms) => Promise<Outcome<A>>,
    after: (outcome: Outcome<A>, comms: Comms) => Promise<void> | void = () => undefined,
  ) {
    const comms = this.comms;
    // One action per row at a time: a second click while the first runs does nothing.
    if (comms === undefined || this.busy.has(key)) return;
    this.busy.add(key);
    this.notices.delete(key);
    // Show at once that the action is on its way.
    cx.notify();
    const server = this.server ?? '';
    cx.spawn(async (cx) => {
      // A call with no answer in time ends as a timeout, by Herdr's timer (Effect's would throw).
      let timer: Task | undefined;
      const late = new Promise<Outcome<A>>((resolve) => {
        timer = cx.timer.after(CALL_TIMEOUT_MS, () =>
          resolve({ ok: false, notice: timedOut(server) }),
        );
      });
      try {
        const outcome = await Promise.race([action(comms), late]);
        if (!outcome.ok) this.notices.set(key, outcome.notice);
        await after(outcome, comms);
        await this.read();
      } catch (error) {
        this.notices.set(key, { kind: 'refused', text: misunderstood(error) });
        await after({ ok: false, notice: { kind: 'refused', text: misunderstood(error) } }, comms);
      } finally {
        timer?.cancel();
        this.busy.delete(key);
        cx.notify();
      }
    });
  }

  private send(cx: Context) {
    const input = this.input;
    const text = (input?.value() || this.text).trim();
    if (input === undefined || text === '' || this.answering) return;
    input.set_value('');
    this.text = '';
    this.answering = true;
    this.act(
      cx,
      'send',
      (comms) => comms.send(text),
      // A message that did not go keeps its text, to send again; Pi is not answering it.
      (outcome) => {
        if (outcome.ok) return;
        this.answering = false;
        // A message that timed out may still reach Pi: do not offer it again as if it did not.
        if (outcome.notice.kind !== 'timeout' && input.value() === '') {
          input.set_value(text);
          this.text = text;
        }
      },
    );
  }

  private decide(cx: Context, proposal: Proposal, choice: 'accept' | 'send' | 'discard') {
    this.act(cx, proposal.id, (comms) => comms.decide(proposal.id, decisionFor(proposal, choice)));
  }

  private reset(cx: Context) {
    this.confirmingReset = false;
    this.brainstorm = emptyBrainstorm;
    this.act(cx, 'send', (comms) => comms.reset());
  }

  /** Reads a planet's open issues into the column. */
  private async readIssues(comms: Comms, planet: string) {
    const outcome = await comms.issues(planet);
    if (!outcome.ok) this.issues.set(planet, outcome.notice.text);
    else if (outcome.value._tag === 'Listed') {
      this.issues.set(
        planet,
        outcome.value.issues.map((issue) => ({
          number: issue.number,
          title: issue.title,
          branch: issue.branch,
        })),
      );
    } else this.issues.set(planet, `${planet} has no Gitea repository the app can read.`);
  }

  /** Opens a planet and reads its open issues, or collapses it. */
  private togglePlanet(cx: Context, planet: string) {
    const comms = this.comms;
    if (this.open.delete(planet)) {
      cx.notify();
      return;
    }
    this.open.add(planet);
    cx.notify();
    if (comms === undefined) return;
    cx.spawn(async (cx) => {
      await this.readIssues(comms, planet);
      cx.notify();
    });
  }

  /** Opens the start panel of an issue, or closes it; one panel is open at a time. */
  private toggleStart(cx: Context, planet: string, number: number) {
    const key = issueKey(planet, number);
    this.notes?.release();
    this.notes = undefined;
    if (this.startKey === key) {
      this.startKey = undefined;
    } else {
      this.startKey = key;
      this.notes = TextareaState.new({ placeholder: 'Notes for the agent…', rows: 3 });
    }
    cx.notify();
  }

  /** After an action that worked: close the panel and read the planet's issues and the missions. */
  private started = async (
    planet: string,
    number: number,
    outcome: Outcome<unknown>,
    comms: Comms,
  ) => {
    if (!outcome.ok) return;
    this.missionsReadAt = 0;
    // Only this issue's panel: the owner may have opened another one meanwhile.
    if (this.startKey === issueKey(planet, number)) {
      this.notes?.release();
      this.notes = undefined;
      this.startKey = undefined;
    }
    await this.readIssues(comms, planet);
  };

  /** Starts Claude on the issue now, with the notes (spec 059, requirement 9). */
  private startNow(cx: Context, planet: string, number: number, branch: string) {
    const notes = this.notes?.value() ?? '';
    this.act(
      cx,
      issueKey(planet, number),
      (comms) => comms.implement(planet, number, branch, notes),
      (outcome, comms) => this.started(planet, number, outcome, comms),
    );
  }

  /** Queues the issue as a mission in the lane; notes do not go with it (requirement 10). */
  private sendOnMission(cx: Context, planet: string, number: number, lane: Lane) {
    this.act(
      cx,
      issueKey(planet, number),
      (comms) => comms.sendOnMission(planet, number, lane),
      (outcome, comms) => this.started(planet, number, outcome, comms),
    );
  }

  /** Hides the column; the palette's "Show or hide Pocket Comms" brings it back. */
  private hide() {
    run('layout.hide', { id: propOf(props(), 'block') ?? BLOCK });
  }

  private tabButton(tab: Tab, text: string) {
    const selected = this.tab === tab;
    return div()
      .id(`tab-${tab}`)
      .px(10)
      .py(6)
      .text_size(12)
      .font_bold()
      .cursor_pointer()
      .text_color(selected ? NEON.link : NEON.muted)
      .when(selected, (el) => el.border_b_1().border_color(NEON.link))
      .on_click((_event, cx) => {
        this.tab = tab;
        cx.notify();
      })
      .child(text.toUpperCase());
  }

  override render() {
    if (this.hero) return heroView(heroOf(agents().map((agent) => agent.status)));
    const root = v_flex().size_full().relative().bg(NEON.veil).text_color(NEON.text);
    if (this.server === undefined || this.input === undefined) {
      return root
        .p(12)
        .gap(6)
        .child(label('Pocket Comms'))
        .child(
          noticeLine({
            kind: 'refused',
            text: 'The layout gives no server address: set the "server" prop of this block.',
          }),
        );
    }
    const input = this.input;
    const bar = h_flex()
      .relative()
      .px(8)
      .gap(4)
      .items_center()
      .border_b_1()
      .border_color(NEON.border)
      .children(gradientBar(this.sizes.get('bar')))
      .child(neonSign('POCKET COMMS'))
      .child(this.tabButton('brainstorm', 'Brainstorm'))
      .child(this.tabButton('missions', 'Missions'))
      .child(div().flex_1())
      .child(button('hide', 'Hide', 'quiet', () => this.hide()));
    return (
      this.sizes
        .track('column', root)
        // Under everything, so the lines show on the night and never catch a click.
        .children(scanlines(this.sizes.get('column')))
        .child(this.sizes.track('bar', bar))
        .when(this.notice !== undefined, (el) =>
          el.child(
            div()
              .p(8)
              .child(noticeLine(this.notice ?? { kind: 'refused', text: '' })),
          ),
        )
        .when(this.tab === 'brainstorm', (el) =>
          el.child(
            brainstormTab({
              notSetUp: this.notSetUp,
              answering: this.answering,
              rows: rowsOf(this.brainstorm),
              input,
              confirmingReset: this.confirmingReset,
              notices: this.notices,
              send: (cx) => this.send(cx),
              decide: (proposal, choice, cx) => this.decide(cx, proposal, choice),
              askReset: (asking, cx) => {
                this.confirmingReset = asking;
                cx.notify();
              },
              reset: (cx) => this.reset(cx),
              sizes: this.sizes,
            }),
          ),
        )
        .when(this.tab === 'missions', (el) =>
          el.child(
            missionsTab({
              planets:
                this.planets === undefined
                  ? undefined
                  : planetRows({
                      planets: this.planets,
                      open: this.open,
                      issues: this.issues,
                      missions: this.missions,
                    }),
              notices: this.notices,
              togglePlanet: (planet, cx) => this.togglePlanet(cx, planet),
              startKey: this.startKey,
              notes: this.notes,
              toggleStart: (planet, number, cx) => this.toggleStart(cx, planet, number),
              startNow: (planet, number, branch, cx) => this.startNow(cx, planet, number, branch),
              send: (planet, number, lane, cx) => this.sendOnMission(cx, planet, number, lane),
              sizes: this.sizes,
            }),
          ),
        )
    );
  }
}
