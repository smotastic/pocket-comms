import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, Textarea, type TextareaState, v_flex } from 'gpui-base';
import type { Lane } from '../comms.js';
import { laneLabel, type PlanetIssue, type PlanetRow, stateLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import { NEON, stateColor } from '../theme.js';
import { cutButton, cutCard, type Sizes } from './neon.js';
import { badge, button, label, noticeLine } from './parts.js';

/** The key of an issue's notice: issue 12 of one planet is not issue 12 of another. */
export const issueKey = (planet: string, number: number) => `issue-${planet}-${number}`;

/** What the Missions tab shows and does. */
export interface MissionsScreen {
  /** The registered planets, or none read yet. */
  readonly planets: ReadonlyArray<PlanetRow> | undefined;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly togglePlanet: (planet: string, cx: Context) => void;
  /** Opens the planet's dialog (spec 063). */
  readonly openPlanet: (planet: string, cx: Context) => void;
  /** Opens the planet's New task dialog (spec 065). */
  readonly newTask: (planet: string, cx: Context) => void;
  /** The issue whose start panel is open, and its notes. */
  readonly startKey: string | undefined;
  readonly notes: TextareaState | undefined;
  readonly toggleStart: (planet: string, number: number, cx: Context) => void;
  readonly startNow: (planet: string, number: number, branch: string, cx: Context) => void;
  readonly send: (planet: string, number: number, lane: Lane, cx: Context) => void;
  readonly sizes: Sizes;
}

const muted = (text: string) => div().text_size(11.5).text_color(NEON.muted).child(text);

/** The start panel of an issue (spec 059, requirements 8 to 11). */
const startPanel = (screen: MissionsScreen, planet: string, issue: PlanetIssue): Element => {
  const key = issueKey(planet, issue.number);
  const notice = screen.notices.get(key);
  const branch = issue.branch;
  return div()
    .pl(18)
    .py(6)
    .child(
      cutCard(
        screen.sizes,
        `start-${key}`,
        { edge: NEON.link },
        v_flex()
          .gap(8)
          .child(label(`Start #${issue.number} · ${planet}`))
          .children(
            screen.notes === undefined
              ? []
              : [
                  Textarea.new(screen.notes)
                    .h(64)
                    .px(8)
                    .py(6)
                    .border_1()
                    .border_color(NEON.link)
                    .bg(NEON.night)
                    .text_size(12.5)
                    .text_color(NEON.text),
                ],
          )
          .child(
            h_flex()
              .flex_wrap()
              .gap(8)
              .children(
                branch === undefined
                  ? []
                  : [
                      cutButton(screen.sizes, `now-${key}`, 'Start Claude now', (cx) =>
                        screen.startNow(planet, issue.number, branch, cx),
                      ),
                    ],
              )
              .child(
                button(`hop-${key}`, 'Queue as hop', 'secondary', (cx) =>
                  screen.send(planet, issue.number, 'hop', cx),
                ),
              )
              .child(
                button(`flight-${key}`, 'Queue as full flight', 'secondary', (cx) =>
                  screen.send(planet, issue.number, 'full-flight', cx),
                ),
              ),
          )
          .child(
            div()
              .text_size(11)
              .text_color(NEON.muted)
              .whitespace_normal()
              .child(
                branch === undefined
                  ? 'Pocket Comms suggests no branch for this issue, so it can only be queued.'
                  : `Start now opens a worktree on ${branch} and starts Claude with the notes. Notes go only with Start now; a queued mission waits for Mission Control.`,
              ),
          )
          .when(notice !== undefined, (el) =>
            el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
          ),
      ),
    );
};

export const issueRow = (screen: MissionsScreen, planet: string, issue: PlanetIssue): Element => {
  const key = issueKey(planet, issue.number);
  const mission = issue.mission;
  const open = screen.startKey === key && mission === undefined;
  const row = h_flex()
    .id(`row-${key}`)
    .justify_between()
    .gap(8)
    .py(6)
    .pl(18)
    .pr(4)
    .border_b_1()
    .border_color(NEON.border)
    .when(open, (el) => el.bg('#f0529c1f'))
    .when(mission === undefined, (el) =>
      el
        .cursor_pointer()
        .hover((hovered) => hovered.bg('#f0529c12'))
        .on_click((_event, cx) => screen.toggleStart(planet, issue.number, cx)),
    )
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
    );
  return v_flex()
    .child(row)
    .when(open, (el) => el.child(startPanel(screen, planet, issue)));
};

const planetSection = (screen: MissionsScreen, planet: PlanetRow): Element => {
  const issues = planet.issues;
  const list = Array.isArray(issues) ? issues : [];
  return v_flex()
    .child(
      h_flex()
        .id(`planet-${planet.name}`)
        .gap(8)
        .py(8)
        .px(6)
        .items_center()
        .border_t_1()
        .border_color(planet.open ? NEON.accent : '#f0529c66')
        .bg(planet.open ? '#f0529c26' : '#f0529c12')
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
        .child(
          div()
            .size(7)
            .rounded_full()
            .bg(
              planet.preflight === 'go'
                ? NEON.success
                : planet.preflight === 'no-go'
                  ? NEON.danger
                  : NEON.dim,
            ),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(13)
            .font_bold()
            .text_color(NEON.text)
            .child(planet.name),
        )
        .when(planet.badges.running > 0, (el) =>
          el.child(
            badge(`${planet.badges.running} running`, NEON.link).loop('opacity', {
              from: 0.45,
              to: 1,
              period: 2400,
            }),
          ),
        )
        .when(planet.badges.queued > 0, (el) =>
          el.child(badge(`${planet.badges.queued} queued`, NEON.label)),
        )
        .when(Array.isArray(issues), (el) =>
          el.child(div().text_size(11).text_color(NEON.label).child(String(list.length))),
        )
        .child(
          button(`task-${planet.name}`, '+ Task', 'secondary', (cx) => {
            // As Details: the button opens the dialog only, not the planet.
            cx.stop_propagation();
            screen.newTask(planet.name, cx);
          }),
        )
        .child(
          button(`details-${planet.name}`, 'Details', 'quiet', (cx) => {
            // The header opens and collapses the planet; the button opens its dialog only.
            cx.stop_propagation();
            screen.openPlanet(planet.name, cx);
          }),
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
    .gap(6)
    .when(screen.planets === undefined, (el) => el.child(muted('Reading the planets…')))
    .when(screen.planets !== undefined && screen.planets.length === 0, (el) =>
      el.child(muted('No planets registered.')),
    )
    .children((screen.planets ?? []).map((planet) => planetSection(screen, planet)));
