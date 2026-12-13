import { GlobalFonts } from '@napi-rs/canvas';
import { Effect, Path } from 'effect';

/** The family of each weight the deck draws with. */
export const families = { regular: 'Deck Sans', bold: 'Deck Sans Bold' } as const;

/**
 * Registers the deck's fonts with Skia, one family per weight. With
 * @napi-rs/canvas 1.2.1, two files of one family draw every weight with the
 * file registered last (whether under the font's own name or an alias, as
 * effect-ui-canvas's `NodeGraphics.layer({ fonts })` does), so `fontWeight`
 * can't choose: the views choose the family instead.
 */
export const register = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fonts = yield* path.fromFileUrl(new URL('../../assets/fonts/', import.meta.url));
  GlobalFonts.registerFromPath(path.join(fonts, 'LiberationSans-Regular.ttf'), families.regular);
  GlobalFonts.registerFromPath(path.join(fonts, 'LiberationSans-Bold.ttf'), families.bold);
});
