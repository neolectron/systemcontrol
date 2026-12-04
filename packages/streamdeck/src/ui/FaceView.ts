import type { Face, Tone } from '@systemcontrol/core/Face.ts';
import type { Html } from 'effect/ui/html';
import { icon } from './Icon.ts';

/** The deck palette, shared by the device and the web preview. */
export const palette = {
  background: '#16171c',
  key: '#24262e',
  text: '#f2f3f5',
  muted: '#9a9fab',
  tones: {
    neutral: '#c9ccd4',
    active: '#7cb4ff',
    positive: '#6fd39a',
    warning: '#f0c36b',
    danger: '#ff8a80',
  } satisfies Record<Tone, string>,
} as const;

export type Activity = 'idle' | 'pressed' | 'running' | 'failed';

export interface Look {
  readonly face: Face;
  /** Shown when the face is unavailable or still loading. */
  readonly note?: string | undefined;
  readonly activity: Activity;
  /** Steps of the slow scroll of lines that don't fit; 0 keeps them at their start. */
  readonly tick?: number | undefined;
  /**
   * A gauge shows its value inside the ring instead of the icon, such as
   * while its knob turns; otherwise the ring holds the icon alone.
   */
  readonly reveal?: boolean | undefined;
}

type Size = { readonly width: number; readonly height: number };

/** Liberation Sans averages a little over half an em per character, bold a little more. */
const textWidth = (text: string, fontSize: number, bold: boolean) =>
  Math.ceil(text.length * fontSize * (bold ? 0.6 : 0.55));

const scaleOf = (size: Size) => Math.min(size.width, size.height);
const valueSize = (face: Face, size: Size) =>
  Math.round(scaleOf(size) * (face.art !== undefined ? 0.14 : 0.17));
const titleSize = (face: Face, size: Size) =>
  Math.round(scaleOf(size) * (face.art !== undefined ? 0.11 : face.gauge ? 0.15 : 0.13));
const lineWidth = (size: Size) => size.width - 10;

/** Pixels of a line that don't fit, 0 when it fits. */
const excess = (text: string | undefined, fontSize: number, bold: boolean, size: Size) =>
  text === undefined ? 0 : Math.max(0, textWidth(text, fontSize, bold) - lineWidth(size));

/**
 * Whether a line of the face doesn't fit, so the view ticks to scroll it
 * slowly back and forth.
 */
export const overflow = (look: Pick<Look, 'face' | 'note'>, size: Size) => {
  const value = look.note ?? look.face.value;
  return Math.max(
    look.face.gauge === undefined ? excess(value, valueSize(look.face, size), true, size) : 0,
    excess(look.face.title, titleSize(look.face, size), false, size),
  );
};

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

const boost = { yellow: [255, 220, 40], orange: [255, 145, 30], red: [255, 55, 55] } as const;
/** The colour of a level past the nominal mark: yellow, then orange, then red at the top. */
const boostColor = (amount: number) => {
  const [from, to, t] =
    amount < 0.5
      ? [boost.yellow, boost.orange, amount * 2]
      : [boost.orange, boost.red, amount * 2 - 1];
  return `rgb(${from.map((channel, i) => Math.round(channel + ((to[i] ?? channel) - channel) * t)).join(',')})`;
};

const nominal = '#38e51e';
/** The ring sweeps 270°, open at the bottom. */
const start = 135;
const sweep = 270;
const point = (c: number, r: number, fraction: number) => {
  const angle = ((start + sweep * fraction) * Math.PI) / 180;
  return `${(c + r * Math.cos(angle)).toFixed(2)} ${(c + r * Math.sin(angle)).toFixed(2)}`;
};
const arc = (c: number, r: number, from: number, to: number) =>
  `M ${point(c, r, from)} A ${r} ${r} 0 ${sweep * (to - from) > 180 ? 1 : 0} 1 ${point(c, r, to)}`;

/** A level as a ring: green to its mark, then warming up to red; a tick at the mark. */
const ring = <M>(
  h: Html.H<M>,
  gauge: NonNullable<Face['gauge']>,
  diameter: number,
  dim: boolean,
) => {
  const c = diameter / 2;
  const stroke = Math.max(3, Math.round(diameter * 0.09));
  const r = c - stroke / 2 - 1;
  const mark = gauge.mark ?? 1;
  const value = gauge.value;
  const path = (d: string, color: string, width = stroke) =>
    h.el('path').attrs({
      d,
      stroke: color,
      'stroke-width': String(width),
      fill: 'none',
      'stroke-linecap': 'round',
    });
  const steps = mark < 1 && value > mark ? Math.ceil(((value - mark) / (1 - mark)) * 12) : 0;
  return h.svg
    .attrs({
      width: String(diameter),
      height: String(diameter),
      viewBox: `0 0 ${diameter} ${diameter}`,
      'aria-hidden': 'true',
    })
    .style({ position: 'absolute', left: '0px', top: '0px' })
    .children(
      path(arc(c, r, 0, 1), '#3a3c46'),
      value > 0 && path(arc(c, r, 0, Math.min(value, mark)), dim ? '#8a8d98' : nominal),
      ...Array.from({ length: steps }, (_, i) => {
        const from = mark + ((value - mark) * i) / steps;
        const to = mark + ((value - mark) * (i + 1)) / steps;
        return path(arc(c, r, from, to), dim ? '#8a8d98' : boostColor((to - mark) / (1 - mark)));
      }),
      mark < 1 &&
        path(
          `M ${point(c, r - stroke, mark)} L ${point(c, r + stroke * 0.6, mark)}`,
          '#d8d9df',
          1.5,
        ),
    );
};

