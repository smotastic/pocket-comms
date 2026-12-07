import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { KINDS, type Kind, type LogEntry, type LogFilter } from '../logbook-model.js';
import type { Notice } from '../notice.js';
import { NEON } from '../theme.js';
import { button, noticeLine } from './parts.js';

/** What the LOG tab (the logbook) shows and does (spec 061, requirements 6 to 9). */
export interface LogScreen {
  readonly entries: ReadonlyArray<LogEntry> | undefined;
  readonly setUp: boolean;
  readonly hasOlder: boolean;
  readonly filter: LogFilter;
  readonly planets: ReadonlyArray<string>;
  readonly notice: Notice | undefined;
  readonly chooseKind: (kind: Kind, cx: Context) => void;
  readonly choosePlanet: (planet: string | undefined, cx: Context) => void;
  readonly older: (cx: Context) => void;
}

const KIND_COLOUR: Record<Kind, string> = {
  planets: NEON.link,
  preflight: NEON.warning,
  missions: NEON.accent,
  autopilot: NEON.success,
  agents: NEON.muted,
};

const time = (at: number): string => {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}. ${two(date.getHours())}:${two(date.getMinutes())}`;
};

const chip = (
  id: string,
  text: string,
  on: boolean,
  colour: string,
  action: (cx: Context) => void,
) =>
  div()
    .id(id)
    .px(8)
    .py(2)
    .rounded(3)
    .border_1()
    .border_color(on ? colour : NEON.border)
    .bg(on ? `${colour}26` : NEON.night)
    .text_size(10.5)
    .font_bold()
    .text_color(on ? colour : NEON.muted)
    .cursor_pointer()
    .on_click((_event, cx) => action(cx))
    .child(text.toUpperCase());

const entryRow = (entry: LogEntry): Element =>
  v_flex()
    .gap(2)
    .py(6)
    .border_b_1()
    .border_color(NEON.border)
    .child(
      h_flex()
        .gap(8)
        .items_center()
        .child(div().text_size(10.5).text_color(NEON.muted).child(time(entry.at)))
        .child(
          div()
            .text_size(10.5)
            .font_bold()
            .text_color(KIND_COLOUR[entry.kind])
            .child(entry.kind.toUpperCase()),
        )
        .when(entry.planet !== undefined, (el) =>
          el.child(
            div()
              .text_size(10.5)
              .text_color(NEON.label)
              .child(entry.planet ?? ''),
          ),
        ),
    )
    .child(div().text_size(12.5).text_color(NEON.text).whitespace_normal().child(entry.text));

/** The LOG tab: kind chips, a planet picker, and the newest entries with Older at the end. */
export const logTab = (screen: LogScreen): Element =>
  v_flex()
    .id('log')
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .p(12)
    .gap(8)
    .child(
      h_flex()
        .flex_wrap()
        .gap(6)
        .children(
          KINDS.map((kind) =>
            chip(`kind-${kind}`, kind, screen.filter.kind === kind, KIND_COLOUR[kind], (cx) =>
              screen.chooseKind(kind, cx),
            ),
          ),
        ),
    )
    .child(
      h_flex()
        .flex_wrap()
        .gap(6)
        .child(
          chip('planet-all', 'all planets', screen.filter.planet === undefined, NEON.label, (cx) =>
            screen.choosePlanet(undefined, cx),
          ),
        )
        .children(
          screen.planets.map((planet) =>
            chip(`planet-${planet}`, planet, screen.filter.planet === planet, NEON.label, (cx) =>
              screen.choosePlanet(planet, cx),
            ),
          ),
        ),
    )
    .when(screen.notice !== undefined, (el) =>
      el.child(noticeLine(screen.notice ?? { kind: 'refused', text: '' })),
    )
    .when(!screen.setUp, (el) =>
      el.child(
        div()
          .text_size(12)
          .text_color(NEON.muted)
          .child('The logbook has no database, so it keeps nothing.'),
      ),
    )
    .when(screen.entries === undefined && screen.setUp, (el) =>
      el.child(div().text_size(12).text_color(NEON.muted).child('Reading the logbook…')),
    )
    .when(screen.entries !== undefined && screen.entries.length === 0 && screen.setUp, (el) =>
      el.child(div().text_size(12).text_color(NEON.muted).child('No entries for this filter.')),
    )
    .children((screen.entries ?? []).map(entryRow))
    .when(screen.hasOlder, (el) =>
      el.child(
        div()
          .pt(4)
          .child(button('older', 'Older', 'secondary', screen.older)),
      ),
    );
