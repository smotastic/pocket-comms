// First: the web APIs the Herdr engine lacks, before Effect's modules load (ADR 0027).
import './platform.js';
import type { Missions } from '@pocket-comms/comms-contract';
import { type AsyncContext, type Context, div, image, type Task, View } from 'gpui-kit';
import { h_flex, InputState, TextareaState, v_flex } from 'gpui-base';
import {
  agents,
  appHome,
  checking,
  closeOverlay,
  focused,
  layout,
  openOverlay,
  props,
  readTextFile,
  run,
  window as appWindow,
  shared,
  spaces,
  terminals,
  writeTextFile,
} from 'herdr';
import { type Scene, SCENES, sceneOf, withScene } from './scenes.js';
import { mergeKeys } from './keys-merge.js';
import {
  appendOlder,
  chooseKind,
  type Kind,
  type LogEntry,
  type LogFilter,
  queryOf,
} from './logbook-model.js';
import { controlOf, type MissionAction } from './mission-control-model.js';
import { agentsOf, missionsOf } from './planet-model.js';
import { planetDialog } from './ui/planet-dialog.js';
import type {
  CurrentWork,
  ModelSettings,
  Overview,
  Preflight,
  TaskCreated,
} from '@pocket-comms/comms-contract';
import {
  type AgentChoice,
  branchOf,
  canCreate,
  EMPTY_FORM,
  modelOptions,
  type NewTaskForm,
  placeFields,
  requestOf,
  resultLines,
  spaceFor,
  whatHappens,
  withAgent,
  withBranch,
  withTask,
} from './new-task-model.js';
import { taskDialog } from './ui/task-dialog.js';
import { controlTab } from './ui/control-tab.js';
import { logTab } from './ui/log-tab.js';
import { heroOf } from './hero-model.js';
import {
  answered,
  cardOf,
  commsRefOf,
  EMPTY_WORK,
  FOCUS_MS,
  focusOn,
  needsAsk,
  type WorkState,
} from './current-work-model.js';
import { currentWorkView } from './ui/current-work.js';
import { heroView } from './ui/hero.js';
import { gradientBar, neonSign, scanlines, Sizes } from './ui/neon.js';
import {
  type BrainstormView,
  decisionFor,
  emptyBrainstorm,
  foldEntries,
  rowsOf,
} from './brainstorm-model.js';
import { type Comms, type Lane, makeComms, type Mission, type Proposal } from './comms.js';
import { herdrFetchOf } from './herdr-fetch.js';
import { type OpenIssue, planetRows } from './missions-model.js';
import { CALL_TIMEOUT_MS, misunderstood, type Notice, type Outcome, timedOut } from './notice.js';
import { IDLE_MS, nextTick } from './poll.js';
import { NEON } from './theme.js';
import { brainstormTab } from './ui/brainstorm-tab.js';
import { issueKey, type MissionsScreen, missionsTab } from './ui/missions-tab.js';
import { button, label, noticeLine } from './ui/parts.js';

type Tab = 'brainstorm' | 'planets' | 'missions' | 'log';

/** The layout the mod ships, and where the mod keeps the chosen scene. */
const LAYOUT = 'pocket-comms';
const SCENE_KEY = 'pocket-comms.scene';

