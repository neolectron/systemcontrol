import { Layer } from 'effect';
import { Deck, type Options } from '../device/Deck.ts';
import { DeckState } from '../deck/DeckState.ts';
import { DeckHost } from '../render/DeckHost.ts';
import { Raster } from '../render/Raster.ts';
import * as DeckPlugin from './DeckPlugin.ts';
import { DeckStyle } from './DeckStyle.ts';
import * as LocalBackend from './LocalBackend.ts';
import { Painter } from './Painter.ts';

/**
 * The running deck: device, persisted state, the deck plugin and the
 * painter, which the Studio mirrors over RPC. It needs a `Driver`
 * (HID or mock), the `Registry` with the other plugins, a `Store`, and the
 * platform's FileSystem and Path for fonts.
 */
export const layer = (options: Options = {}) => {
  const core = Layer.mergeAll(Deck.layer(options), DeckState.layer);
  const backend = LocalBackend.layer.pipe(Layer.provideMerge(core));
  return Layer.mergeAll(Painter.layer, DeckPlugin.layer).pipe(
    Layer.provideMerge(backend),
    Layer.provide(Layer.mergeAll(DeckHost.layer, Raster.layer, DeckStyle.layer)),
  );
};
