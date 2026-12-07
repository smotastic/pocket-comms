import { Background, type Context, div, type Element, PathBuilder } from 'gpui-kit';
import { settings } from 'herdr';
import { NEON } from '../theme.js';

// Neon look A (spec 059, requirements 13 to 17), from what a Herdr mod can draw: painted polygons
// for cut corners, translucent wider outlines for the halo, opacity loops for pulse and flicker.
// Herdr has no blur, no coloured shadow and no clipping.

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The laid-out sizes of elements, by id, in the pixels the mod writes. A painted shape needs its
 * element's size, which Herdr reports after layout.
 */
export class Sizes {
  private readonly sizes = new Map<string, Size>();

  get(id: string): Size | undefined {
    return this.sizes.get(id);
  }

  /** Gives the element its id and keeps its size; a change draws the view again. */
  track(id: string, element: Element): Element {
    return element.id(id).on_size_change((size, cx: Context) => {
      const zoom = settings().zoom ?? 1;
      const next = { width: size.width / zoom, height: size.height / zoom };
      const known = this.sizes.get(id);
      if (
        known !== undefined &&
        Math.abs(known.width - next.width) < 0.5 &&
        Math.abs(known.height - next.height) < 0.5
      ) {
        return;
      }
      this.sizes.set(id, next);
      cx.notify();
    });
  }
}

/** The outline of a box with its top-left and bottom-right corners cut, `inset` inside its edge. */
export const cutOutline = (
  size: Size,
  chamfer: number,
  inset: number,
): ReadonlyArray<readonly [number, number]> => {
  const { width: w, height: h } = size;
  const c = Math.max(0, chamfer - inset * 0.6);
  return [
    [inset + c, inset],
    [w - inset, inset],
    [w - inset, h - inset - c],
    [w - inset - c, h - inset],
    [inset, h - inset],
    [inset, inset + c],
  ];
};

const layer = (element: Element) => element.absolute().top(0).left(0).size_full();

/** The painted layers of a cut-corner box: its fill, its neon edge and, if asked, its halo. */
export const cutLayers = (
  size: Size | undefined,
  options: {
    readonly chamfer: number;
    readonly fill: string;
    readonly edge: string;
    readonly halo?: boolean;
    readonly pulse?: boolean;
  },
): ReadonlyArray<Element> => {
  if (size === undefined) return [];
  const layers: Array<Element> = [];
  if (options.halo === true) {
    const halo = layer(
      window.paint_path(
        PathBuilder.stroke(4)
          .add_polygon(cutOutline(size, options.chamfer, 2), true)
          .build(),
        `${options.edge}33`,
      ),
    );
    layers.push(
      options.pulse === true ? halo.loop('opacity', { from: 0.35, to: 1, period: 2600 }) : halo,
    );
  }
  layers.push(
    layer(
      window.paint_path(
        PathBuilder.fill()
          .add_polygon(cutOutline(size, options.chamfer, 1), true)
          .build(),
        options.fill,
      ),
    ),
    layer(
      window.paint_path(
        PathBuilder.stroke(1.5)
          .add_polygon(cutOutline(size, options.chamfer, 1), true)
          .build(),
        options.edge,
      ),
    ),
  );
  return layers;
};

/**
 * A cut-corner card with a neon edge (magenta for proposals, cyan for the start panel) and a soft
 * halo, which pulses slowly when asked.
 */
export const cutCard = (
  sizes: Sizes,
  id: string,
  options: { readonly edge: string; readonly pulse?: boolean },
  content: Element,
): Element => {
  const size = sizes.get(id);
  return sizes.track(
    id,
    div()
      .relative()
      // Before Herdr reports the size, a plain edge stands in for the painted one.
      .when(size === undefined, (el) => el.border_1().border_color(options.edge).bg(NEON.surface))
      .children(
        cutLayers(size, {
          chamfer: 10,
          fill: NEON.surface,
          edge: options.edge,
          halo: true,
          pulse: options.pulse === true,
        }),
      )
      .child(content.relative().p(12)),
  );
};

/** A primary button with cut corners on the accent. */
export const cutButton = (
  sizes: Sizes,
  id: string,
  text: string,
  action: (cx: Context) => void,
): Element => {
  const size = sizes.get(id);
  return sizes.track(
    id,
    div()
      .relative()
      .h(26)
      .cursor_pointer()
      .when(size === undefined, (el) => el.bg(NEON.accent))
      .children(cutLayers(size, { chamfer: 7, fill: NEON.accent, edge: NEON.accent }))
      .hover((el) => el.opacity(0.85))
      .on_click((_event, cx) => action(cx))
      .child(
        div()
          .relative()
          .h(26)
          .px(12)
          .flex_none()
          .items_center()
          .text_size(11.5)
          .font_bold()
          .text_color(NEON.onAccent)
          .child(text.toUpperCase()),
      ),
  );
};

/** How many 100 ms frames the sign stays lit between two flickers: about 24 seconds. */
const LIT_FRAMES = 236;

/**
 * "POCKET COMMS" as a neon sign: a dim copy holds the place, a lit copy over it goes dark for two
 * short moments about every 24 seconds, and a faint offset copy makes the glow.
 */
export const neonSign = (text: string): Element => {
  const frames = [...Array.from({ length: LIT_FRAMES }, () => text), '', text, '', text];
  const copy = () => div().text_size(13).font_weight(800).text_color(NEON.accent);
  return div()
    .relative()
    .px(4)
    .child(copy().opacity(0.25).child(text))
    .child(copy().absolute().top(0).left(5).opacity(0.2).child(text))
    .child(copy().absolute().top(0).left(4).frames(frames, 100));
};

/** Faint horizontal scanlines over a box: one painted stroke of lines every 3 pixels. */
export const scanlines = (size: Size | undefined): ReadonlyArray<Element> => {
  if (size === undefined) return [];
  const lines = PathBuilder.stroke(1);
  for (let y = 1; y < size.height; y += 3) lines.move_to(0, y).line_to(size.width, y);
  return [layer(window.paint_path(lines.build(), '#00000014'))];
};

/** A magenta-to-violet gradient that fades out to the right, filling a bar. */
export const gradientBar = (size: Size | undefined): ReadonlyArray<Element> => {
  if (size === undefined) return [];
  const rect = PathBuilder.fill()
    .add_polygon(
      [
        [0, 0],
        [size.width, 0],
        [size.width, size.height],
        [0, size.height],
      ],
      true,
    )
    .build();
  return [
    layer(
      window.paint_path(
        rect,
        Background.linear_gradient(
          90,
          Background.stop('#f0529c40', 0),
          Background.stop('#6f52f500', 75),
        ),
      ),
    ),
  ];
};
