import type { Face, Panel } from '@systemcontrol/core/contract/Face.ts';
import type { Html } from 'effect/ui/html';
import { ring, vars } from './FaceView.ts';
import { icon } from './Icon.ts';

export const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, Math.max(1, length - 1))}…` : text;

/** How many characters of a line fit, at a font size, in a width. */
export const fits = (width: number, size: number) => Math.max(4, Math.floor(width / (size * 0.56)));

/**
 * A panel across several screen segments: artwork or an icon at the left,
 * then the title, the subtitle, a detail and a progress bar. The view sizes
 * it; deck.css styles it.
 */
export const panelView = <M>(
  h: Html.H<M>,
  panel: Panel,
  size: { readonly width: number; readonly height: number },
  note?: string,
  /** A knob under the panel is turning: its gauge, over the picture, with its value. */
  turning?: Face,
) => {
  const pad = Math.round(size.height * 0.1);
  const picture = size.height - 2 * pad;
  const text = size.width - picture - 3 * pad;
  const title = Math.round(size.height * 0.24);
  const line = Math.round(size.height * 0.16);
  const gauge =
    turning?.gauge !== undefined &&
    h.div
      .class('deck-panel-gauge')
      .attr('style', vars({ d: Math.round(picture * 0.86) }))
      .children(
        ring(
          h,
          turning.gauge,
          Math.round(picture * 0.86),
          turning.tone === 'danger',
          turning.meter,
        ),
        turning.value !== undefined &&
          h.span
            .class('deck-panel-gauge-value')
            .attr('style', vars({ size: Math.round(picture * 0.2) }))
            .children(turning.value),
      );
  return h.div
    .class('deck-panel')
    .attrs({
      'data-tone': panel.tone ?? 'active',
      ...(panel.look !== undefined ? { 'data-look': panel.look } : {}),
      style: vars({
        w: size.width,
        h: size.height,
        pad,
        picture,
        'text-w': text,
        'title-size': title,
        'line-size': line,
      }),
    })
    .children(
      panel.art !== undefined
        ? h.div
            .class('deck-panel-art')
            .attr('style', `background-image:url(${panel.art})`)
            .children(gauge)
        : h.div
            .class('deck-panel-icon')
            .children(gauge || icon(h, panel.icon ?? 'circle-dot', Math.round(picture * 0.55))),
      h.div
        .class('deck-panel-text')
        .children(
          h.span.class('deck-panel-title').children(clip(panel.title, fits(text, title))),
          (note ?? panel.subtitle) !== undefined &&
            h.span
              .class('deck-panel-subtitle')
              .children(clip(note ?? panel.subtitle ?? '', fits(text, line))),
          (panel.progress !== undefined || panel.detail !== undefined) &&
            h.div
              .class('deck-panel-meter')
              .children(
                panel.progress !== undefined &&
                  h.div
                    .class('deck-panel-progress')
                    .attr('style', `--progress:${panel.progress}`)
                    .children(h.div.children()),
                panel.detail !== undefined &&
                  h.span.class('deck-panel-detail').children(panel.detail),
              ),
        ),
    );
};
