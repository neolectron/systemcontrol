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
}

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/**
 * A key or a touch-strip segment, drawn from a Face. Inline styles only and
 * flexbox layout, so Takumi on the deck and the browser draw it alike.
 */
export const faceView = <M>(
  h: Html.H<M>,
  look: Look,
  size: { readonly width: number; readonly height: number },
) => {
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
  const picture = Math.round(scale * (value ? 0.36 : 0.44));
  const valueText =
    value !== undefined &&
    h.span
      .style({
        fontSize: `${Math.round(scale * (art ? 0.13 : 0.17))}px`,
        fontWeight: '700',
        color: look.note ? palette.muted : art ? palette.text : accent,
        lineHeight: '1.1',
        whiteSpace: 'nowrap',
      })
      .children(clip(value, art ? 13 : 10));
  const titleText =
    title !== '' &&
    h.span
      .style({
        fontSize: `${Math.round(scale * (art ? 0.11 : 0.13))}px`,
        color: art ? '#d8dbe2' : palette.muted,
        lineHeight: '1.1',
        whiteSpace: 'nowrap',
        maxWidth: `${size.width - 8}px`,
        overflow: 'hidden',
      })
      .children(clip(title, art ? 15 : 12));
  return h.div
    .style({
      width: `${size.width}px`,
      height: `${size.height}px`,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: art ? 'flex-end' : 'center',
      gap: `${Math.round(scale * 0.04)}px`,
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
      art
        ? h.div
            .style({
              width: `${size.width}px`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              padding: `${Math.round(scale * 0.18)}px 4px ${Math.round(scale * 0.06)}px`,
              backgroundImage: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.85))',
            })
            .children(valueText, titleText)
        : [
            face.image !== undefined
              ? h.img
                  .attrs({ src: face.image, alt: '' })
                  .style({ width: `${picture}px`, height: `${picture}px` })
              : face.icon !== undefined && icon(h, face.icon, picture, accent),
            valueText,
            titleText,
          ],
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
