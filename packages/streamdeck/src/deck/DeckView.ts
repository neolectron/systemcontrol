import { Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { keyCount } from '../device/Device.ts';
import { palette } from '../ui/FaceView.ts';
import { DeckDial, RunDialAction } from './DeckDial.ts';
import { DeckKey, RunKeyAction } from './DeckKey.ts';
import { page } from './Profile.ts';
import { DeckSnapshot, TileFace } from './Queries.ts';

const gap = 12;

/**
 * The whole deck: the current page's keys and the dial strip. The server
 * mounts it on DeckHost to drive the device; the Studio mounts it in the
 * browser as the live preview. Both read the same snapshot, so they show the
 * same page, and a click in the browser is a press like any other.
 */
export const DeckViewNoDeps = Html.component({
  name: 'DeckView',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { snapshot: { query: DeckSnapshot, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.snapshot, {
      onInitial: () => h.div.class('deck deck-loading').children('Connecting to the deck…'),
      onFailure: () => h.div.class('deck deck-offline').children('The deck engine is unreachable.'),
      onSuccess: ({ value: { profile, navigation, layout } }) => {
        const current = page(profile, navigation);
        const segment =
          layout.lcd && layout.dials > 0 ? Math.floor(layout.lcd.width / layout.dials) : 0;
        return h.div
          .class('deck')
          .attrs({ 'data-page': current.id, 'aria-label': `${layout.model}, page ${current.name}` })
          .style({
            display: 'flex',
            flexDirection: 'column',
            gap: `${gap}px`,
            padding: `${gap}px`,
            background: palette.background,
            width: 'fit-content',
          })
          .children(
            h.div
              .class('deck-keys')
              .style({
                display: 'grid',
                gridTemplateColumns: `repeat(${layout.columns}, ${layout.key.width}px)`,
                gap: `${gap}px`,
              })
              .children(
                Array.from({ length: keyCount(layout) }, (_, index) =>
                  DeckKey(h, {
                    key: `${current.id}:${index}`,
                    props: {
                      index,
                      ...(current.keys[index] ? { tile: current.keys[index] } : {}),
                      width: layout.key.width,
                      height: layout.key.height,
                    },
                  }),
                ),
              ),
            layout.lcd !== null &&
              h.div
                .class('deck-dials')
                .style({ display: 'flex', width: `${layout.lcd.width}px` })
                .children(
                  Array.from({ length: layout.dials }, (_, index) =>
                    DeckDial(h, {
                      key: `${current.id}:${index}`,
                      props: {
                        index,
                        ...(current.dials[index] ? { dial: current.dials[index] } : {}),
                        width: segment,
                        height: layout.lcd?.height ?? 0,
                      },
                    }),
                  ),
                ),
          );
      },
    }),
});

/** The deck view with its queries and commands; the host provides `DeckBackend`. */
export const DeckView = DeckViewNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(DeckSnapshot.layer, TileFace.layer, RunKeyAction.layer, RunDialAction.layer),
  ),
);
