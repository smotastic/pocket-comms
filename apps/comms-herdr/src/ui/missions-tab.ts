import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Lane } from '../comms.js';
import { laneLabel, type PlanetIssue, type PlanetRow, stateLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import { NEON, stateColor } from '../theme.js';
import { badge, button, noticeLine } from './parts.js';

/** The key of an issue's notice: issue 12 of one planet is not issue 12 of another. */
export const issueKey = (planet: string, number: number) => `issue-${planet}-${number}`;

/** What the Missions tab shows and does. */
export interface MissionsScreen {
  /** The registered planets, or none read yet. */
  readonly planets: ReadonlyArray<PlanetRow> | undefined;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly togglePlanet: (planet: string, cx: Context) => void;
  readonly send: (planet: string, number: number, lane: Lane, cx: Context) => void;
}

const muted = (text: string) => div().text_size(11.5).text_color(NEON.muted).child(text);

const issueRow = (screen: MissionsScreen, planet: string, issue: PlanetIssue): Element => {
  const notice = screen.notices.get(issueKey(planet, issue.number));
  const mission = issue.mission;
  return v_flex()
    .gap(4)
    .py(6)
    .pl(18)
    .border_b_1()
    .border_color(NEON.border)
    .child(
      h_flex()
        .justify_between()
        .gap(8)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(12.5)
            .text_color(NEON.text)
            .whitespace_normal()
            .child(`#${issue.number} ${issue.title}`),
        )
        .when(mission !== undefined, (el) =>
          el.child(
            badge(
              `${stateLabel(mission?.state ?? 'queued')} · ${laneLabel(mission?.lane ?? 'hop')}`,
              stateColor(mission?.state ?? 'queued'),
            ),
          ),
        ),
    )
    .when(mission === undefined, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .child(
            button(`hop-${planet}-${issue.number}`, 'Hop', 'secondary', (cx) =>
              screen.send(planet, issue.number, 'hop', cx),
            ),
          )
          .child(
            button(`flight-${planet}-${issue.number}`, 'Full flight', 'secondary', (cx) =>
              screen.send(planet, issue.number, 'full-flight', cx),
            ),
          ),
      ),
    )
    .when(notice !== undefined, (el) =>
      el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
    );
};

const planetSection = (screen: MissionsScreen, planet: PlanetRow): Element => {
  const issues = planet.issues;
  const list = Array.isArray(issues) ? issues : [];
  return v_flex()
    .child(
      h_flex()
        .id(`planet-${planet.name}`)
        .gap(8)
        .py(6)
        .items_center()
        .cursor_pointer()
        .hover((el) => el.opacity(0.85))
        .on_click((_event, cx) => screen.togglePlanet(planet.name, cx))
        .child(
          div()
            .w(12)
            .text_size(11)
            .text_color(NEON.link)
            .child(planet.open ? '▾' : '▸'),
        )
        .child(div().flex_1().text_size(13).font_bold().text_color(NEON.text).child(planet.name))
        .when(Array.isArray(issues), (el) =>
          el.child(div().text_size(11).text_color(NEON.label).child(String(list.length))),
        ),
    )
    .when(planet.open, (el) =>
      el
        .when(issues === undefined, (open) =>
          open.child(div().pl(18).child(muted('Reading the open issues…'))),
        )
        .when(typeof issues === 'string', (open) =>
          open.child(noticeLine({ kind: 'refused', text: String(issues) })),
        )
        .when(Array.isArray(issues) && list.length === 0, (open) =>
          open.child(div().pl(18).child(muted('No open issues.'))),
        )
        .children(list.map((issue) => issueRow(screen, planet.name, issue))),
    );
};

/** The Missions tab: the registered planets, each with its open issues to send on missions. */
export const missionsTab = (screen: MissionsScreen): Element =>
  v_flex()
    .id('missions')
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .p(12)
    .gap(2)
    .when(screen.planets === undefined, (el) => el.child(muted('Reading the planets…')))
    .when(screen.planets !== undefined && screen.planets.length === 0, (el) =>
      el.child(muted('No planets registered.')),
    )
    .children((screen.planets ?? []).map((planet) => planetSection(screen, planet)));
