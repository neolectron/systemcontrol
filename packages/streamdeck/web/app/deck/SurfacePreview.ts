import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Show } from '../../../src/deck/Profile.ts';
import { StudioFace } from '../../../src/studio/Queries.ts';
import { faceView, palette, type Look } from '../../../src/ui/FaceView.ts';

/**
 * A key or dial segment of the draft, drawn exactly as the device draws it:
 * the same `faceView`, with the live face of what it shows and its own
 * label and icon on top.
 */
export const SurfacePreviewNoDeps = Html.component({
  name: 'SurfacePreview',
  props: Schema.Struct({
    show: Schema.NullOr(Show),
    label: Schema.optional(Schema.String),
    icon: Schema.optional(Schema.String),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Null,
  message: Schema.Never,
  queries: { face: { query: StudioFace, args: ({ props }) => props.show ?? undefined } },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { show, label, icon, width, height } = h.props;
    if (show === null && label === undefined && icon === undefined)
      return h.div
        .class('surface-empty')
        .style({ width: `${width}px`, height: `${height}px`, background: '#1c1d23' })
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
          ...(icon !== undefined ? { icon } : {}),
          ...(label !== undefined ? { title: label } : {}),
        },
      },
      { width, height },
    );
  },
});

export const SurfacePreview = SurfacePreviewNoDeps.pipe(Component.provide(StudioFace.layer));

/** The deck's own background, for frames around previews. */
export const deckBackground = palette.background;
