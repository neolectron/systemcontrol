import { Layer } from 'effect';
import { Deck, type Options } from '../device/Deck.ts';
import { DeckBackend } from '../deck/DeckBackend.ts';
import { DeckState } from '../deck/DeckState.ts';
import { DeckHost } from '../render/DeckHost.ts';
import { Raster } from '../render/Raster.ts';
import * as DeckPlugin from './DeckPlugin.ts';
import * as Painter from './Painter.ts';

/**
 * The running deck: device, persisted state, the deck plugin and the
 * painter, plus `DeckBackend` for the Studio's RPC. It needs a `Driver`
 * (HID or mock), the `Registry` with the other plugins, a `Store`, and the
 * platform's FileSystem and Path for fonts.
 */
export const layer = (options: Options = {}) => {
  const core = Layer.mergeAll(Deck.layer(options), DeckState.layer);
  const backend = DeckBackend.layerLocal.pipe(Layer.provideMerge(core));
  return Layer.mergeAll(Painter.layer, DeckPlugin.layer).pipe(
    Layer.provideMerge(backend),
    Layer.provide(Layer.mergeAll(DeckHost.layer, Raster.layer)),
  );
};
