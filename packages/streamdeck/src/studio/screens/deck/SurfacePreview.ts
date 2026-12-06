import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { stripDials, withPreset } from '../../../profile/Presets.ts';
import { Dial, PresetRef, Tile } from '../../../profile/Profile.ts';
import { shown as dialShows } from '../../../surfaces/DeckKnob.ts';
import { shown as keyShows } from '../../../surfaces/DeckKey.ts';
import { faceView, vars, type Look } from '../../../surfaces/FaceView.ts';
import { StudioFace, StudioPreset, StudioVars } from '../../rpc/Queries.ts';
import { styled } from '../../../surfaces/Styled.ts';

/**
 * A key or dial segment of the draft, drawn exactly as the device draws it:
 * the same `faceView`, with the live face of what it shows and its own label
 * and icon on top. A preset tile is resolved as the engine resolves it, so an
 * unconfigured one shows "Set up" here too.
 */
/** The surface the preview draws: its own, else what the page's strip app puts there. */
const shownSurface = (
  props: {
    readonly surface?: Tile | Dial | undefined;
    readonly strip?: { readonly index: number } | undefined;
  },
  resolved: Resolved | undefined,
): Tile | Dial | undefined =>
  props.surface ??
  (props.strip === undefined || resolved === undefined
    ? undefined
    : stripDials(resolved, {})[String(props.strip.index)]);

export const SurfacePreviewNoDeps = Html.component({
  name: 'SurfacePreview',
  props: Schema.Struct({
    kind: Schema.Literals(['key', 'dial']),
    surface: Schema.optional(Schema.Union([Tile, Dial])),
    /** For a dial the page's strip app fills: the strip, and this dial's place in it. */
    strip: Schema.optional(
      Schema.Struct({ preset: PresetRef, index: Schema.Int, dials: Schema.Int }),
    ),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    resolved: {
      query: StudioPreset,
      args: ({ props }) =>
        props.surface?.preset ??
        (props.strip === undefined
          ? undefined
          : { ...props.strip.preset, dials: props.strip.dials }),
    },
    vars: {
      query: StudioVars,
      args: ({ props }) =>
        props.surface?.vars === undefined ? undefined : { vars: props.surface.vars },
    },
    face: {
      query: StudioFace,
      args: ({ props, queries }) => {
        const { kind } = props;
        const resolved = Option.getOrUndefined(AsyncResult.value(queries.resolved));
        const surface = shownSurface(props, resolved);
        if (surface === undefined) return undefined;
        if (surface.preset !== undefined && resolved === undefined) return undefined;
        const effective = resolved === undefined ? surface : withPreset(surface, resolved);
        return kind === 'key' ? keyShows(effective) : dialShows(effective);
      },
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { width, height } = h.props;
    const surface = shownSurface(
      h.props,
      Option.getOrUndefined(AsyncResult.value(h.queries.resolved)),
    );
    if (surface === undefined)
      return h.div
        .class('deck-key-empty')
        .attr('style', vars({ w: width, h: height }))
        .children();
    const resolved = Option.getOrUndefined(AsyncResult.value(h.queries.resolved));
    const effective = resolved === undefined ? surface : withPreset(surface, resolved);
    const look: Look = AsyncResult.match(h.queries.face, {
      onInitial: () => ({ face: {}, activity: 'idle' }),
      onFailure: () => ({ face: {}, note: 'Offline', activity: 'idle' }),
      onSuccess: ({ value }) =>
        value._tag === 'Ready'
          ? { face: value.value, activity: 'idle' }
          : { face: {}, note: 'Unavailable', activity: 'idle' },
    });
    return faceView(
      h,
      styled(
        look,
        effective,
        Option.getOrElse(AsyncResult.value(h.queries.vars), () => ({})),
      ),
      { width, height },
    );
  },
});

export const SurfacePreview = SurfacePreviewNoDeps.pipe(
  Component.provide(Layer.mergeAll(StudioFace.layer, StudioPreset.layer, StudioVars.layer)),
);
