import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, Input, type InputState, TextView, v_flex } from 'gpui-base';
import type { Row } from '../brainstorm-model.js';
import type { Proposal } from '../comms.js';
import { laneLabel } from '../missions-model.js';
import type { Notice } from '../notice.js';
import { NEON } from '../theme.js';
import { cutButton, cutCard, type Sizes } from './neon.js';
import { badge, button, label, noticeLine } from './parts.js';

/** What the Brainstorm tab shows and does. */
export interface BrainstormScreen {
  readonly notSetUp: string | undefined;
  readonly answering: boolean;
  readonly rows: ReadonlyArray<Row>;
  readonly input: InputState;
  readonly confirmingReset: boolean;
  readonly notices: ReadonlyMap<string, Notice>;
  readonly send: (cx: Context) => void;
  /** Accepts (with the lane to send the issue on, if any) or discards a proposal. */
  readonly decide: (
    proposal: Proposal,
    decision: 'accept' | 'send' | 'discard',
    cx: Context,
  ) => void;
  readonly askReset: (asking: boolean, cx: Context) => void;
  readonly reset: (cx: Context) => void;
  readonly sizes: Sizes;
}

const decidedLabel = (proposal: Proposal): string | undefined => {
  switch (proposal.state._tag) {
    case 'open':
      return undefined;
    case 'discarded':
      return 'Discarded';
    case 'attaching':
      return 'Attaching images';
    default:
      return proposal.kind === 'issue' ? 'Accepted' : 'Applied';
  }
};

const proposalCard = (screen: BrainstormScreen, proposal: Proposal): Element => {
  const decided = decidedLabel(proposal);
  const lane = proposal.suggestedLane?.lane;
  const sendsAs = lane === undefined || lane === 'none' ? undefined : laneLabel(lane);
  const notice = screen.notices.get(proposal.id);
  const kind = proposal.kind === 'issue' ? 'Issue proposal' : `Edit proposal · #${proposal.number}`;
  return cutCard(
    screen.sizes,
    `proposal-${proposal.id}`,
    { edge: decided === undefined ? NEON.accent : '#f0529c55', pulse: decided === undefined },
    v_flex()
      .gap(6)
      .child(
        h_flex()
          .justify_between()
          .child(label(`${kind} · ${proposal.planet}`))
          .when(decided !== undefined, (el) =>
            el.child(badge(decided ?? '', decided === 'Discarded' ? NEON.muted : NEON.success)),
          ),
      )
      .child(
        div()
          .text_size(13.5)
          .font_bold()
          .text_color(NEON.text)
          .whitespace_normal()
          .child(proposal.title),
      )
      .child(TextView.markdown(`body-${proposal.id}`, proposal.body))
      .when(decided === undefined, (el) =>
        el.child(
          h_flex()
            .gap(8)
            .pt(4)
            .when(sendsAs !== undefined, (row) =>
              row.child(
                cutButton(screen.sizes, `send-${proposal.id}`, `Accept · ${sendsAs ?? ''}`, (cx) =>
                  screen.decide(proposal, 'send', cx),
                ),
              ),
            )
            .child(
              button(
                `accept-${proposal.id}`,
                'Accept',
                sendsAs === undefined ? 'primary' : 'secondary',
                (cx) => screen.decide(proposal, 'accept', cx),
              ),
            )
            .child(
              button(`discard-${proposal.id}`, 'Discard', 'quiet', (cx) =>
                screen.decide(proposal, 'discard', cx),
              ),
            ),
        ),
      )
      .when(proposal.mission !== undefined, (el) =>
        el.child(
          div()
            .text_size(11.5)
            .text_color(NEON.link)
            .child(proposal.mission ?? ''),
        ),
      )
      .when(notice !== undefined, (el) =>
        el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
      ),
  );
};

const rowElement = (screen: BrainstormScreen, row: Row): Element => {
  switch (row.kind) {
    case 'said':
      return h_flex()
        .justify_end()
        .child(
          div()
            .px(10)
            .py(6)
            .rounded(6)
            .bg(NEON.raised)
            .text_size(12.5)
            .text_color(NEON.text)
            .whitespace_normal()
            .child(row.text),
        );
    case 'pi':
      return v_flex().gap(2).child(label('Pi')).child(TextView.markdown(row.key, row.text));
    case 'tool':
      return div()
        .text_size(11)
        .text_color(row.state === 'failed' ? NEON.danger : NEON.muted)
        .truncate()
        .child(
          `${row.state === 'running' ? '…' : '·'} ${row.tool}${row.target === undefined ? '' : ` ${row.target}`}${row.detail === undefined ? '' : ` — ${row.detail}`}`,
        );
    case 'failed':
      return noticeLine({ kind: 'unreachable', text: row.reason });
    case 'proposal':
      return proposalCard(screen, row.proposal);
  }
};

const composer = (screen: BrainstormScreen): Element => {
  const notice = screen.notices.get('send');
  return v_flex()
    .gap(6)
    .p(10)
    .border_t_1()
    .border_color(NEON.border)
    .when(screen.answering, (el) =>
      el.child(
        h_flex()
          .gap(6)
          .text_size(11.5)
          .text_color(NEON.link)
          .child(div().frames(['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'], 90))
          .child('Pi is answering…'),
      ),
    )
    .when(!screen.answering, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .child(
            Input.new(screen.input)
              .flex_1()
              .h(30)
              .px(8)
              .rounded(4)
              .border_1()
              .border_color(NEON.link)
              .bg(NEON.night)
              .text_size(12.5)
              .text_color(NEON.text),
          )
          .child(cutButton(screen.sizes, 'send', 'Send', screen.send)),
      ),
    )
    .when(notice !== undefined, (el) =>
      el.child(noticeLine(notice ?? { kind: 'refused', text: '' })),
    )
    .child(
      h_flex()
        .justify_end()
        .gap(8)
        .when(!screen.confirmingReset, (el) =>
          el.child(
            button('reset-ask', 'New brainstorm', 'quiet', (cx) => screen.askReset(true, cx)),
          ),
        )
        .when(screen.confirmingReset, (el) =>
          el
            .child(
              div()
                .text_size(11.5)
                .text_color(NEON.muted)
                .child('Start over and drop this brainstorm?'),
            )
            .child(button('reset-no', 'Keep', 'quiet', (cx) => screen.askReset(false, cx)))
            .child(button('reset-yes', 'Start new', 'secondary', screen.reset)),
        ),
    );
};

/** The Brainstorm tab (spec 057, requirements 6 to 11). */
export const brainstormTab = (screen: BrainstormScreen): Element => {
  if (screen.notSetUp !== undefined) {
    return v_flex()
      .p(12)
      .gap(6)
      .child(label('Not set up'))
      .child(noticeLine({ kind: 'refused', text: screen.notSetUp }));
  }
  return v_flex()
    .flex_1()
    .min_h(0)
    .child(
      v_flex()
        .id('brainstorm-rows')
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(12)
        .gap(10)
        .when(screen.rows.length === 0, (el) =>
          el.child(div().text_size(12.5).text_color(NEON.muted).child('Tell Pi an idea to start.')),
        )
        .children(screen.rows.map((row) => rowElement(screen, row))),
    )
    .child(composer(screen));
};
