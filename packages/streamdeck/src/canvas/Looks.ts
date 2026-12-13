import * as Json from '@systemcontrol/core/contract/Json.ts';
import type { LookRule } from '@systemcontrol/core/contract/Looks.ts';
import type { Tone } from '@systemcontrol/core/contract/Face.ts';
import { fromPaintStyle, type PaintedStyle } from '@neolectron/effect-ui-canvas/yumcss';
import { createCss } from 'yumcss/canvas';
import type { Activity } from '../surfaces/FaceView.ts';
import { families } from './Fonts.ts';

/**
 * deck.css, as yumcss style objects lowered to effect-ui-canvas props. Every
 * look of a canvas surface comes from here (or from a plugin's `looks`); the
 * views compute only numbers, as with deck.css.
 */
const css = createCss();

/** A CSS style object, as yumcss takes it. */
// oxlint-disable-next-line systemcontrol/schema-data -- yumcss's own input shape, open by design; plugin rules arrive as `LookRule` Schemas.
export type Css = Readonly<Record<string, string | number | undefined>>;

const lowered = new Map<string, PaintedStyle>();
/**
 * CSS objects merged (the last wins per property) and lowered once: a view
 * renders often, and parsing the same CSS again would cost each render.
 */
export const style = (...styles: ReadonlyArray<Css | false | undefined>): PaintedStyle => {
  const kept = styles.filter((each): each is Css => each !== false && each !== undefined);
  const key = Json.stringify(kept);
  const found = lowered.get(key);
  if (found !== undefined) return found;
  // yumcss types its input as csstype's properties; ours are the same objects, typed loosely.
  const next = fromPaintStyle(css(...(kept as unknown as ReadonlyArray<never>)));
  if (lowered.size > 4096) lowered.clear();
  lowered.set(key, next);
  return next;
};

const px = (value: number) => `${value}px`;

/** The palette (deck.css `--…`). */
export const palette = {
  deckBackground: '#16171c',
  key: '#24262e',
  keyPressed: '#33363f',
  keyEmpty: '#1c1d23',
  text: '#f2f3f5',
  muted: '#9a9fab',
  soft: '#d8dbe2',
  neutral: '#c9ccd4',
  active: '#7cb4ff',
  positive: '#6fd39a',
  warning: '#f0c36b',
  danger: '#ff8a80',
  strip: '#000',
  track: '#3a3c46',
} as const;
export const keyRadius = 10;

export const toneColor = (tone: Tone | undefined) => palette[tone ?? 'neutral'];

/** A face's accent: its tone, then what it is doing, then a colour set on the surface. */
export const accentOf = (tone: Tone | undefined, activity: Activity, color: string | undefined) =>
  color ??
  (activity === 'running'
    ? palette.warning
    : activity === 'failed'
      ? palette.danger
      : toneColor(tone));

// oxlint-disable-next-line systemcontrol/schema-data -- a view's local arguments, never decoded or sent anywhere.
export interface FaceState {
  readonly surface: 'key' | 'screen';
  readonly activity: Activity;
  readonly gauge: boolean;
  readonly art: boolean;
  readonly vacant: boolean;
  readonly look: string | undefined;
  readonly background: string | undefined;
  readonly s: number;
}

const matches = (rule: LookRule, state: FaceState) => {
  const when = rule.when;
  return (
    when === undefined ||
    ((when.look === undefined || when.look === state.look) &&
      (when.gauge === undefined || when.gauge === state.gauge) &&
      (when.activity === undefined || when.activity === state.activity) &&
      (when.surface === undefined || when.surface === state.surface))
  );
};

/** The face box: deck.css's `.deck-face` rules, then the plugin's rules that match it. */
export const face = (state: FaceState, rules: ReadonlyArray<LookRule>) => {
  const { surface, activity } = state;
  const pressed = activity === 'pressed';
  const own = state.background ?? palette.key;
  const background =
    surface === 'key'
      ? pressed
        ? palette.keyPressed
        : own
      : state.vacant
        ? palette.strip
        : pressed || state.background !== undefined
          ? own
          : palette.strip;
  return style(
    {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: '0px',
      alignSelf: 'stretch',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: state.art ? 'flex-end' : 'center',
      gap: px(state.s * (state.gauge ? 0.02 : 0.04)),
      position: 'relative',
      overflow: 'hidden',
      backgroundColor: background,
    },
    surface === 'key' && { borderRadius: px(keyRadius) },
    ...rules.filter((rule) => !state.vacant && matches(rule, state)).map((rule) => rule.face),
  );
};

/** The surface box a key or a region is drawn in, where the device shows it. */
export const surfaceBox = (
  at: { x: number; y: number; width: number; height: number },
  screen: boolean,
) =>
  style({
    position: 'absolute',
    left: px(at.x),
    top: px(at.y),
    width: px(at.width),
    height: px(at.height),
    flexDirection: 'row',
    backgroundColor: screen ? palette.strip : undefined,
  });

export const emptyKey = style({
  flexGrow: 1,
  alignSelf: 'stretch',
  backgroundColor: palette.keyEmpty,
  borderRadius: px(keyRadius),
});

/** A line of text, its own width, scrolled when it doesn't fit. */
export const line = (width: number, scroll: boolean) =>
  style({
    width: px(width),
    flexDirection: 'row',
    justifyContent: scroll ? 'flex-start' : 'center',
    overflow: 'hidden',
  });

