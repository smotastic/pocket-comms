import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Mission } from '../comms.js';
import {
  actionLabel,
  actionsOf,
  type Control,
  type MissionAction,
} from '../mission-control-model.js';
import { laneLabel, stateLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import { NEON, stateColor } from '../theme.js';
import { cutButton, type Sizes } from './neon.js';
import { badge, button, label, noticeLine } from './parts.js';

/** What the MISSIONS tab (Mission Control) shows and does (spec 061, requirements 3 to 5). */
export interface ControlScreen {
  readonly control: Control | undefined;
  /** The action waiting for the owner's confirmation. */
  readonly confirming: { readonly mission: string; readonly action: MissionAction } | undefined;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly ask: (mission: Mission, action: MissionAction | undefined, cx: Context) => void;
  readonly act: (mission: Mission, action: MissionAction, cx: Context) => void;
  readonly sizes: Sizes;
}

/** A long outcome, cut at a word near 240 characters; the web app shows it whole. */
const short = (text: string): string => {
  if (text.length <= 240) return text;
  const cut = text.slice(0, 240);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 200))}…`;
};

const muted = (text: string) =>
  div().text_size(11.5).text_color(NEON.muted).whitespace_normal().child(text);

const missionRow = (screen: ControlScreen, mission: Mission, running: boolean): Element => {
  const actions = actionsOf(mission, running);
  const confirming =
    screen.confirming?.mission === mission.id ? screen.confirming.action : undefined;
  const notice = screen.notices.get(`mission-${mission.id}`);
  const facts = [
    mission.planet,
    laneLabel(mission.lane),
    mission.agent === undefined ? undefined : `agent ${mission.agent}`,
    mission.pullRequest === undefined ? undefined : `PR #${mission.pullRequest.number}`,
  ].filter((fact) => fact !== undefined);
  return v_flex()
    .gap(4)
    .py(8)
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
            .font_semibold()
            .text_color(NEON.text)
            .whitespace_normal()
            .child(`#${mission.issue.number} ${mission.issue.title}`),
        )
        .child(badge(stateLabel(mission.state), stateColor(mission.state))),
    )
    .child(muted(facts.join(' · ')))
    .when(mission.outcome !== undefined, (el) => el.child(muted(short(mission.outcome ?? ''))))
    .when(mission.reason !== undefined, (el) => el.child(muted(mission.reason ?? '')))
    .when(actions.length > 0 && confirming === undefined, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .children(
            actions.map((action) =>
              button(
                `${action}-${mission.id}`,
                actionLabel[action],
                action === 'abort' ? 'quiet' : 'secondary',
                (cx) => screen.ask(mission, action, cx),
              ),
            ),
          ),
      ),
    )
    .when(confirming !== undefined, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .text_size(11.5)
              .text_color(NEON.label)
              .child(`${actionLabel[confirming ?? 'remove']} #${mission.issue.number}?`),
          )
          .child(
            button(`no-${mission.id}`, 'Keep', 'quiet', (cx) => screen.ask(mission, undefined, cx)),
          )
          .child(
            cutButton(
              screen.sizes,
              `yes-${mission.id}`,
              actionLabel[confirming ?? 'remove'],
              (cx) => screen.act(mission, confirming ?? 'remove', cx),
            ),
          ),
      ),
    )
    .when(notice !== undefined, (el) =>
      el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
    );
};

const group = (
  screen: ControlScreen,
  title: string,
  missions: ReadonlyArray<Mission>,
  running: boolean,
  empty: string,
) =>
  v_flex()
    .gap(2)
    .child(label(title))
    .when(missions.length === 0, (el) => el.child(div().py(4).child(muted(empty))))
    .children(missions.map((mission) => missionRow(screen, mission, running)));

/** The MISSIONS tab: the running mission, the queue in its order, and the newest of the log. */
export const controlTab = (screen: ControlScreen): Element => {
  const control = screen.control;
  return v_flex()
    .id('control')
    .flex_1()
    .min_h(0)
    .overflow_y_scrollbar()
    .p(12)
    .gap(14)
    .when(control === undefined, (el) => el.child(muted('Reading Mission Control…')))
    .when(control !== undefined, (el) =>
      el
        .child(
          group(
            screen,
            'Running',
            control?.running === undefined ? [] : [control.running],
            true,
            'No mission is running.',
          ),
        )
        .child(group(screen, 'Queue', control?.queue ?? [], false, 'The queue is empty.'))
        .child(group(screen, 'Log', control?.log ?? [], false, 'No mission has finished yet.')),
    );
};
