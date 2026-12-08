// The members of Herdr's modules that the mod uses, as Herdr declares them in the
// `gpui-kit.d.ts` and `herdr.d.ts` it writes to `~/.config/herdr-app` (ADR 0027). Herdr provides
// the modules at run time; the bundle keeps them external.

declare module 'gpui-kit' {
  export interface ClickEvent {
    readonly click_count: number;
  }

  export interface Task {
    cancel(): void;
  }

  export interface Timer {
    after(ms: number, handler: (cx: AsyncContext) => void): Task;
    every(ms: number, handler: (cx: AsyncContext) => void): Task;
  }

  export type MouseButton = 'left' | 'right' | 'middle' | 'back' | 'forward';

  export interface Context {
    notify(): void;
    stop_propagation(): void;
    open_url(url: string): void;
    write_to_clipboard(text: string): void;
    spawn(body: (cx: AsyncContext) => unknown): Task;
    readonly timer: Timer;
  }

  export type AsyncContext = Context;

  export type Child = Element | string | number | boolean;

  export interface Element {
    id(id: string): this;
    child(child: Child): this;
    children(children: Iterable<Child>): this;
    when(condition: unknown, branch: (el: this) => this): this;
    on_click(handler: (event: ClickEvent, cx: Context) => void): this;
    on_mouse_down(button: MouseButton, handler: (event: unknown, cx: Context) => void): this;
    on_mouse_up(button: MouseButton, handler: (event: unknown, cx: Context) => void): this;
    on_mouse_move(handler: (event: unknown, cx: Context) => void): this;
    on_hover(handler: (hovered: boolean, cx: Context) => void): this;
    tooltip(text: string): this;
    track_scroll(handle: import('gpui-base').ScrollHandle): this;
    mode(value: 'always' | 'hover' | 'scrolling'): this;
    hover(style: (el: this) => this): this;
    frames(list: Array<string>, ms: number): this;
    size_full(): this;
    w_full(): this;
    w(value: number): this;
    h(value: number): this;
    min_h(value: number): this;
    min_w(value: number): this;
    flex_1(): this;
    flex(): this;
    flex_auto(): this;
    flex_initial(): this;
    ml(value: number): this;
    mt(value: number): this;
    max_w(value: number): this;
    justify_center(): this;
    flex_none(): this;
    flex_wrap(): this;
    gap(value: number): this;
    p(value: number): this;
    px(value: number): this;
    py(value: number): this;
    pt(value: number): this;
    pl(value: number): this;
    pr(value: number): this;
    pb(value: number): this;
    items_center(): this;
    items_start(): this;
    justify_between(): this;
    justify_end(): this;
    overflow_y_scrollbar(): this;
    text_size(value: number): this;
    text_color(color: string): this;
    font_semibold(): this;
    font_medium(): this;
    font_bold(): this;
    font_family(family: string): this;
    italic(): this;
    truncate(): this;
    whitespace_normal(): this;
    bg(color: string): this;
    border_1(): this;
    border_b_1(): this;
    border_t_1(): this;
    border(value: number): this;
    border_t(value: number): this;
    border_b(value: number): this;
    border_l(value: number): this;
    rounded_bl(value: number): this;
    mr(value: number): this;
    mx(value: number): this;
    self_start(): this;
    text_right(): this;
    whitespace_nowrap(): this;
    /** Turns the element once every `ms`. */
    spin(ms: number): this;
    border_color(color: string): this;
    rounded(value: number): this;
    cursor_pointer(): this;
    opacity(value: number): this;
    absolute(): this;
    rounded_full(): this;
    relative(): this;
    overflow_hidden(): this;
    top(value: number): this;
    left(value: number): this;
    right(value: number): this;
    bottom(value: number): this;
    size(value: number): this;
    h_full(): this;
    font_weight(value: number): this;
    on_size_change(handler: (size: { width: number; height: number }, cx: Context) => void): this;
    loop(
      property: 'opacity' | 'width' | 'height' | 'left' | 'top',
      policy: {
        from: number;
        to: number;
        period?: number;
        easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
      },
    ): this;
  }

  /** A built path, opaque to the mod. */
  export interface Path {
    readonly __herdrPath: never;
  }

  export interface PathBuilder {
    move_to(x: number, y: number): PathBuilder;
    line_to(x: number, y: number): PathBuilder;
    add_polygon(points: ReadonlyArray<readonly [number, number]>, closed?: boolean): PathBuilder;
    close(): PathBuilder;
    build(): Path;
  }

