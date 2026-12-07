import { div, type Element } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Hero } from '../hero-model.js';
import { NEON } from '../theme.js';
import { relayStation } from './relay-station.js';

/**
 * The sidebar hero (spec 059, requirements 1 to 5): the web app's hero text beside the Relay
 * Station, whose beacons show the agents Herdr runs.
 */
export const heroView = (hero: Hero): Element =>
  v_flex()
    .size_full()
    .bg(NEON.veil)
    .border_b_1()
    .border_color(NEON.border)
    .px(14)
    .py(10)
    .child(
      h_flex()
        .flex_1()
        .gap(6)
        .items_center()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(4)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(div().size(6).rounded_full().border_1().border_color(NEON.label))
                .child(
                  div()
                    .text_size(10.5)
                    .font_bold()
                    .text_color(NEON.label)
                    .child(hero.kicker.toUpperCase()),
                ),
            )
            .child(
              div()
                .text_size(20)
                .font_weight(800)
                .text_color(NEON.text)
                .whitespace_normal()
                .child(hero.heading),
            ),
        )
        .child(relayStation({ width: 120, beacons: hero.beacons, moving: hero.moving })),
    );
