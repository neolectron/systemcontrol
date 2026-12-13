import { Face, Panel } from '@systemcontrol/core/contract/Face.ts';
import type { LookRule } from '@systemcontrol/core/contract/Looks.ts';
import { Canvas } from '@neolectron/effect-ui-canvas';
import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import {
  arc,
  excess,
  levelColor,
  levelTextColor,
  lineWidth,
  loadColor,
  Look,
  point,
  ringProbe,
  scrolled,
  titleSize,
  valueSize,
} from '../surfaces/FaceView.ts';
import { clip, fits } from '../surfaces/PanelView.ts';
import { iconPath, iconViewBox } from './IconPath.ts';
import * as L from './Looks.ts';
import { ImageBytes, PluginLooks } from './Queries.ts';

const bytesOf = (result: AsyncResult.AsyncResult<Uint8Array, unknown>) =>
  Option.getOrUndefined(AsyncResult.value(result));

/** A lucide icon as one path. */
export const icon = <M>(h: Canvas.H<M>, name: string, size: number, color: string) =>
  h.path.style({ ...L.icon(size, color), d: iconPath(name), viewBox: iconViewBox });

/** A level as a ring of arcs (a canvas stroke takes one colour: short arcs, each its own). */
export const ring = <M>(
  h: Canvas.H<M>,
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
  const viewBox = [0, 0, diameter, diameter] as const;
  const path = (d: string, color: string, width = stroke) =>
    h.path.style({ ...L.arc(diameter, color, width), d, viewBox });
  const steps = Math.max(1, Math.ceil(value * 32));
  return [
    path(arc(c, r, 0, 1), L.ringColors.track),
    ...(value > 0
      ? Array.from({ length: steps }, (_, i) => {
          const from = (value * i) / steps;
          const to = (value * (i + 1)) / steps;
          return path(
            arc(c, r, from, to),
            dim ? L.ringColors.dim : levelColor((from + to) / 2, mark),
          );
        })
      : []),
    meter !== undefined &&
      meter.level > 0.005 &&
      path(
        arc(c, r - stroke * 1.5, 0, meter.level),
        L.ringColors.meter,
        Math.max(1.5, stroke * 0.4),
      ),
    meter !== undefined &&
      meter.peak > 0.005 &&
      path(
        arc(c, r - stroke * 1.5, Math.max(0, meter.peak - 0.012), meter.peak),
        L.ringColors.peak,
        Math.max(2, stroke * 0.6),
      ),
    mark < 1 &&
      path(
        `M ${point(c, r - stroke, mark)} L ${point(c, r + stroke * 0.6, mark)}`,
        L.ringColors.mark,
        1.5,
      ),
  ];
};

const FaceProps = Schema.Struct({
  look: Look,
  width: Schema.Int,
  height: Schema.Int,
  surface: Schema.Literals(['key', 'screen']),
  plugin: Schema.optional(Schema.String),
});

/**
 * A key or a region's face, drawn on the canvas from a Face, as FaceView
 * draws it in HTML. Its own component so it can read the plugin's looks and
 * the face's pictures, which the shared state machines don't query.
 */
export const CanvasFace = Canvas.component({
  name: 'CanvasFace',
  props: FaceProps,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    looks: { query: PluginLooks, args: () => ({}) },
    image: {
      query: ImageBytes,
      args: ({ props }) =>
        props.look.face.image === undefined ? undefined : { url: props.look.face.image },
    },
    art: {
      query: ImageBytes,
      args: ({ props }) =>
        props.look.face.art === undefined ? undefined : { url: props.look.face.art },
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { look, width, height, surface, plugin } = h.props;
    const size = { width, height };
    const { face, activity } = look;
    const s = Math.min(width, height);
    const rules: ReadonlyArray<LookRule> =
      plugin === undefined
        ? []
        : (Option.getOrUndefined(AsyncResult.value(h.queries.looks))?.[plugin] ?? []);
    const state: L.FaceState = {
      surface,
      activity,
      gauge: face.gauge !== undefined,
      art: face.art !== undefined,
      vacant: face.vacant === true && look.note === undefined,
      look: face.look,
      background: look.background,
      s,
    };
    const box = h.box.style(L.face(state, rules));
    if (state.vacant) return box.children();
    const accent = L.accentOf(face.tone, activity, look.color);
    const title = face.title ?? '';
    const value = look.note ?? face.value;
    const art = face.art !== undefined;
    const tick = look.tick ?? 0;
    const textLine = (text: string, name: 'value' | 'title', fontSize: number, color: string) => {
      const distance = excess(look.widths?.[name], size);
      return h.box.style(L.line(lineWidth(size), distance > 0)).children(
        h.text
          .style(
            L.text({
              size: fontSize,
              bold: name === 'value',
              color,
              scroll: distance > 0 ? scrolled(tick, distance) : 0,
            }),
          )
          .children(text),
      );
    };
    const valueText =
      value !== undefined &&
      textLine(
        value,
        'value',
        valueSize(face, size),
        look.note !== undefined ? L.palette.muted : art ? L.palette.text : accent,
      );
    const titleText =
      title !== '' &&
      textLine(
        title,
        'title',
        titleSize(face, size),
        face.gauge !== undefined || art ? L.palette.soft : L.palette.muted,
      );
    const image = bytesOf(h.queries.image);
    const picture = (diameter: number) =>
      face.image !== undefined
        ? image !== undefined && h.image.style({ ...L.pictureStyle(diameter), src: image })
        : face.icon !== undefined && icon(h, face.icon, diameter, accent);
    const gauge = face.gauge;
    const ringSize = Math.round(s * (width > height * 1.4 ? 0.7 : 0.6));
    const ringValue =
      value !== undefined &&
      Math.floor(
        Math.min(
          ringSize * 0.27,
          look.widths?.ring ? (ringSize * 0.62 * ringProbe) / look.widths.ring : ringSize * 0.2,
        ),
      );
    const artwork = bytesOf(h.queries.art);
    return box.children(
      face.fill !== undefined &&
        h.box.style(L.fill(width, height, face.fill, loadColor(face.fill), surface)).children(),
      art && artwork !== undefined && h.image.style({ ...L.artStyle(surface), src: artwork }),
      art &&
        face.icon !== undefined &&
        h.box.style(L.badge(s)).children(icon(h, face.icon, Math.round(s * 0.13), L.palette.text)),
      art
        ? h.box.style(L.band(width, s, surface)).children(valueText, titleText)
        : gauge !== undefined
          ? [
              h.box.style(L.ring(ringSize)).children(
                ...ring(h, gauge, ringSize, face.tone === 'danger', face.meter),
                look.reveal === true && value !== undefined
                  ? h.text
                      .style(
                        L.text({
                          size: ringValue === false ? 0 : ringValue,
                          bold: true,
                          color:
                            face.tone === 'danger'
                              ? L.palette.danger
                              : levelTextColor(gauge.value, gauge.mark ?? 1),
                          lineHeight: 'normal',
                        }),
                      )
                      .children(value)
                  : picture(Math.round(ringSize * 0.46)),
              ),
              titleText,
            ]
          : [picture(Math.round(s * (value ? 0.36 : 0.44))), valueText, titleText],
      face.progress !== undefined &&
        h.box
          .style(L.progress(width, s))
          .children(h.box.style(L.progressFill(face.progress, s, accent)).children()),
    );
  },
});