  export const PathBuilder: {
    fill(): PathBuilder;
    stroke(width: number): PathBuilder;
  };

  /** A gradient stop, opaque to the mod. */
  export interface BackgroundStop {
    readonly __herdrStop: never;
  }

  /** A painted background, such as a gradient, opaque to the mod. */
  export interface Background {
    readonly __herdrBackground: never;
  }

  export const Background: {
    stop(color: string, percentage: number): BackgroundStop;
    linear_gradient(
      angle: number,
      from: string | BackgroundStop,
      to: string | BackgroundStop,
    ): Background;
  };

  export abstract class View {
    init?(props: unknown, cx: AsyncContext): void;
    close?(cx: AsyncContext): void | Promise<void>;
    abstract render(cx: Context): Element | string;
  }

  export function div(): Element;
  /** A picture from Herdr's home folder, in full colour. */
  export function image(path: string): Element;
  /** A one-color glyph from Herdr's home folder, drawn in the text color. */
  export function svg(path: string): Element;
}

declare module 'gpui-base' {
  import type { Context, Element } from 'gpui-kit';

  export function h_flex(): Element;

  /** A plain scroll area's position. Create in init() and attach with track_scroll. */
  export interface ScrollHandle {
    /** Reveals the zero-based direct child with the smallest scroll needed. */
    scroll_to_item(index: number): void;
  }

  export const ScrollHandle: { new: () => ScrollHandle };
  export function v_flex(): Element;

  export interface InputState {
    value(): string;
    set_value(next: string): void;
    on(
      event: 'change' | 'submit' | 'focus' | 'blur',
      handler: (event: unknown, cx: Context) => void,
    ): boolean;
    focus(): void;
    blur(): void;
    release(): boolean;
  }

  export const InputState: {
    new: (options?: { placeholder?: string; value?: string }) => InputState;
  };

  export const Input: { new: (state: InputState) => Element };

  export interface TextareaState {
    value(): string;
    set_value(value: string): void;
    on(
      event: 'change' | 'submit' | 'focus' | 'blur',
      handler: (event: unknown, cx: Context) => void,
    ): boolean;
    /** Grows with the content, between the two row counts. */
    set_auto_grow(min_rows: number, max_rows: number): void;
    focus(): void;
    release(): boolean;
  }

  export const TextareaState: {
    new: (options?: { placeholder?: string; value?: string; rows?: number }) => TextareaState;
  };

  export const Textarea: { new: (state: TextareaState) => Element };

  export const TextView: {
    markdown(id: string, markdown: string): Element;
  };
}

declare module 'herdr' {
  /** True throughout `herdr-app check`, false in a live window. */
  export function checking(): boolean;
  /** The window, or null when there is none (during `herdr-app check`). */
  export function window(): {
    readonly visible: boolean;
    readonly active: boolean;
    readonly platform: 'linux' | 'macos' | 'windows';
  } | null;
  /** Every color of the layout's theme, by name. */
  export function theme(): Record<string, string>;
  export function props(): unknown;
  /** The shown layout, as its file describes it. Live. */
  export function layout(): unknown;
  /** A value every mod shares; `shared("layout")` is the shown layout's name. Live. */
  export function shared(key: string): unknown;
  /** Opens a mod as a dialog, popup or window over the layout; returns its id. */
  export function openOverlay(spec: {
    mod?: string;
    props?: Record<string, unknown>;
    kind?: 'dialog' | 'popup' | 'window';
    width?: number;
    height?: number;
  }): string;
  /** Closes an overlay; a mod closes itself with `closeOverlay(props().overlay)`. */
  export function closeOverlay(id: string): null;
  /** The app's folder (`~/.config/herdr-app`, or `$HERDR_APP_HOME`). */
  export function appHome(): string;
  /** Reads a text file on this computer; null when it does not exist. */
  export function readTextFile(path: string): Promise<string | null>;
  /** Writes a text file under the app's folder; refuses when its text is no longer `expected`. */
  export function writeTextFile(path: string, text: string, expected: string | null): Promise<null>;
  /** The agents Herdr runs, with their status. Live: a change renders the view again. */
  /** How a terminal shows, from the app's program table. */
  export interface Program {
    /** The table's key, such as "claude", "nvim", "shell". */
    readonly key: string;
    /** For people: "Claude Code", "Neovim", "zsh". */
    readonly name: string;
    /** A path in the home folder; draw it with `svg` when `tint`, else with `image`. */
    readonly icon: string | null;
    readonly tint: boolean;
    readonly shell: boolean;
    readonly agent: boolean;
  }

