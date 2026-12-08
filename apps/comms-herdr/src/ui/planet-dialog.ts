import type { Overview, Preflight } from '@pocket-comms/comms-contract';
import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Mission } from '../comms.js';
import { laneLabel, type PlanetIssue, stateLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import type { PlanetMissions } from '../planet-model.js';
import { NEON, stateColor } from '../theme.js';
import { issueRow, type MissionsScreen } from './missions-tab.js';
import { badge, button, label, noticeLine } from './parts.js';

// The planet dialog (spec 063, requirements 4 to 10): the web app's planet page in the column's
// neon look.

type Level = (typeof Preflight.Type)['autonomy']['chosen'];
type Agent = (typeof Overview.Type)['needsYou'][number];

const LEVELS: ReadonlyArray<{ readonly id: Level; readonly label: string }> = [
  { id: 'manual', label: 'Manual' },
  { id: 'missions', label: 'Missions' },
  { id: 'autopilot', label: 'Autopilot' },
];

/** A check's name as the web app's planet page says it; a newer check shows by its own name. */
const CHECK_NAMES: Record<string, string> = {
  forge: 'Forge',
  'agents-md': 'AGENTS.md',
  'ci-workflow': 'CI workflow',
  'ci-green': 'CI green',
  'verify-command': 'Verify command',
  'mission-bot': 'Mission bot',
  'last-deploy': 'Last deploy',
  'deploy-recipe': 'Deploy recipe',
  'release-settings': 'Releases',
  'deploy-script': 'Deploy script',
  'deploy-apps': 'Apps',
};

export interface PlanetScreen {
  readonly planet: string;
  readonly preflight: typeof Preflight.Type | undefined;
  readonly missions: PlanetMissions;
  readonly agents: ReadonlyArray<Agent>;
  readonly issues: ReadonlyArray<PlanetIssue> | string | undefined;
  readonly notice: Notice | undefined;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly choose: (level: Level, cx: Context) => void;
  readonly close: (cx: Context) => void;
  /** Opens the planet's New task dialog in place of this one (spec 065, requirement 2). */
  readonly newTask: (cx: Context) => void;
  /** The issue rows and their start panel, as the PLANETS tab draws them. */
  readonly rows: MissionsScreen;
}

const muted = (text: string) =>
  div().text_size(11.5).text_color(NEON.muted).whitespace_normal().child(text);

const section = (title: string, ...children: ReadonlyArray<Element>) =>
  v_flex()
    .gap(6)
    .pt(10)
    .border_t_1()
    .border_color('#f0529c66')
    .child(label(title))
    .children(children);

const check = (passed: boolean, name: string, reason: string) =>
  h_flex()
    .gap(8)
    .items_start()
    .child(
      div()
        .w(14)
        .text_size(12)
        .font_bold()
        .text_color(passed ? NEON.success : NEON.danger)
        .child(passed ? '✓' : '✕'),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .child(
          div()
            .text_size(12.5)
            .font_semibold()
            .text_color(NEON.text)
            .child(CHECK_NAMES[name] ?? name),
        )
        .child(muted(reason)),
    );

const missionLine = (mission: Mission) =>
  h_flex()
    .gap(8)
    .py(4)
    .justify_between()
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(12.5)
        .text_color(NEON.text)
        .whitespace_normal()
        .child(`#${mission.issue.number} ${mission.issue.title}`),
    )
    .child(
      badge(`${stateLabel(mission.state)} · ${laneLabel(mission.lane)}`, stateColor(mission.state)),
    );

const preflightSection = (screen: PlanetScreen): Element => {
  const preflight = screen.preflight;
  if (preflight === undefined) return section('Preflight', muted('Reading preflight…'));
  return section(
    'Preflight',
    ...preflight.checks.map((one) => check(one.passed, one.check, one.reason)),
  );
};