const PanelProps = Schema.Struct({
  panel: Panel,
  width: Schema.Int,
  height: Schema.Int,
  note: Schema.optional(Schema.String),
  turning: Schema.optional(Face),
  plugin: Schema.optional(Schema.String),
});

/** A panel across segments, as PanelView draws it in HTML. */
export const CanvasPanel = Canvas.component({
  name: 'CanvasPanel',
  props: PanelProps,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    looks: { query: PluginLooks, args: () => ({}) },
    art: {
      query: ImageBytes,
      args: ({ props }) => (props.panel.art === undefined ? undefined : { url: props.panel.art }),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { panel, width, height, note, turning, plugin } = h.props;
    const pad = Math.round(height * 0.1);
    const picture = height - 2 * pad;
    const text = width - picture - 3 * pad;
    const title = Math.round(height * 0.24);
    const lineSize = Math.round(height * 0.16);
    const accent = L.toneColor(panel.tone ?? 'active');
    const rules = (
      plugin === undefined
        ? []
        : (Option.getOrUndefined(AsyncResult.value(h.queries.looks))?.[plugin] ?? [])
    )
      // A panel takes only the rules for its own look: the others are about faces.
      .filter((rule) => rule.when?.look !== undefined && rule.when.look === panel.look)
      .map((rule) => rule.face);
    const d = Math.round(picture * 0.86);
    const gauge =
      turning?.gauge !== undefined &&
      h.box.style(L.panelGauge).children(
        h.box
          .style(L.panelGaugeRing(picture, d))
          .children(...ring(h, turning.gauge, d, turning.tone === 'danger', turning.meter)),
        turning.value !== undefined &&
          h.text
            .style(
              L.text({
                size: Math.round(picture * 0.2),
                bold: true,
                color: L.palette.text,
                lineHeight: 'normal',
              }),
            )
            .children(turning.value),
      );
    const artwork = bytesOf(h.queries.art);
    const subtitle = note ?? panel.subtitle;
    return h.box.style(L.panel(pad, rules)).children(
      h.box
        .style(L.panelPicture(picture, panel.art !== undefined))
        .children(
          panel.art !== undefined
            ? [artwork !== undefined && h.image.style({ ...L.panelArt, src: artwork }), gauge]
            : gauge || icon(h, panel.icon ?? 'circle-dot', Math.round(picture * 0.55), accent),
        ),
      h.box.style(L.panelText(text, pad)).children(
        h.text
          .style(L.text({ size: title, bold: true, color: L.palette.text, lineHeight: 1.1 }))
          .children(clip(panel.title, fits(text, title))),
        subtitle !== undefined &&
          h.text
            .style(L.text({ size: lineSize, bold: false, color: L.palette.muted, lineHeight: 1.1 }))
            .children(clip(subtitle, fits(text, lineSize))),
        (panel.progress !== undefined || panel.detail !== undefined) &&
          h.box.style(L.panelMeter(text, pad)).children(
            panel.progress !== undefined &&
              h.box
                .style(L.panelProgress)
                .children(h.box.style(L.panelProgressFill(panel.progress, accent)).children()),
            panel.detail !== undefined &&
              h.text
                .style(
                  L.text({
                    size: lineSize * 0.9,
                    bold: false,
                    color: L.palette.muted,
                    lineHeight: 'normal',
                  }),
                )
                .children(panel.detail),
          ),
      ),
    );
  },
});
