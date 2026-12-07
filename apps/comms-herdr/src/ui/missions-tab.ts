import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Lane, Mission } from '../comms.js';
import { laneLabel, type MissionGroup, stateLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import { NEON, stateColor } from '../theme.js';
import { badge, button, card, label, noticeLine } from './parts.js';

/** An open issue as the Missions tab lists it. */
export interface OpenIssue {
  readonly number: number;
  readonly title: string;
}

/** The key of an issue's notice: issue 12 of one planet is not issue 12 of another. */
export const issueKey = (planet: string, number: number) => `issue-${planet}-${number}`;

/** What the Missions tab shows and does. */
export interface MissionsScreen {
  readonly groups: ReadonlyArray<MissionGroup> | undefined;
  readonly planets: ReadonlyArray<string>;
  readonly planet: string | undefined;
  /** The open issues of the planet, or why there are none to list. */
  readonly issues: ReadonlyArray<OpenIssue> | string | undefined;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly pickPlanet: (planet: string, cx: Context) => void;
  readonly send: (planet: string, number: number, lane: Lane, cx: Context) => void;
}

const missionRow = (mission: Mission): Element =>
  v_flex()
    .gap(2)
    .py(6)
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
            .truncate()
            .text_size(12.5)
            .font_semibold()
            .text_color(NEON.text)
            .child(`#${mission.issue.number} ${mission.issue.title}`),
        )
        .child(badge(stateLabel(mission.state), stateColor(mission.state))),
    )
    .child(
      div()
        .text_size(11)
        .text_color(NEON.muted)
        .child(
          `${mission.planet} · ${laneLabel(mission.lane)}${mission.reason === undefined ? '' : ` · ${mission.reason}`}`,
        ),
    );

const issueRow = (screen: MissionsScreen, planet: string, issue: OpenIssue): Element => {
  const notice = screen.notices.get(issueKey(planet, issue.number));
  return v_flex()
    .gap(4)
    .py(6)
    .border_b_1()
    .border_color(NEON.border)
    .child(
      div()
        .text_size(12.5)
        .text_color(NEON.text)
        .whitespace_normal()
        .child(`#${issue.number} ${issue.title}`),
    )
    .child(
      h_flex()
        .gap(8)
        .child(
          button(`hop-${issue.number}`, 'Hop', 'secondary', (cx) =>
            screen.send(planet, issue.number, 'hop', cx),
          ),
        )
        .child(
          button(`flight-${issue.number}`, 'Full flight', 'secondary', (cx) =>
            screen.send(planet, issue.number, 'full-flight', cx),
          ),
        ),
    )
    .when(notice !== undefined, (el) =>
      el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
    );
};

const issuesCard = (screen: MissionsScreen): Element => {
  const planet = screen.planet;
  return card().child(
    v_flex()
      .gap(8)
      .child(label('Send on a mission'))
      .child(
        h_flex()
          .flex_wrap()
          .gap(6)
          .children(
            screen.planets.map((name) =>
              button(`planet-${name}`, name, name === planet ? 'primary' : 'quiet', (cx) =>
                screen.pickPlanet(name, cx),
              ),
            ),
          ),
      )
      .when(planet !== undefined && screen.issues === undefined, (el) =>
        el.child(div().text_size(11.5).text_color(NEON.muted).child('Reading the open issues…')),
      )
      .when(typeof screen.issues === 'string', (el) =>
        el.child(noticeLine({ kind: 'refused', text: String(screen.issues) })),
      )
      .when(Array.isArray(screen.issues) && screen.issues.length === 0, (el) =>
        el.child(div().text_size(11.5).text_color(NEON.muted).child('No open issues.')),
      )
      .when(planet !== undefined && Array.isArray(screen.issues), (el) =>
        el.children(
          (Array.isArray(screen.issues) ? screen.issues : []).map((issue) =>
            issueRow(screen, planet ?? '', issue),
          ),
        ),
      ),
  );
};

/** The Missions tab (spec 057, requirements 12 to 15). */
export const missionsTab = (screen: MissionsScreen): Element =>
  v_flex()
    .id('missions')
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .p(12)
    .gap(12)
    .when(screen.groups === undefined, (el) =>
      el.child(div().text_size(12.5).text_color(NEON.muted).child('Reading the missions…')),
    )
    .when(screen.groups !== undefined && screen.groups.length === 0, (el) =>
      el.child(div().text_size(12.5).text_color(NEON.muted).child('No missions yet.')),
    )
    .children(
      (screen.groups ?? []).map((group) =>
        v_flex().gap(2).child(label(group.title)).children(group.missions.map(missionRow)),
      ),
    )
    .child(issuesCard(screen));