/** One line of text, scrolled slowly back and forth when it doesn't fit. */
const line = <M>(
  h: Html.H<M>,
  text: string,
  options: { readonly fontSize: number; readonly color: string; readonly bold: boolean },
  size: Size,
  tick: number,
) => {
  const distance = excess(text, options.fontSize, options.bold, size);
  return h.div
    .style({
      width: `${lineWidth(size)}px`,
      display: 'flex',
      justifyContent: distance > 0 ? 'flex-start' : 'center',
      overflow: 'hidden',
    })
    .children(
      h.span
        .style({
          fontSize: `${options.fontSize}px`,
          fontWeight: options.bold ? '700' : '400',
          color: options.color,
          lineHeight: '1.15',
          whiteSpace: 'nowrap',
          flexShrink: '0',
          marginLeft: `${-(distance > 0 ? scrolled(tick, distance) : 0)}px`,
        })
        .children(text),
    );
};

/**
 * A key or a touch-strip segment, drawn from a Face. Inline styles only and
 * flexbox layout, so Takumi on the deck and the browser draw it alike.
 */
export const faceView = <M>(h: Html.H<M>, look: Look, size: Size) => {
  const { face, activity } = look;
  const tone = palette.tones[face.tone ?? 'neutral'];
  const scale = Math.min(size.width, size.height);
  const accent =
    activity === 'failed'
      ? palette.tones.danger
      : activity === 'running'
        ? palette.tones.warning
        : tone;
  const title = face.title ?? '';
  const value = look.note ?? face.value;
  const art = face.art !== undefined;
  const tick = look.tick ?? 0;
  const valueText =
    value !== undefined &&
    line(
      h,
      value,
      {
        fontSize: valueSize(face, size),
        color: look.note ? palette.muted : art ? palette.text : accent,
        bold: true,
      },
      size,
      tick,
    );
  const titleText =
    title !== '' &&
    line(
      h,
      title,
      {
        fontSize: titleSize(face, size),
        color: art ? '#d8dbe2' : face.gauge ? '#d8dbe2' : palette.muted,
        bold: false,
      },
      size,
      tick,
    );
  const picture = (diameter: number) =>
    face.image !== undefined
      ? h.img
          .attrs({ src: face.image, alt: '' })
          .style({ width: `${diameter}px`, height: `${diameter}px` })
      : face.icon !== undefined && icon(h, face.icon, diameter, accent);
  const gauge = face.gauge;
  const ringSize = Math.round(scale * (size.width > size.height * 1.4 ? 0.7 : 0.6));
  return h.div
    .style({
      width: `${size.width}px`,
      height: `${size.height}px`,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: art ? 'flex-end' : 'center',
      gap: `${Math.round(scale * (gauge ? 0.02 : 0.04))}px`,
      position: 'relative',
      overflow: 'hidden',
      background: activity === 'pressed' ? '#33363f' : palette.key,
      color: palette.text,
      fontFamily: 'Liberation Sans, sans-serif',
      ...(art
        ? {
            backgroundImage: `url(${face.art})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }
        : {}),
    })
    .children(
      art &&
        face.icon !== undefined &&
        // A discreet badge, so the artwork stays visible.
        h.div
          .style({
            position: 'absolute',
            top: `${Math.round(scale * 0.05)}px`,
            left: `${Math.round(scale * 0.05)}px`,
            width: `${Math.round(scale * 0.22)}px`,
            height: `${Math.round(scale * 0.22)}px`,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.55)',
          })
          .children(icon(h, face.icon, Math.round(scale * 0.13), '#f2f3f5')),
      art
        ? h.div
            .style({
              width: `${size.width}px`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              padding: `${Math.round(scale * 0.16)}px 0px ${Math.round(scale * 0.06)}px`,
              backgroundImage: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.85))',
            })
            .children(valueText, titleText)
        : gauge !== undefined
          ? [
              h.div
                .style({
                  width: `${ringSize}px`,
                  height: `${ringSize}px`,
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: '0',
                })
                .children(
                  ring(h, gauge, ringSize, face.tone === 'danger'),
                  look.reveal === true && value !== undefined
                    ? h.span
                        .style({
                          fontSize: `${Math.round(Math.min(ringSize * 0.27, (ringSize * 0.62) / (value.length * 0.6)))}px`,
                          fontWeight: '700',
                          whiteSpace: 'nowrap',
                          color: look.note
                            ? palette.muted
                            : face.tone === 'danger'
                              ? palette.tones.danger
                              : palette.text,
                        })
                        .children(value)
                    : picture(Math.round(ringSize * 0.46)),
                ),
              titleText,
            ]
          : [picture(Math.round(scale * (value ? 0.36 : 0.44))), valueText, titleText],
      face.progress !== undefined &&
        h.div
          .style({
            position: 'absolute',
            left: '0px',
            bottom: '0px',
            height: `${Math.max(3, Math.round(scale * 0.04))}px`,
            width: `${Math.round(size.width * face.progress)}px`,
            background: accent,
          })
          .children(),
    );
};
