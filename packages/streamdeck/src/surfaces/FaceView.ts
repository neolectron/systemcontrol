import { Face } from '@systemcontrol/core/contract/Face.ts';
import { Schema } from 'effect';
import type { Html } from 'effect/ui/html';
import type { Size } from '../device/Device.ts';
import { icon } from './Icon.ts';
import type { TextLine } from './Text.ts';

export const Activity = Schema.Literals(['idle', 'pressed', 'running', 'failed']);
export type Activity = typeof Activity.Type;

export const LineName = Schema.Literals(['value', 'title', 'ring']);
export type LineName = typeof LineName.Type;

/** What a key or a screen segment shows, and how it is being used. */
export const Look = Schema.Struct({
  face: Face,
  /** Shown when the face is unavailable or still loading. */
  note: Schema.optional(Schema.String),
  activity: Activity,
  /** Steps of the slow scroll of lines that don't fit; 0 keeps them at their start. */
  tick: Schema.optional(Schema.Int),
  /**
   * A gauge shows its value inside the ring instead of the icon, such as
   * while its knob turns; otherwise the ring holds the icon alone.
   */
  reveal: Schema.optional(Schema.Boolean),
  /** The measured width of each line, from `textLines`; a line not measured yet doesn't scroll. */
  widths: Schema.optional(Schema.Record(LineName, Schema.optional(Schema.Number))),
  /** A colour set on the surface for its icon and value, over the face's tone. */
  color: Schema.optional(Schema.String),
  /** A background set on the surface. */
  background: Schema.optional(Schema.String),
});
export type Look = typeof Look.Type;

const scaleOf = (size: Size) => Math.min(size.width, size.height);
export const valueSize = (face: Face, size: Size) =>
  Math.round(scaleOf(size) * (face.art !== undefined ? 0.14 : 0.17));
export const titleSize = (face: Face, size: Size) =>
  Math.round(scaleOf(size) * (face.art !== undefined ? 0.11 : face.gauge ? 0.15 : 0.13));
export const lineWidth = (size: Size) => size.width - 10;
/** The ring's value is measured at this size, then scaled to fit inside the ring. */
export const ringProbe = 100;

/**
 * The lines a face draws, named, for the renderer to measure: the value, the
 * title, and the value inside a gauge's ring.
 */
export const textLines = (
  look: Pick<Look, 'face' | 'note'>,
  size: Size,
): ReadonlyArray<{ readonly name: LineName } & TextLine> => {
  const { face } = look;
  const value = look.note ?? face.value;
  return [
    ...(value !== undefined && face.gauge === undefined
      ? [{ name: 'value' as const, text: value, size: valueSize(face, size), bold: true }]
      : []),
    ...(face.title !== undefined && face.title !== ''
      ? [{ name: 'title' as const, text: face.title, size: titleSize(face, size), bold: false }]
      : []),
    ...(value !== undefined && face.gauge !== undefined
      ? [{ name: 'ring' as const, text: value, size: ringProbe, bold: true }]
      : []),
  ];
};

/** Pixels of a line that don't fit, 0 when it fits or isn't measured yet. */
export const excess = (width: number | undefined, size: Size) =>
  width === undefined ? 0 : Math.max(0, width - lineWidth(size));

/** How far the longest line overflows, so the view ticks to scroll it while it does. */
export const overflow = (look: Pick<Look, 'face' | 'widths'>, size: Size) =>
  Math.max(
    look.face.gauge === undefined ? excess(look.widths?.value, size) : 0,
    excess(look.widths?.title, size),
  );

/** Where a scrolling line is at `tick`: it rests, slides to its end, rests and slides back. */
export const scrolled = (tick: number, distance: number, step = 3, rest = 12) => {
  const travel = Math.ceil(distance / step);
  const cycle = 2 * (travel + rest);
  const at = tick % cycle;
  return at < rest
    ? 0
    : at < rest + travel
      ? Math.min(distance, (at - rest) * step)
      : at < 2 * rest + travel
        ? distance
        : Math.max(0, distance - (at - 2 * rest - travel) * step);
};

type Rgb = readonly [number, number, number];
const mix = ([r0, g0, b0]: Rgb, [r1, g1, b1]: Rgb, t: number): Rgb => [
  r0 + (r1 - r0) * t,
  g0 + (g1 - g0) * t,
  b0 + (b1 - b0) * t,
];
const green: Rgb = [56, 229, 30];
/** Where the ring starts: a deep teal-green, so the low end is quieter than full green. */
const low: Rgb = [24, 132, 104];
/** Past the nominal mark, the level warms up to red. */
const boost: ReadonlyArray<Rgb> = [green, [255, 220, 40], [255, 145, 30], [255, 55, 55]];