const autonomySection = (screen: PlanetScreen): Element => {
  const autonomy = screen.preflight?.autonomy;
  return section(
    'Autonomy',
    h_flex()
      .gap(6)
      .children(
        LEVELS.map((level) => {
          const on = autonomy?.chosen === level.id;
          return div()
            .id(`level-${level.id}`)
            .px(10)
            .py(4)
            .border_1()
            .border_color(on ? NEON.accent : NEON.border)
            .bg(on ? '#f0529c33' : NEON.night)
            .text_size(11.5)
            .font_bold()
            .text_color(on ? NEON.text : NEON.muted)
            .cursor_pointer()
            .on_click((_event, cx) => screen.choose(level.id, cx))
            .child(level.label.toUpperCase());
        }),
      ),
    muted(
      autonomy === undefined
        ? 'Reading the level…'
        : autonomy.chosen === autonomy.effective
          ? `In effect: ${autonomy.effective}.`
          : `Chosen: ${autonomy.chosen}; in effect: ${autonomy.effective}, because preflight is no-go.`,
    ),
    ...(screen.notices.get('autonomy') === undefined
      ? []
      : [noticeLine(screen.notices.get('autonomy') ?? { kind: 'refused', text: '' })]),
  );
};

const deploySection = (screen: PlanetScreen): Element | undefined => {
  const deploy = screen.preflight?.deploy;
  if (deploy === undefined) return undefined;
  return section(
    'Deploy',
    muted(
      deploy.deploys
        ? 'The planet deploys its merged missions.'
        : 'The planet does not deploy its missions.',
    ),
    ...deploy.checks.map((one) => check(one.passed, one.check, one.reason)),
    ...(deploy.apps ?? []).map((app) =>
      h_flex()
        .gap(8)
        .child(div().flex_1().text_size(12.5).text_color(NEON.text).child(app.app))
        .child(
          badge(
            app.allowed ? 'may deploy' : 'not allowed',
            app.allowed ? NEON.success : NEON.muted,
          ),
        ),
    ),
  );
};

const missionsSection = (screen: PlanetScreen): Element => {
  const { running, queued, log } = screen.missions;
  const all = [...(running === undefined ? [] : [running]), ...queued];
  return section(
    'Missions',
    ...(all.length === 0 ? [muted('No mission runs or waits.')] : all.map(missionLine)),
    ...(log.length === 0 ? [] : [div().pt(4).child(label('Recent')), ...log.map(missionLine)]),
  );
};

const agentsSection = (screen: PlanetScreen): Element =>
  section(
    'Agents',
    ...(screen.agents.length === 0
      ? [muted('No agent works on the planet.')]
      : screen.agents.map((agent) =>
          h_flex()
            .gap(8)
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12.5)
                .text_color(NEON.text)
                .child(agent.name ?? agent.title),
            )
            .child(
              badge(
                agent.needsYou ? 'needs you' : agent.status,
                agent.needsYou ? NEON.label : agent.status === 'working' ? NEON.link : NEON.muted,
              ),
            ),
        )),
  );

const issuesSection = (screen: PlanetScreen): Element => {
  const issues = screen.issues;
  return section(
    'Issues',
    ...(issues === undefined
      ? [muted('Reading the open issues…')]
      : typeof issues === 'string'
        ? [noticeLine({ kind: 'refused', text: issues })]
        : issues.length === 0
          ? [muted('No open issues.')]
          : issues.map((issue) => issueRow(screen.rows, screen.planet, issue))),
  );
};

/** The planet dialog. */
export const planetDialog = (screen: PlanetScreen): Element => {
  const result = screen.preflight?.result;
  const deploy = deploySection(screen);
  return v_flex()
    .size_full()
    .bg(NEON.night)
    .border_1()
    .border_color(NEON.accent)
    .text_color(NEON.text)
    .child(
      h_flex()
        .px(14)
        .py(10)
        .gap(10)
        .items_center()
        .border_b_1()
        .border_color(NEON.border)
        .bg('#f0529c26')
        .child(div().text_size(16).font_weight(800).text_color(NEON.text).child(screen.planet))
        .when(result !== undefined, (el) =>
          el.child(
            badge(result === 'go' ? 'go' : 'no-go', result === 'go' ? NEON.success : NEON.danger),
          ),
        )
        .child(div().flex_1())
        .child(button('new-task', '+ Task', 'secondary', screen.newTask))
        .child(button('close', 'Close', 'quiet', screen.close)),
    )
    .child(
      v_flex()
        .id('planet-body')
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .px(14)
        .pb(14)
        .gap(12)
        .when(screen.notice !== undefined, (el) =>
          el.child(
            div()
              .pt(10)
              .child(noticeLine(screen.notice ?? { kind: 'refused', text: '' })),
          ),
        )
        .child(preflightSection(screen))
        .child(autonomySection(screen))
        .children(deploy === undefined ? [] : [deploy])
        .child(missionsSection(screen))
        .child(agentsSection(screen))
        .child(issuesSection(screen)),
    );
};
