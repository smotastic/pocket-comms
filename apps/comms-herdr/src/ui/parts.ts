import { type Context, div, type Element } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import type { Notice } from '../notice.js';
import { NEON } from '../theme.js';

/** A small label in capitals, in headlight yellow. */
export const label = (text: string) =>
  div().text_size(10.5).font_semibold().text_color(NEON.label).child(text.toUpperCase());

/** A primary, secondary or quiet button. */
export const button = (
  id: string,
  text: string,
  kind: 'primary' | 'secondary' | 'quiet',
  action: (cx: Context) => void,
) =>
  h_flex()
    .id(id)
    .h(26)
    .px(10)
    .items_center()
    .rounded(3)
    .text_size(11.5)
    .font_bold()
    .cursor_pointer()
    .when(kind === 'primary', (el) => el.bg(NEON.accent).text_color(NEON.onAccent))
    .when(kind === 'secondary', (el) => el.border_1().border_color(NEON.link).text_color(NEON.link))
    .when(kind === 'quiet', (el) => el.text_color(NEON.muted))
    .hover((el) => el.opacity(0.85))
    .on_click((_event, cx) => action(cx))
    .child(text);

/** A badge, such as a mission's state. */
export const badge = (text: string, color: string) =>
  div()
    .px(6)
    .rounded(3)
    .border_1()
    .border_color(color)
    .text_size(10)
    .font_semibold()
    .text_color(color)
    .child(text);

/** The line of a failed call. */
export const noticeLine = (notice: Notice): Element =>
  div()
    .px(10)
    .py(6)
    .rounded(4)
    .border_1()
    .border_color(notice.kind === 'refused' ? NEON.warning : NEON.danger)
    .text_size(11.5)
    .text_color(notice.kind === 'refused' ? NEON.warning : NEON.danger)
    .whitespace_normal()
    .child(notice.text);

/** A card on the surface, with a thin cyan border. */
export const card = () =>
  div().p(10).rounded(6).bg(NEON.surface).border_1().border_color(NEON.border);