/** How often the PLANETS tab reads each planet's preflight; the server reuses one for 60 s. */
const PREFLIGHT_MS = 60_000;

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
  /** The sidebar's Current work card (props.mode "work", spec 068); none in the other modes. */
  private work: WorkState | undefined;
  private readonly sizes = new Sizes();
  /** The Mission Control action waiting for the owner's confirmation. */
  private confirming: { mission: string; action: MissionAction } | undefined;
  /** The logbook as the LOG tab shows it. */
  private log: ReadonlyArray<LogEntry> | undefined;
  private logNext: number | undefined;
  private logSetUp = true;
  private logNotice: Notice | undefined;
  private logFilter: LogFilter = { kind: undefined, planet: undefined };
  private logReadAt = 0;
  /** The planet this view shows as a dialog (props.mode "planet"), else none. */
  private planetMode: string | undefined;
  /** Each planet's preflight result for the PLANETS badges, read once a minute. */
  private readonly preflights = new Map<string, 'go' | 'no-go'>();
  private preflightsReadAt = 0;
  /** The dialog's planet: its whole preflight and the agents overview. */
  private preflight: typeof Preflight.Type | undefined;
  private overview: typeof Overview.Type | undefined;
  /** The scene row under the header is open. */
  private scenesOpen = false;
  /** The rows whose action is on its way. */
  private readonly busy = new Set<string>();
  /** The issue whose start panel is open, and its notes. */
  private startKey: string | undefined;
  private notes: TextareaState | undefined;
  /** The planet this view shows a New task dialog for (props.mode "task", spec 065), else none. */
  private taskMode: string | undefined;
  private taskForm: NewTaskForm = EMPTY_FORM;
  private taskInput: TextareaState | undefined;
  private branchInput: InputState | undefined;
  private modelSettings: typeof ModelSettings.Type | undefined;
  private taskFields: Readonly<Record<string, string>> = {};
  private created: typeof TaskCreated.Type | undefined;
  /** The model choices could not be read: Default is all the dialog offers. */
  private modelsFailed = false;
  private goNotice: string | undefined;

  override init(_props: unknown, cx: AsyncContext) {
    // The hero reads only Herdr's live agents: no server, no reads.
    this.hero = propOf(props(), 'mode') === 'hero';
    if (this.hero) return;
    this.server = serverOf(props()) ?? (checking() ? CHECK_SERVER : undefined);
    if (propOf(props(), 'mode') === 'work') {
      this.work = EMPTY_WORK;
      if (this.server === undefined || checking()) return;
      this.comms = makeComms(this.server, herdrFetchOf(globalThis), tokenOf(props()));
      this.lookWork(cx);
      this.timer = cx.timer.every(FOCUS_MS, (cx) => this.lookWork(cx));
      return;
    }
    const planet = propOf(props(), 'planet');
    if (propOf(props(), 'mode') === 'planet' && planet !== undefined) this.planetMode = planet;
    if (this.server === undefined) return;
    if (propOf(props(), 'mode') === 'task' && planet !== undefined) {
      this.initTask(planet, cx);
      return;
    }
    this.input = InputState.new({ placeholder: 'Tell Pi an idea…' });
    this.input.on('change', () => {
      this.text = this.input?.value() ?? '';
    });
    this.input.on('submit', (_event, cx) => this.send(cx));
    // A check loads and renders the view once; it reads nothing.
    if (checking()) return;
    this.comms = makeComms(this.server, herdrFetchOf(globalThis), tokenOf(props()));
    this.tick(cx, true);
    // The column, not a planet dialog, adds the key once and brings back the kept scene.
    if (this.planetMode === undefined) {
      this.keepScene();
      cx.spawn(async () => {
        await this.mergeKey();
      });
    }
  }

  override async close() {
    this.closed = true;
    this.timer?.cancel();
    this.input?.release();
    this.notes?.release();
    this.taskInput?.release();
    this.branchInput?.release();
    await this.comms?.dispose();
  }

  /**
   * The New task dialog: the task and branch fields, and the model choices read once. The branch
   * follows the task until the owner types in it (requirement 4).
   */
  private initTask(planet: string, cx: AsyncContext) {
    this.taskMode = planet;
    const task = TextareaState.new({
      placeholder: 'What should be done? The first line becomes the title.',
      rows: 5,
    });
    task.set_auto_grow(5, 14);
    const branch = InputState.new({ placeholder: 'Made from the task' });
    task.on('change', (_event, cx) => {
      this.taskForm = withTask(this.taskForm, task.value());
      this.edited('task');
      if (this.taskForm.branch === undefined) branch.set_value(branchOf(this.taskForm));
      cx.notify();
    });
    branch.on('change', (_event, cx) => {
      const value = branch.value();
      // The branch set from the task is not the owner's edit.
      if (this.taskForm.branch === undefined && value === branchOf(this.taskForm)) return;
      this.taskForm = withBranch(this.taskForm, value);
      this.edited('branch');
      cx.notify();
    });
    this.taskInput = task;
    this.branchInput = branch;
    if (checking()) return;
    task.focus();
    const comms = makeComms(this.server ?? '', herdrFetchOf(globalThis), tokenOf(props()));
    this.comms = comms;
    cx.spawn(async (cx) => {
      const outcome = await comms.models();
      if (outcome.ok) this.modelSettings = outcome.value;
      else this.modelsFailed = true;
      cx.notify();
    });
  }

  /** An edited field drops its refusal, and the failure above the fields goes with it. */
  private edited(...names: ReadonlyArray<string>) {
    const fields = { ...this.taskFields };
    for (const name of names) delete fields[name];
    this.taskFields = fields;
    this.notices.delete('task');
  }

  /** Opens a planet's New task dialog over the window (spec 065, requirements 1 and 2). */
  private openTask(planet: string) {
    const token = tokenOf(props());
    openOverlay({
      mod: 'pocket-comms',
      kind: 'dialog',
      width: 560,
      height: 0.8,
      props: {
        mode: 'task',
        planet,
        server: this.server,
        ...(token === undefined ? {} : { token }),
      },
    });
  }

  /** Closes the dialog this view is, if it is one. */
  private closeSelf() {
    const overlay = propOf(props(), 'overlay');
    if (overlay !== undefined) closeOverlay(overlay);
  }

  /** Sends the new task once; a refused field shows under it, the typed text stays. */
  private createTask(cx: Context) {
    const planet = this.taskMode;
    if (planet === undefined || !canCreate(this.taskForm)) return;
    const request = requestOf(planet, this.taskForm);
    this.taskFields = {};
    this.act(
      cx,
      'task',
      (comms) => comms.createTask(request),
      (outcome) => {
        if (outcome.ok) this.created = outcome.value;
        else this.taskFields = outcome.fields ?? {};
      },
    );
  }

  /** Shows the new task's space in Herdr and closes the dialog; Herdr never moves by itself. */
  private goToTask(cx: Context) {
    const created = this.created;
    if (created === undefined) return;
    const id = spaceFor(spaces(), created);
    if (id === undefined) {
      this.goNotice =
        'The new space is not in this Herdr window yet; it shows in the sidebar soon.';
      cx.notify();
      return;
    }
    run('space.select', { id });
    this.closeSelf();
  }

  private renderTask(planet: string) {
    const task = this.taskInput;
    const branch = this.branchInput;
    if (task === undefined || branch === undefined) return div();
    // A refused field shows under its field; the failure above the fields names only the rest.
    const placed = placeFields(this.taskFields);
    const failed = this.notices.get('task');
    const notice =
      failed === undefined || Object.keys(this.taskFields).length === 0
        ? failed
        : placed.rest.length === 0
          ? undefined
          : { kind: failed.kind, text: placed.rest.join(' ') };
    return taskDialog({
      planet,
      form: this.taskForm,
      task,
      branch,
      models: modelOptions(this.modelSettings, this.taskForm.agent),
      whatHappens: whatHappens(planet, this.taskForm, this.modelSettings),
      canCreate: canCreate(this.taskForm),
      creating: this.busy.has('task'),
      notice,
      fields: placed.shown,
      modelsFailed: this.modelsFailed,
      result: this.created === undefined ? undefined : resultLines(this.created),
      goNotice: this.goNotice,
      chooseAgent: (agent: AgentChoice, cx) => {
        this.taskForm = withAgent(this.taskForm, agent);
        this.edited('agent', 'model');
        cx.notify();
      },
      chooseModel: (model, cx) => {
        this.taskForm = { ...this.taskForm, model };
        this.edited('model');
        cx.notify();
      },
      create: (cx) => this.createTask(cx),
      goToIt: (cx) => this.goToTask(cx),
      close: () => this.closeSelf(),
    });
  }

  /**
   * The Current work card follows the focused terminal: it asks Pocket Comms at once when the
   * focus moves to another agent, and every 30 seconds (spec 068, requirement 14).
   */
  private lookWork(cx: AsyncContext) {
    const comms = this.comms;
    const state = this.work;
    if (comms === undefined || state === undefined || this.closed) return;
    if (!(appWindow()?.visible ?? false)) return;
    const agent = focused()?.agent ?? undefined;
    const now = Date.now();
    if (agent === state.agent && !needsAsk(state, agent, now)) return;
    this.work = focusOn(state, agent, now);
    cx.notify();
    if (agent === undefined) return;
    const server = this.server ?? '';
    cx.spawn(async (cx) => {
      let timer: Task | undefined;
      const late = new Promise<Outcome<typeof CurrentWork.Type>>((resolve) => {
        timer = cx.timer.after(CALL_TIMEOUT_MS, () =>
          resolve({ ok: false, notice: timedOut(server) }),
        );
      });
      let outcome: Outcome<typeof CurrentWork.Type>;
      try {
        outcome = await Promise.race([comms.currentWork(commsRefOf(agent)), late]);
      } catch (error) {
        outcome = { ok: false, notice: { kind: 'refused', text: misunderstood(error) } };
      } finally {
        timer?.cancel();
      }
      if (this.closed || this.work === undefined) return;
      this.work = answered(this.work, agent, outcome, Date.now());
      cx.notify();
    });
  }

  /** The focused agent's name: its terminal's name, else its space's. */
  private agentName(address: string | undefined) {
    if (address === undefined) return undefined;
    const name = terminals().find((terminal) => terminal.address === address)?.name;
    return name ?? agents().find((agent) => agent.address === address)?.space_name ?? address;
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
    if (comms === undefined || this.closed || this.taskMode !== undefined) return;
    if (this.planetMode !== undefined) {
      await this.readPlanet(comms, this.planetMode);
      return;
    }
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
    if (this.tab === 'log' && Date.now() - this.logReadAt >= IDLE_MS) await this.readLog(comms);
    if (this.tab === 'planets' && Date.now() - this.preflightsReadAt >= PREFLIGHT_MS) {
      this.preflightsReadAt = Date.now();
      for (const planet of this.planets ?? []) {
        const outcome = await comms.preflight(planet);
        if (outcome.ok) this.preflights.set(planet, outcome.value.result);
      }
    }
    // Set once, after the read, so a failure that lasts does not blink.
    this.notice = notice;
  }

  /**
   * Adds Cmd+Shift+H to the person's keys.json once, only where the key is free (spec 061,
   * requirement 11); a concurrent edit of the file wins, as `expected` makes the write refuse.
   */
  private async mergeKey() {
    const path = `${appHome()}/keys.json`;
    try {
      const text = await readTextFile(path);
      if (text === null) return;
      const merged = mergeKeys(text);
      if (merged !== undefined) await writeTextFile(path, merged, text);
    } catch {
      // No keys.json, or it changed meanwhile: the person's file stays as it is.
    }
  }

  /** Reads the newest page of the logbook; older pages loaded already stay under it. */
  private async readLog(comms: Comms) {
    this.logReadAt = Date.now();
    const filter = this.logFilter;
    const outcome = await comms.logbook(queryOf(filter));
    if (filter !== this.logFilter) return;
    if (!outcome.ok) {
      this.logNotice = outcome.notice;
      return;
    }
    this.logNotice = undefined;
    this.logSetUp = outcome.value.setUp;
    const newest = outcome.value.entries;
    if (this.log === undefined || this.logNext === undefined) {
      this.log = newest;
      this.logNext = outcome.value.next;
    } else {
      // Older pages are loaded: keep them, with the newest page on top.
      const ids = new Set(newest.map((entry) => entry.id));
      this.log = [...newest, ...this.log.filter((entry) => !ids.has(entry.id))];
    }
  }

  /** A new filter reads the logbook from its newest entry again. */
  private filterLog(cx: Context, filter: LogFilter) {
    this.logFilter = filter;
    this.log = undefined;
    this.logNext = undefined;
    const comms = this.comms;
    cx.notify();
    if (comms === undefined) return;
    cx.spawn(async (cx) => {
      await this.readLog(comms);
      cx.notify();
    });
  }

  /** Loads the next 50 older entries. */
  private olderLog(cx: Context) {
    const comms = this.comms;
    const before = this.logNext;
    if (comms === undefined || before === undefined) return;
    const filter = this.logFilter;
    cx.spawn(async (cx) => {
      const outcome = await comms.logbook(queryOf(filter, before));
      if (filter !== this.logFilter) return;
      if (outcome.ok) {
        this.log = appendOlder(this.log ?? [], outcome.value.entries);
        this.logNext = outcome.value.next;
      } else this.logNotice = outcome.notice;
      cx.notify();
    });
  }

  /** The dialog's reads: preflight, Mission Control, the agents and the planet's issues. */
  private async readPlanet(comms: Comms, planet: string) {
    let notice: Notice | undefined;
    const settle = <A>(outcome: Outcome<A>): A | undefined => {
      if (outcome.ok) return outcome.value;
      notice ??= outcome.notice;
      return undefined;
    };
    const preflight = settle(await comms.preflight(planet));
    if (preflight !== undefined) this.preflight = preflight;
    const missions = settle(await comms.missions());
    if (missions !== undefined) this.missions = missions;
    const overview = settle(await comms.overview());
    if (overview !== undefined) this.overview = overview;
    await this.readIssues(comms, planet);
    this.notice = notice;
  }

  /** Opens a planet's dialog over the window (spec 063). */
  private openPlanet(planet: string) {
    const token = tokenOf(props());
    openOverlay({
      mod: 'pocket-comms',
      kind: 'dialog',
      width: 640,
      height: 0.85,
      props: {
        mode: 'planet',
        planet,
        server: this.server,
        ...(token === undefined ? {} : { token }),
      },
    });
  }

  /** Chooses the planet's autonomy level, then reads preflight again. */
  private chooseLevel(
    cx: Context,
    planet: string,
    level: (typeof Preflight.Type)['autonomy']['chosen'],
  ) {
    this.act(cx, 'autonomy', (comms) => comms.chooseAutonomy(planet, level));
  }

  /**
   * Sets the scene as the background of the pocket-comms layout and keeps the choice (spec 064).
   * Only while that layout shows, so another layout's background stays as it is.
   */
  private chooseScene(scene: Scene) {
    try {
      localStorage.setItem(SCENE_KEY, scene.id);
    } catch {
      // Without storage the choice holds until the next install.
    }
    if (shared('layout') !== LAYOUT) return;
    const next = withScene(layout(), scene);
    if (next !== undefined) run('layout.set', { layout: next });
  }

  /** At start: the kept scene again, when the layout shows another one (such as after an install). */
  private keepScene() {
    let kept: string | null = null;
    try {
      kept = localStorage.getItem(SCENE_KEY);
    } catch {
      return;
    }
    const scene = SCENES.find((one) => one.id === kept);
    if (scene === undefined || shared('layout') !== LAYOUT || sceneOf(layout())?.id === scene.id)
      return;
    this.chooseScene(scene);
  }

  /** The row of scenes under the header: each picture with its name; the shown one is marked. */
  private sceneRow() {
    const shown = sceneOf(layout())?.id;
    return h_flex()
      .gap(8)
      .px(10)
      .py(8)
      .border_b_1()
      .border_color(NEON.border)
      .children(
        SCENES.map((scene) =>
          v_flex()
            .id(`scene-${scene.id}`)
            .gap(4)
            .cursor_pointer()
            .hover((el) => el.opacity(0.85))
            .on_click((_event, cx) => {
              this.chooseScene(scene);
              cx.notify();
            })
            .child(
              image(scene.image)
                .w(120)
                .h(75)
                .rounded(4)
                .border_1()
                .border_color(scene.id === shown ? NEON.accent : NEON.border),
            )
            .child(
              div()
                .text_size(11)
                .font_bold()
                .text_color(scene.id === shown ? NEON.accent : NEON.muted)
                .child(scene.name.toUpperCase()),
            ),
        ),
      );
  }

  /** Asks to confirm a Mission Control action, or takes the question back. */
  private askMission(cx: Context, mission: Mission, action: MissionAction | undefined) {
    this.confirming = action === undefined ? undefined : { mission: mission.id, action };
    cx.notify();
  }

  /** Runs a confirmed Mission Control action and reads Mission Control again. */
  private actMission(cx: Context, mission: Mission, action: MissionAction) {
    this.confirming = undefined;
    this.missionsReadAt = 0;
    this.act(cx, `mission-${mission.id}`, (comms) => {
      switch (action) {
        case 'remove':
          return comms.remove(mission.id);
        case 'resume':
          return comms.resume(mission.id);
        case 'abort':
          return comms.abort(mission.id);
        case 'deploy':
          return comms.deploy(mission.id);
        case 'resume-planet':
          return comms.resumePlanet(mission.planet);
      }
    });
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
    } else {
      // The planet has no forge Pocket Comms reaches, or its CLI cannot reach it (spec 067).
      const reason = outcome.value.reason === undefined ? '' : ` ${outcome.value.reason}`;
      this.issues.set(planet, `${planet} has no forge Pocket Comms can reach.${reason}`);
    }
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

  /** What the PLANETS tab shows and does; the planet dialog draws its issue rows with it too. */
  private planetsScreen(): MissionsScreen {
    return {
      planets:
        this.planets === undefined
          ? undefined
          : planetRows({
              planets: this.planets,
              open: this.open,
              issues: this.issues,
              missions: this.missions,
              preflights: this.preflights,
            }),
      notices: this.notices,
      togglePlanet: (planet, cx) => this.togglePlanet(cx, planet),
      openPlanet: (planet) => this.openPlanet(planet),
      newTask: (planet) => this.openTask(planet),
      startKey: this.startKey,
      notes: this.notes,
      toggleStart: (planet, number, cx) => this.toggleStart(cx, planet, number),
      startNow: (planet, number, branch, cx) => this.startNow(cx, planet, number, branch),
      send: (planet, number, lane, cx) => this.sendOnMission(cx, planet, number, lane),
      sizes: this.sizes,
    };
  }

  private renderPlanet(planet: string) {
    const issues = planetRows({
      planets: [planet],
      open: new Set([planet]),
      issues: this.issues,
      missions: this.missions,
    })[0]?.issues;
    const rows = this.planetsScreen();
    return planetDialog({
      planet,
      preflight: this.preflight,
      missions: missionsOf(this.missions, planet),
      agents: agentsOf(this.overview, planet),
      issues,
      notice: this.notice,
      notices: this.notices,
      choose: (level, cx) => this.chooseLevel(cx, planet, level),
      close: () => this.closeSelf(),
      // The New task dialog takes this one's place (requirement 2).
      newTask: () => {
        this.openTask(planet);
        this.closeSelf();
      },
      rows,
    });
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
        const comms = this.comms;
        if (tab === 'log' && this.log === undefined && comms !== undefined) {
          cx.spawn(async (cx) => {
            await this.readLog(comms);
            cx.notify();
          });
        }
      })
      .child(text.toUpperCase());
  }

  override render() {
    if (this.hero) return heroView(heroOf(agents().map((agent) => agent.status)));
    if (this.work !== undefined) {
      return currentWorkView(cardOf(this.work, this.agentName(this.work.agent)));
    }
    if (this.taskMode !== undefined) return this.renderTask(this.taskMode);
    if (this.planetMode !== undefined) return this.renderPlanet(this.planetMode);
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
    // Two rows (spec 061, requirement 1): the sign and Hide, then the four tabs.
    const bar = v_flex()
      .relative()
      .border_b_1()
      .border_color(NEON.border)
      .children(gradientBar(this.sizes.get('bar')))
      .child(
        h_flex()
          .px(8)
          .pt(6)
          .items_center()
          .child(neonSign('POCKET COMMS'))
          .child(div().flex_1())
          .child(
            button('scene', 'Scene', 'quiet', (cx) => {
              this.scenesOpen = !this.scenesOpen;
              cx.notify();
            }),
          )
          .child(button('hide', 'Hide', 'quiet', () => this.hide())),
      )
      .child(
        h_flex()
          .px(4)
          .gap(2)
          .child(this.tabButton('brainstorm', 'Brainstorm'))
          .child(this.tabButton('planets', 'Planets'))
          .child(this.tabButton('missions', 'Missions'))
          .child(this.tabButton('log', 'Log')),
      )
      .when(this.scenesOpen, (el) => el.child(this.sceneRow()));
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
            controlTab({
              control: this.missions === undefined ? undefined : controlOf(this.missions),
              confirming: this.confirming,
              notices: this.notices,
              ask: (mission, action, cx) => this.askMission(cx, mission, action),
              act: (mission, action, cx) => this.actMission(cx, mission, action),
              sizes: this.sizes,
            }),
          ),
        )
        .when(this.tab === 'log', (el) =>
          el.child(
            logTab({
              entries: this.log,
              setUp: this.logSetUp,
              hasOlder: this.logNext !== undefined,
              filter: this.logFilter,
              planets: this.planets ?? [],
              notice: this.logNotice,
              chooseKind: (kind: Kind, cx) =>
                this.filterLog(cx, {
                  ...this.logFilter,
                  kind: chooseKind(this.logFilter.kind, kind),
                }),
              choosePlanet: (planet, cx) => this.filterLog(cx, { ...this.logFilter, planet }),
              older: (cx) => this.olderLog(cx),
            }),
          ),
        )
        .when(this.tab === 'planets', (el) => el.child(missionsTab(this.planetsScreen())))
    );
  }
}