  export interface AgentInfo {
    readonly address: string;
    readonly pane: string;
    readonly space: string;
    readonly space_name: string;
    readonly tab: string;
    readonly status: 'working' | 'blocked' | 'done' | 'idle';
    readonly program: Program;
    readonly title: string;
    /** Higher: changed more recently. */
    readonly seq: number;
    /** Pinned with `terminal.pin`, on any Herdr client. */
    readonly pinned: boolean;
    readonly focused: boolean;
  }

  /** The agents Herdr runs, with their status. Live: a change renders the view again. */
  export function agents(): ReadonlyArray<AgentInfo>;

  /** A core terminal as `hc ls --json` describes it. */
  export interface TerminalInfo {
    readonly address: string;
    readonly state?: string;
    readonly parent?: string | null;
    readonly status?: string | null;
    readonly name?: string | null;
    readonly template?: string | null;
    readonly labels?: Record<string, string> | null;
    readonly program?: Program | null;
  }

  /** Every core terminal. Live. */
  export function terminals(): ReadonlyArray<TerminalInfo>;
  /** The focused place; `agent` is the agent shown there. Null with no window. */
  export function focused(): { readonly agent: string | null } | null;
  /** Sets the order agent.next, agent.prev and agent.select go in. */
  export function setAgentOrder(addresses: Array<string>): null;
  /** The person's settings; `zoom` scales window pixels. */
  export function settings(): { readonly zoom?: number };
  /** Runs an app command, such as `layout.hide`. */
  export function run(name: string, args?: Record<string, unknown>): null;
  /** Sets a shared value; every mod renders again so it can react. */
  export function setShared(key: string, value: unknown): null;
  /** The user's home folder. */
  export function home(): string;

  export interface ExecResult {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }

  /** Runs a program with the user's environment; `on`: on that machine, through herdr-core. */
  export function exec(
    command: string,
    args?: Array<string>,
    options?: { cwd?: string; on?: string | null; timeout?: number },
  ): Promise<ExecResult>;
  /** Runs `hc` (herdr-core) with the given arguments. Add "--json" for machine output. */
  export function hc(args: Array<string>): Promise<ExecResult>;
  /** Posts a notification, shown by the toast mod. */
  export function notify(n: {
    title: string;
    body?: string;
    level?: 'info' | 'success' | 'warning' | 'error';
    timeout?: number;
  }): string;

  /** One pending watch. Keep this handle while the folder is shown. */
  export interface FolderWatch extends Promise<Array<string>> {
    cancel(): void;
  }

  /** Waits for changes under a folder. */
  export function watchFolder(path: string): FolderWatch;

  export type Status = 'working' | 'blocked' | 'done' | 'idle';

  export interface TabInfo {
    readonly id: string;
    /** Position in its space, from 1. */
    readonly index: number;
    readonly name: string;
    readonly named: boolean;
    readonly active: boolean;
    readonly status: Status | null;
    /** Put away on this screen: lists hide it. */
    readonly settled: boolean;
  }

  export interface SpaceInfo {
    /** `<machine>/<id>` for a space on another machine. */
    readonly id: string;
    readonly index: number;
    readonly name: string;
    readonly named: boolean;
    readonly folder: string;
    /** The machine it lives on, null for this one. */
    readonly machine: string | null;
    readonly active: boolean;
    readonly status: Status | null;
    readonly tabs: ReadonlyArray<TabInfo>;
  }

  /** Spaces in order. Mods render again when they change. */
  export function spaces(): Array<SpaceInfo>;
  /** Machines' layout documents on this connection. Null names this computer. */
  export function machines(): Array<{
    readonly name: string | null;
    readonly layout: 'loading' | 'ready' | 'unavailable';
  }>;

  export interface PaneInfo {
    readonly pane: string;
    /** null for a mod pane. */
    readonly terminal: string | null;
    readonly tab: string;
    readonly title: string;
    readonly cwd: string | null;
    readonly status: Status | null;
    readonly program: Program;
    readonly focused: boolean;
  }

  /** Every pane in every tab. Live. */
  export function panes(): Array<PaneInfo>;
}
