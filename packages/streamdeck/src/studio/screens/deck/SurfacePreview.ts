import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { withPreset } from '../../../profile/Presets.ts';
import { Dial, Tile } from '../../../profile/Profile.ts';
import { shown as dialShows } from '../../../surfaces/DeckDial.ts';
import { shown as keyShows } from '../../../surfaces/DeckKey.ts';
import { faceView, vars, type Look } from '../../../surfaces/FaceView.ts';
import { StudioFace, StudioPreset } from '../../rpc/Queries.ts';

/**
 * A key or dial segment of the draft, drawn exactly as the device draws it:
 * the same `faceView`, with the live face of what it shows and its own label
 * and icon on top. A preset tile is resolved as the engine resolves it, so an
 * unconfigured one shows "Set up" here too.
 */
export const SurfacePreviewNoDeps = Html.component({
  name: 'SurfacePreview',
  props: Schema.Struct({
    kind: Schema.Literals(['key', 'dial']),
    surface: Schema.optional(Schema.Union([Tile, Dial])),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    resolved: {
      query: StudioPreset,
      args: ({ props }) => props.surface?.preset,
    },
    face: {
      query: StudioFace,
      args: ({ props, queries }) => {
        const { surface, kind } = props;
        if (surface === undefined) return undefined;
        const resolved = Option.getOrUndefined(AsyncResult.value(queries.resolved));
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
    const { surface, width, height } = h.props;
    if (surface === undefined)
      return h.div
        .class('deck-key-empty')
        .attr('style', vars({ w: width, h: height }))
        .children();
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
      {
        ...look,
        face: {
          ...look.face,
          ...(surface.icon !== undefined ? { icon: surface.icon } : {}),
          ...(surface.label !== undefined ? { title: surface.label } : {}),
        },
      },
      { width, height },
    );
  },
});

export const SurfacePreview = SurfacePreviewNoDeps.pipe(
  Component.provide(Layer.mergeAll(StudioFace.layer, StudioPreset.layer)),
);