/**
 * The colour of a ring at `fraction` of its sweep, as one gradient: from a
 * quiet green up to full green, eased so most of the way is green, then past
 * the `mark` through yellow and orange to red.
 */
export const levelColor = (fraction: number, mark: number, from: Rgb = low): string => {
  const rgb =
    fraction <= mark
      ? mix(from, green, 1 - (1 - Math.min(1, fraction / Math.max(mark, 1e-6))) ** 3)
      : (() => {
          const at = ((fraction - mark) / Math.max(1 - mark, 1e-6)) * (boost.length - 1);
          const i = Math.min(boost.length - 2, Math.floor(at));
          return mix(boost[i] ?? green, boost[i + 1] ?? green, at - i);
        })();
  return `rgb(${rgb.map(Math.round).join(',')})`;
};

/** A level's number in the same gradient, from white: white, green, then yellow to red. */
export const levelTextColor = (fraction: number, mark: number) =>
  levelColor(fraction, mark, [242, 243, 245]);

/** A load's fill: green while there is room, yellow then red as it nears full. */
export const loadColor = (fraction: number) => levelColor(fraction, 0.6);

/** The ring sweeps 270°, open at the bottom. */
const start = 135;
const sweep = 270;
export const point = (c: number, r: number, fraction: number) => {
  const angle = ((start + sweep * fraction) * Math.PI) / 180;
  return `${(c + r * Math.cos(angle)).toFixed(2)} ${(c + r * Math.sin(angle)).toFixed(2)}`;
};
export const arc = (c: number, r: number, from: number, to: number) =>
  `M ${point(c, r, from)} A ${r} ${r} 0 ${sweep * (to - from) > 180 ? 1 : 0} 1 ${point(c, r, to)}`;

/** A level as a ring: green to its mark, then warming up to red; a tick at the mark. */
export const ring = <M>(
  h: Html.H<M>,
  gauge: NonNullable<Face['gauge']>,
  diameter: number,
  dim: boolean,
  meter?: Face['meter'],
) => {
  const c = diameter / 2;
  const stroke = Math.max(3, Math.round(diameter * 0.09));
  const r = c - stroke / 2 - 1;
  const mark = gauge.mark ?? 1;
  const value = gauge.value;
  /** A ring path: its class gives its colour, or `color` when the view computes it. */
  const path = (d: string, part: string, color?: string, width = stroke) =>
    h.el('path').attrs({
      class: `deck-ring-${part}`,
      d,
      ...(color === undefined ? {} : { stroke: color }),
      'stroke-width': String(width),
      fill: 'none',
      'stroke-linecap': 'round',
    });
  // An SVG stroke can't follow its arc with a gradient: short arcs, each its colour.
  const steps = Math.max(1, Math.ceil(value * 32));
  return h.svg
    .attrs({
      width: String(diameter),
      height: String(diameter),
      viewBox: `0 0 ${diameter} ${diameter}`,
      'aria-hidden': 'true',
    })
    .class('deck-face-ring-track')
    .children(
      path(arc(c, r, 0, 1), 'track'),
      value > 0 &&
        Array.from({ length: steps }, (_, i) => {
          const from = (value * i) / steps;
          const to = (value * (i + 1)) / steps;
          return dim
            ? path(arc(c, r, from, to), 'dim')
            : path(arc(c, r, from, to), 'level', levelColor((from + to) / 2, mark));
        }),
      // The live level, a thin arc just inside, and its peak as a floating tick.
      meter !== undefined &&
        meter.level > 0.005 &&
        path(
          arc(c, r - stroke * 1.5, 0, meter.level),
          'meter',
          undefined,
          Math.max(1.5, stroke * 0.4),
        ),
      meter !== undefined &&
        meter.peak > 0.005 &&
        path(
          arc(c, r - stroke * 1.5, Math.max(0, meter.peak - 0.012), meter.peak),
          'peak',
          undefined,
          Math.max(2, stroke * 0.6),
        ),
      mark < 1 &&
        path(
          `M ${point(c, r - stroke, mark)} L ${point(c, r + stroke * 0.6, mark)}`,
          'mark',
          undefined,
          1.5,
        ),
    );
};

/** Custom properties for a style attribute: only numbers the view computes, never looks. */
export const vars = (values: Readonly<Record<string, string | number>>) =>
  Object.entries(values)
    .map(([name, value]) => `--${name}:${typeof value === 'number' ? `${value}px` : value}`)
    .join(';');

