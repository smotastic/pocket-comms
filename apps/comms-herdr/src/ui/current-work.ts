import { div, type Element } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import type { Card, Chip } from '../current-work-model.js';
import { NEON } from '../theme.js';

const STATE_COLORS = { open: NEON.link, merged: NEON.success, closed: NEON.danger } as const;

/** A pull request's chip: its number in the color of its state; a click opens its page. */
const chipView = (chip: Chip, index: number): Element => {
  const color = chip.state === undefined ? NEON.dim : STATE_COLORS[chip.state];
  return div()
    .id(`work-pr-${index}`)
    .flex_none()
    .px(5)
    .rounded(3)
    .border_1()
    .border_color(color)
    .text_size(10.5)
    .font_bold()
    .text_color(color)
    .cursor_pointer()
    .hover((el) => el.opacity(0.8))
    .tooltip(chip.state === undefined ? chip.title : `${chip.title} · ${chip.state}`)
    .on_click((_event, cx) => cx.open_url(chip.url))
    .child(chip.number);
};

/**
 * The sidebar's Current work line (spec 068): the focused agent's issue, then a chip per attached
 * pull request. A click on the issue or a chip opens its page in the browser.
 */
export const currentWorkView = (card: Card): Element => {
  const lead = card.lead;
  const start =
    lead.kind === 'quiet'
      ? div().flex_1().min_w(0).text_size(11.5).text_color(NEON.dim).truncate().child(lead.text)
      : h_flex()
          .id('work-issue')
          .flex_1()
          .min_w(0)
          .gap(6)
          .items_center()
          .cursor_pointer()
          .hover((el) => el.opacity(0.8))
          .tooltip(lead.source)
          .on_click((_event, cx) => cx.open_url(lead.url))
          .child(
            div().flex_none().text_size(11).font_bold().text_color(NEON.link).child(lead.number),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(12)
              .text_color(lead.readable ? NEON.text : NEON.dim)
              .truncate()
              .child(lead.title),
          );
  return h_flex()
    .id('current-work')
    .size_full()
    .px(12)
    .gap(5)
    .items_center()
    .bg(NEON.veil)
    .border_b_1()
    .border_color(NEON.border)
    .when(card.agent !== undefined, (el) => el.tooltip(`Current work of ${card.agent ?? ''}`))
    .child(start)
    .children(card.chips.map(chipView))
    .when(card.more > 0, (el) =>
      el.child(div().flex_none().text_size(10.5).text_color(NEON.dim).child(`+${card.more}`)),
    )
    .when(card.note !== undefined, (el) =>
      el.child(
        div()
          .id('work-note')
          .flex_none()
          .text_size(11)
          .font_bold()
          .text_color(NEON.warning)
          .tooltip(card.note ?? '')
          .child('!'),
      ),
    );
};
