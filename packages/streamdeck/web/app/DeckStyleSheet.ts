import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { StudioDeckStyle } from '../../src/studio/Queries.ts';

/**
 * The deck's stylesheet, as the engine draws the device with it: deck.css
 * and every plugin's scoped styles, kept live. Nothing about how the deck
 * looks comes from the Studio's own CSS.
 */
export const DeckStyleSheet = Html.component({
  name: 'DeckStyleSheet',
  model: Schema.Null,
  message: Schema.Never,
  queries: { css: { query: StudioDeckStyle, args: () => ({}) } },
})
  .make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      h
        .el('style')
        .attr('data-deck-style', '')
        .children(Option.getOrElse(AsyncResult.value(h.queries.css), () => '')),
  })
  .pipe(Component.provide(StudioDeckStyle.layer));