/** One line of text, scrolled slowly back and forth when it doesn't fit. */
const line = <M>(
  h: Html.H<M>,
  text: string,
  options: {
    readonly name: 'value' | 'title';
    readonly fontSize: number;
    readonly width: number | undefined;
  },
  size: Size,
  tick: number,
) => {
  const distance = excess(options.width, size);
  return h.div
    .class('deck-face-line')
    .attrs({
      ...(distance > 0 ? { 'data-scroll': '' } : {}),
      style: vars({ size: options.fontSize, scroll: distance > 0 ? scrolled(tick, distance) : 0 }),
    })
    .children(h.span.class(`deck-face-${options.name}`).children(text));
};

/**
 * A key or a touch-strip segment, drawn from a Face. The view decides what
 * is drawn and computes its numbers; deck.css decides how it looks, for the
 * device (Takumi) and the Studio alike.
 */
export const faceView = <M>(h: Html.H<M>, look: Look, size: Size) => {
  const { face, activity } = look;
  // Nothing to show (an empty mixer slot): the screen stays dark there.
  if (face.vacant === true && look.note === undefined)
    return h.div
      .class('deck-face')
      .attrs({
        'data-vacant': '',
        'data-activity': activity,
        style: vars({
          w: size.width,
          h: size.height,
          s: String(Math.min(size.width, size.height)),
        }),
      })
      .children();
  const scale = Math.min(size.width, size.height);
  const title = face.title ?? '';
  const value = look.note ?? face.value;
  const art = face.art !== undefined;
  const tick = look.tick ?? 0;
  const valueText =
    value !== undefined &&
    line(
      h,
      value,
      { name: 'value', fontSize: valueSize(face, size), width: look.widths?.value },
      size,
      tick,
    );
  const titleText =
    title !== '' &&
    line(
      h,
      title,
      { name: 'title', fontSize: titleSize(face, size), width: look.widths?.title },
      size,
      tick,
    );
  const picture = (diameter: number) =>
    face.image !== undefined
      ? h.img
          .class('deck-face-image')
          .attrs({ src: face.image, alt: '', style: vars({ d: diameter }) })
      : face.icon !== undefined && icon(h, face.icon, diameter);
  const gauge = face.gauge;
  const ringSize = Math.round(scale * (size.width > size.height * 1.4 ? 0.7 : 0.6));
  const ringValue =
    value !== undefined &&
    Math.floor(
      Math.min(
        ringSize * 0.27,
        look.widths?.ring ? (ringSize * 0.62 * ringProbe) / look.widths.ring : ringSize * 0.2,
      ),
    );
  return h.div
    .class('deck-face')
    .attrs({
      'data-activity': activity,
      'data-tone': face.tone ?? 'neutral',
      ...(art ? { 'data-art': '' } : {}),
      ...(face.gauge ? { 'data-gauge': '' } : {}),
      ...(face.fill !== undefined ? { 'data-fill': '' } : {}),
      ...(look.note !== undefined ? { 'data-note': '' } : {}),
      ...(look.background !== undefined ? { 'data-background': '' } : {}),
      ...(face.look !== undefined ? { 'data-look': face.look } : {}),
      style: [
        vars({ w: size.width, h: size.height, s: String(scale), line: lineWidth(size) }),
        ...(art ? [`background-image:url(${face.art})`] : []),
        ...(look.color === undefined ? [] : [`--accent:${look.color}`]),
        ...(look.background === undefined ? [] : [`--key:${look.background}`]),
      ].join(';'),
    })
    .children(
      // Behind everything else: the level rising from the bottom.
      face.fill !== undefined &&
        h.div
          .class('deck-face-fill')
          .attr('style', `--fill:${face.fill};--level:${loadColor(face.fill)}`)
          .children(),
      art &&
        face.icon !== undefined &&
        // A discreet badge, so the artwork stays visible.
        h.div.class('deck-face-badge').children(icon(h, face.icon, Math.round(scale * 0.13))),
      art
        ? h.div.class('deck-face-band').children(valueText, titleText)
        : gauge !== undefined
          ? [
              h.div
                .class('deck-face-ring')
                .attr('style', vars({ d: ringSize }))
                .children(
                  ring(h, gauge, ringSize, face.tone === 'danger', face.meter),
                  look.reveal === true && value !== undefined
                    ? h.span
                        .class('deck-face-ring-value')
                        .attr(
                          'style',
                          `${vars({ size: ringValue === false ? 0 : ringValue })};--level:${levelTextColor(gauge.value, gauge.mark ?? 1)}`,
                        )
                        .children(value)
                    : picture(Math.round(ringSize * 0.46)),
                ),
              titleText,
            ]
          : [picture(Math.round(scale * (value ? 0.36 : 0.44))), valueText, titleText],
      face.progress !== undefined &&
        h.div
          .class('deck-face-progress')
          .attr('style', `--progress:${face.progress}`)
          .children(h.div.class('deck-face-progress-fill').children()),
    );
};
