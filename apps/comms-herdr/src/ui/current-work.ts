import { div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Card, CardLine } from '../current-work-model.js';
import { NEON } from '../theme.js';

const STATE_COLORS = { open: NEON.link, merged: NEON.success, closed: NEON.danger } as const;

const stateBadge = (state: 'open' | 'merged' | 'closed' | undefined) => {
  const color = state === undefined ? NEON.dim : STATE_COLORS[state];
  return div()
    .flex_none()
    .px(5)
    .rounded(3)
    .border_1()
    .border_color(color)
    .text_size(9.5)
    .font_bold()
    .text_color(color)
    .child((state ?? 'unread').toUpperCase());
};

const quiet = (text: string) =>
  div().px(9).py(5).text_size(11.5).text_color(NEON.dim).truncate().child(text);

const lineView = (line: CardLine, index: number): Element => {
  if (line.kind === 'quiet') return quiet(line.text);
  const url = line.url;
  const row = (id: string) =>
    h_flex()
      .id(id)
      .px(9)
      .gap(7)
      .items_center()
      .cursor_pointer()
      .hover((el) => el.bg(`${NEON.link}10`))
      .on_click((_event, cx) => cx.open_url(url));
  if (line.kind === 'issue') {
    return v_flex()
      .child(
        row('work-issue')
          .pt(6)
          .pb(1)
          .child(
            div().flex_none().text_size(11).font_bold().text_color(NEON.link).child(line.number),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(12.5)
              .text_color(line.readable ? NEON.text : NEON.dim)
              .truncate()
              .child(line.title),
          ),
      )
      .child(
        div()
          .px(9)
          .pb(4)
          .text_size(9.5)
          .font_semibold()
          .text_color(NEON.dim)
          .child(line.source.toUpperCase()),
      );
  }
  return row(`work-pr-${index}`)
    .py(4)
    .border_t_1()
    .border_color(`${NEON.link}14`)
    .child(div().flex_none().text_size(11).font_bold().text_color(NEON.text).child(line.number))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(12)
        .text_color(line.readable ? NEON.muted : NEON.dim)
        .truncate()
        .child(line.title),
    )
    .child(stateBadge(line.state));
};

/**
 * The sidebar's Current work card (spec 068, requirements 6 to 13): the header with the agent's
 * name, then the issue and the pull requests; a click on a row opens its page in the browser.
 */
export const currentWorkView = (card: Card): Element =>
  v_flex()
    .size_full()
    .overflow_hidden()
    .bg(NEON.veil)
    .border_b_1()
    .border_color(NEON.border)
    .px(8)
    .pt(8)
    .pb(6)
    .gap(4)
    .child(
      h_flex()
        .px(2)
        .gap(6)
        .items_center()
        .child(
          div().flex_none().text_size(10).font_bold().text_color(NEON.label).child('CURRENT WORK'),
        )
        .child(div().flex_1())
        .when(card.agent !== undefined, (el) =>
          el.child(
            div()
              .min_w(0)
              .text_size(10.5)
              .font_medium()
              .text_color(NEON.dim)
              .truncate()
              .child(card.agent ?? ''),
          ),
        ),
    )
    .child(
      v_flex()
        .overflow_hidden()
        .border_1()
        .border_color(NEON.border)
        .bg(`${NEON.surface}cc`)
        .children(card.lines.map(lineView)),
    )
    .when(card.note !== undefined, (el) =>
      el.child(
        div()
          .px(2)
          .text_size(10.5)
          .text_color(NEON.warning)
          .truncate()
          .child(card.note ?? ''),
      ),
    );
