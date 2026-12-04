import { Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { keyCount } from '../device/Device.ts';
import { DeckDial, RunDialAction } from './DeckDial.ts';
import { DeckKey, RunKeyAction } from './DeckKey.ts';
import { ClosePanel, DeckPanel } from './DeckPanel.ts';
import { geometry } from './Geometry.ts';
import { page } from '../profile/Profile.ts';
import { DeckSnapshot, PanelView, TextWidths, TileFace } from './Queries.ts';

/**
 * The deck's one live view: the current page's keys, screen segments, knobs
 * and open panel. The engine mounts it once, on DeckHost; the device shows its
 * surfaces and the Studio mirrors them, so both show the same state.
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
      onInitial: () => h.div.children(),
      onFailure: () => h.div.children(),
      onSuccess: ({ value: { profile, navigation, layout, panel } }) => {
        const current = page(profile, navigation);
        const g = geometry(layout);
        const lcd = layout.lcd;
        // Only the surfaces: the device has its own casing, and the Studio
        // draws one around the surfaces it mirrors.
        return h.div.attr('data-page', current.id).children(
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
          lcd !== null &&
            panel !== null &&
            DeckPanel(h, {
              key: `panel:${panel.id}`,
              props: { panel, width: panel.span * g.segment, height: lcd.height },
            }),
          lcd !== null &&
            Array.from({ length: layout.dials }, (_, index) =>
              DeckDial(h, {
                key: `${current.id}:${index}`,
                props: {
                  index,
                  ...(current.dials[index] ? { dial: current.dials[index] } : {}),
                  width: g.segment,
                  height: lcd.height,
                  knob: g.knob,
                  dials: layout.dials,
                  covered: panel !== null && index >= panel.from && index < panel.from + panel.span,
                },
              }),
            ),
        );
      },
    }),
});

/** The deck view with its queries and commands; the host provides `DeckBackend`. */
export const DeckView = DeckViewNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      DeckSnapshot.layer,
      TileFace.layer,
      PanelView.layer,
      TextWidths.layer,
      RunKeyAction.layer,
      RunDialAction.layer,
      ClosePanel.layer,
    ),
  ),
);
