import { div, type Element, PathBuilder } from 'gpui-kit';
import type { Beacon } from '../hero-model.js';
import { NEON } from '../theme.js';

// The Relay Station landmark of the design kit (@smotastic/pocket-design 0.67.0, viewBox 200 × 150,
// rotated -12° around 100,72), drawn in Neon with Herdr's paths (spec 059, requirements 2 to 4).

type Point = readonly [number, number];

const TURN = (-12 * Math.PI) / 180;
const CENTRE: Point = [100, 72];

const turn = ([x, y]: Point): Point => {
  const dx = x - CENTRE[0];
  const dy = y - CENTRE[1];
  return [
    CENTRE[0] + dx * Math.cos(TURN) - dy * Math.sin(TURN),
    CENTRE[1] + dx * Math.sin(TURN) + dy * Math.cos(TURN),
  ];
};

/** Points of an ellipse from angle `from` to `to` (radians), in the kit's coordinates. */
const ellipse = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  from = 0,
  to = 2 * Math.PI,
  steps = 40,
): Array<Point> =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const angle = from + ((to - from) * index) / steps;
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
  });

/** The quadratic curve of the dish, as points. */
const dish = (): Array<Point> =>
  Array.from({ length: 13 }, (_, index) => {
    const t = index / 12;
    const x = (1 - t) ** 2 * 92 + 2 * (1 - t) * t * 100 + t ** 2 * 108;
    const y = (1 - t) ** 2 * 42 + 2 * (1 - t) * t * 48 + t ** 2 * 42;
    return [x, y];
  });

const PANELS = [34, 48, 62, 124, 138, 152].map(
  (x): Array<Point> => [
    [x, 60],
    [x + 13, 60],
    [x + 13, 84],
    [x, 84],
  ],
);

/** Where the five beacons sit: the mast tip, the two truss ends, a near and a far panel corner. */
const BEACON_POINTS: ReadonlyArray<Point> = [
  [100, 34],
  [30, 72],
  [170, 72],
  [47, 58],
  [152, 86],
];

const BLINK = [2400, 2200, 2700, 2500, 2300];

/** The Relay Station in a box `width` wide (and 0.75 × width high), with its beacons. */
export const relayStation = (options: {
  readonly width: number;
  readonly beacons: ReadonlyArray<Beacon>;
  readonly moving: boolean;
}): Element => {
  const scale = options.width / 200;
  const height = options.width * 0.75;
  const at = (point: Point): [number, number] => {
    const [x, y] = turn(point);
    return [x * scale, y * scale];
  };
  const line = (builder: PathBuilder, points: ReadonlyArray<Point>) => {
    const [first, ...rest] = points.map(at);
    if (first === undefined) return builder;
    builder.move_to(first[0], first[1]);
    for (const [x, y] of rest) builder.line_to(x, y);
    return builder;
  };
  const paint = (builder: PathBuilder, colour: string) =>
    window.paint_path(builder.build(), colour).absolute().top(0).left(0).size_full();

  const halo = PathBuilder.stroke(5 * scale);
  line(halo, [
    [30, 72],
    [170, 72],
  ]);
  line(halo, ellipse(100, 72, 34, 11, 0, Math.PI));

  const truss = PathBuilder.stroke(1.5 * scale);
  line(truss, [
    [30, 72],
    [170, 72],
  ]);
  line(truss, [
    [100, 58],
    [100, 36],
  ]);
  line(truss, dish());

  const panelFill = PathBuilder.fill();
  const panelEdge = PathBuilder.stroke(1.2 * scale);
  for (const panel of PANELS) {
    panelFill.add_polygon(panel.map(at), true);
    panelEdge.add_polygon(panel.map(at), true);
  }

  const farRing = PathBuilder.stroke(1.4 * scale);
  line(farRing, ellipse(100, 72, 34, 11));
  const hubFill = PathBuilder.fill().add_polygon(ellipse(100, 72, 14, 14).map(at), true);
  const hubEdge = PathBuilder.stroke(1.5 * scale).add_polygon(
    ellipse(100, 72, 14, 14).map(at),
    true,
  );
  const nearRing = PathBuilder.stroke(1.4 * scale);
  line(nearRing, ellipse(100, 72, 34, 11, 0, Math.PI));
  const window_ = PathBuilder.fill().add_polygon(
    ellipse(100, 72, 4, 4, 0, 2 * Math.PI, 16).map(at),
    true,
  );

  const beacons = options.beacons.map((kind, index) => {
    const point = BEACON_POINTS[index] ?? CENTRE;
    const [x, y] = at(point);
    const r = (index === 0 ? 2.8 : 2.4) * scale * 1.3;
    const dot = (radius: number) =>
      div()
        .absolute()
        .left(x - radius)
        .top(y - radius)
        .size(radius * 2)
        .rounded_full();
    if (kind === 'off') return [dot(r).bg('#2a2560').border_1().border_color('#3df0ff55')];
    const colour = kind === 'on' ? NEON.accent : NEON.label;
    const period = kind === 'on' ? (BLINK[index] ?? 2400) : 1200;
    return [
      dot(r * 2.6)
        .bg(`${colour}26`)
        .loop('opacity', { from: 0.3, to: 1, period }),
      dot(r).bg(colour).loop('opacity', { from: 0.25, to: 1, period }),
    ];
  });

  const station = div()
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .child(paint(halo, '#f0529c4d'))
    .child(paint(panelFill, '#3df0ff14'))
    .child(paint(panelEdge, NEON.link))
    .child(paint(farRing, '#3df0ff80'))
    .child(paint(truss, NEON.link))
    .child(paint(hubFill, NEON.surface))
    .child(paint(hubEdge, NEON.link))
    .child(paint(nearRing, NEON.link))
    .child(paint(window_, NEON.accent))
    .children(beacons.flat());

  return div()
    .relative()
    .w(options.width)
    .h(height)
    .flex_none()
    .child(
      options.moving ? station.loop('top', { from: 0, to: -4 * scale * 2, period: 9000 }) : station,
    );
};
