import type { Panel } from '@systemcontrol/core/Face.ts';
import type { Html } from 'effect/ui/html';
import { icon } from './Icon.ts';
import { palette } from './FaceView.ts';

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, Math.max(1, length - 1))}…` : text;

/** How many characters of a line fit, at a font size, in a width. */
const fits = (width: number, size: number) => Math.max(4, Math.floor(width / (size * 0.56)));

/**
 * A panel across several screen segments: artwork or an icon at the left,
 * then the title, the subtitle, a detail and a progress bar. Inline styles
 * and flexbox only, so the device and the browser draw it alike.
 */
export const panelView = <M>(
  h: Html.H<M>,
  panel: Panel,
  size: { readonly width: number; readonly height: number },
  note?: string,
) => {
  const pad = Math.round(size.height * 0.1);
  const picture = size.height - 2 * pad;
  const text = size.width - picture - 3 * pad;
  const accent = palette.tones[panel.tone ?? 'active'];
  const title = Math.round(size.height * 0.24);
  const line = Math.round(size.height * 0.16);
  return h.div
    .style({
      width: `${size.width}px`,
      height: `${size.height}px`,
      display: 'flex',
      alignItems: 'center',
      gap: `${pad}px`,
      padding: `${pad}px`,
      boxSizing: 'border-box',
      background: 'linear-gradient(90deg, #2a2c35, #1d1e24)',
      color: palette.text,
      fontFamily: 'Liberation Sans, sans-serif',
      overflow: 'hidden',
    })
    .children(
      panel.art !== undefined
        ? h.div
            .style({
              width: `${picture}px`,
              height: `${picture}px`,
              flexShrink: '0',
              borderRadius: '6px',
              backgroundImage: `url(${panel.art})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            })
            .children()
        : h.div
            .style({
              width: `${picture}px`,
              height: `${picture}px`,
              flexShrink: '0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '6px',
              background: '#16171c',
            })
            .children(icon(h, panel.icon ?? 'circle-dot', Math.round(picture * 0.55), accent)),
      h.div
        .style({
          width: `${text}px`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: `${Math.round(pad * 0.5)}px`,
        })
        .children(
          h.span
            .style({
              fontSize: `${title}px`,
              fontWeight: '700',
              whiteSpace: 'nowrap',
              lineHeight: '1.1',
            })
            .children(clip(panel.title, fits(text, title))),
          (note ?? panel.subtitle) !== undefined &&
            h.span
              .style({
                fontSize: `${line}px`,
                color: palette.muted,
                whiteSpace: 'nowrap',
                lineHeight: '1.1',
              })
              .children(clip(note ?? panel.subtitle ?? '', fits(text, line))),
          (panel.progress !== undefined || panel.detail !== undefined) &&
            h.div
              .style({
                width: `${text}px`,
                display: 'flex',
                alignItems: 'center',
                gap: `${pad}px`,
                marginTop: '2px',
              })
              .children(
                panel.progress !== undefined &&
                  h.div
                    .style({
                      flexGrow: '1',
                      height: '5px',
                      borderRadius: '3px',
                      background: '#3a3c46',
                      overflow: 'hidden',
                      display: 'flex',
                    })
                    .children(
                      h.div
                        .style({
                          width: `${Math.round(panel.progress * 100)}%`,
                          height: '5px',
                          background: accent,
                        })
                        .children(),
                    ),
                panel.detail !== undefined &&
                  h.span
                    .style({
                      fontSize: `${Math.round(line * 0.9)}px`,
                      color: palette.muted,
                      whiteSpace: 'nowrap',
                    })
                    .children(panel.detail),
              ),
        ),
    );
};