export const text = (options: {
  readonly size: number;
  readonly bold: boolean;
  readonly color: string;
  readonly scroll?: number;
  readonly lineHeight?: number | string;
}) =>
  style({
    fontFamily: options.bold ? families.bold : families.regular,
    fontSize: px(options.size),
    fontWeight: options.bold ? 700 : 400,
    lineHeight: options.lineHeight ?? 1.15,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    color: options.color,
    marginLeft: options.scroll ? px(-options.scroll) : undefined,
  });

export const icon = (size: number, color: string) =>
  style({
    width: px(size),
    height: px(size),
    flexShrink: 0,
    // No `fill: 'none'`: effect-ui-canvas reads it as a colour, which Skia ignores, and fills black.
    stroke: color,
    strokeWidth: '1.75px',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  });

export const pictureStyle = (size: number) =>
  style({ width: px(size), height: px(size), flexShrink: 0, objectFit: 'fill' });

/** Artwork filling the face, under its band. */
export const artStyle = (surface: 'key' | 'screen') =>
  style({
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    borderRadius: surface === 'key' ? px(keyRadius) : undefined,
  });

export const band = (w: number, s: number, surface: 'key' | 'screen') =>
  style({
    width: px(w),
    flexDirection: 'column',
    alignItems: 'center',
    gap: '2px',
    padding: `${px(s * 0.16)} 0 ${px(s * 0.06)}`,
    backgroundImage: 'linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.85))',
    // The face's clip is square: the band rounds its own bottom corners.
    borderRadius: surface === 'key' ? `0 0 ${px(keyRadius)} ${px(keyRadius)}` : undefined,
  });

export const badge = (s: number) =>
  style({
    position: 'absolute',
    top: px(s * 0.05),
    left: px(s * 0.05),
    width: px(s * 0.22),
    height: px(s * 0.22),
    borderRadius: px(s * 0.11),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  });

export const ring = (d: number) =>
  style({
    width: px(d),
    height: px(d),
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  });

export const ringColors = {
  track: palette.track,
  dim: '#8a8d98',
  meter: 'rgba(255, 255, 255, 0.38)',
  peak: 'rgba(255, 255, 255, 0.85)',
  mark: '#d8d9df',
} as const;

/** One arc of the ring: a path over the whole ring's box. */
export const arc = (d: number, color: string, width: number) =>
  style({
    position: 'absolute',
    left: 0,
    top: 0,
    width: px(d),
    height: px(d),
    stroke: color,
    strokeWidth: px(width),
    strokeLinecap: 'round',
  });

export const progress = (w: number, s: number) =>
  style({
    position: 'absolute',
    left: px(w * 0.12),
    top: px(s * 0.1),
    width: px(w * 0.76),
    height: px(s * 0.07),
    borderRadius: px(s * 0.035),
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    flexDirection: 'row',
  });

/** The bar's fill; the track's clip is square, so it rounds its own left end. */
export const progressFill = (fraction: number, s: number, color: string) =>
  style({
    width: `${fraction * 100}%`,
    height: '100%',
    backgroundColor: color,
    borderRadius: `${px(s * 0.035)} 0 0 ${px(s * 0.035)}`,
  });

export const fill = (
  w: number,
  h: number,
  fraction: number,
  color: string,
  surface: 'key' | 'screen',
) =>
  style({
    // The face's clip is square: the level rounds the key's bottom corners itself.
    borderRadius: surface === 'key' ? `0 0 ${px(keyRadius)} ${px(keyRadius)}` : undefined,
    position: 'absolute',
    left: 0,
    bottom: 0,
    width: px(w),
    height: px(fraction * h),
    backgroundColor: color,
    opacity: 0.38,
  });

// ── Panels ──────────────────────────────────────────────────────────

export const panel = (pad: number, rules: ReadonlyArray<Css>) =>
  style(
    {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: '0px',
      alignSelf: 'stretch',
      marginLeft: '2px',
      marginRight: '2px',
      borderRadius: px(10),
      backgroundColor: palette.key,
      flexDirection: 'row',
      alignItems: 'center',
      gap: px(pad),
      padding: px(pad),
      overflow: 'hidden',
    },
    ...rules,
  );

export const panelPicture = (size: number, art: boolean) =>
  style({
    width: px(size),
    height: px(size),
    flexShrink: 0,
    borderRadius: '6px',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: art ? undefined : palette.deckBackground,
  });

export const panelArt = style({
  position: 'absolute',
  left: 0,
  top: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  borderRadius: '6px',
});

export const panelGauge = style({
  position: 'absolute',
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'rgba(10, 12, 17, 0.78)',
  borderRadius: '6px',
});

export const panelGaugeRing = (picture: number, d: number) =>
  style({
    position: 'absolute',
    left: px((picture - d) / 2),
    top: px((picture - d) / 2),
    width: px(d),
    height: px(d),
  });

export const panelText = (width: number, pad: number) =>
  style({
    width: px(width),
    flexDirection: 'column',
    justifyContent: 'center',
    gap: px(pad * 0.5),
  });

export const panelMeter = (width: number, pad: number) =>
  style({
    width: px(width),
    flexDirection: 'row',
    alignItems: 'center',
    gap: px(pad),
    marginTop: '2px',
  });

export const panelProgress = style({
  flexGrow: 1,
  height: '5px',
  borderRadius: '3px',
  backgroundColor: palette.track,
  overflow: 'hidden',
  flexDirection: 'row',
});

export const panelProgressFill = (fraction: number, color: string) =>
  style({
    width: `${fraction * 100}%`,
    height: '5px',
    backgroundColor: color,
    borderRadius: '3px 0 0 3px',
  });

/** Nothing drawn: a knob, which has no screen of its own. */
export const hidden = style({ display: 'none' });
