import { Layer } from 'effect';
import { Deck, type Options } from '../device/Deck.ts';
import { DeckState } from '../profile/DeckState.ts';
import * as DeckPlugin from '../engine/DeckPlugin.ts';
import * as OrganizationPlugin from '../engine/OrganizationPlugin.ts';
import * as LocalBackend from '../engine/LocalBackend.ts';
import { CanvasPainter } from './CanvasPainter.ts';
import * as Measure from './Measure.ts';

/**
 * The running deck drawn with effect-ui-canvas instead of HTML and Takumi:
 * the same device, state, plugins and state machines; `CanvasPainter` in
 * place of `DeckHost` + `Painter`. It needs what `Engine.layer` needs, plus
 * an `HttpClient` for remote pictures. There is no Studio mirror yet.
 */
export const layer = (options: Options = {}) => {
  const core = Layer.mergeAll(Deck.layer(options), DeckState.layer);
  const backend = LocalBackend.layer.pipe(Layer.provideMerge(core), Layer.provide(Measure.layer));
  return Layer.mergeAll(CanvasPainter.layer, DeckPlugin.layer, OrganizationPlugin.layer).pipe(
    Layer.provideMerge(backend),
  );
};
