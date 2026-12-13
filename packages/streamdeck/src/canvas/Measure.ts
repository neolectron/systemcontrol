import { createCanvas } from '@napi-rs/canvas';
import { Effect, Layer } from 'effect';
import { Raster, RasterError } from '../engine/Raster.ts';
import * as Fonts from './Fonts.ts';

/**
 * The deck's ruler for text on the canvas: Skia measures lines with the
 * fonts the canvas paints them in. It stands in for Takumi's `Raster`, whose
 * `measure` the deck's text-width query uses; it draws nothing itself.
 */
export const layer = Layer.effect(
  Raster,
  Effect.gen(function* () {
    yield* Fonts.register;
    const context = createCanvas(1, 1).getContext('2d');
    const unsupported = Effect.fail(
      new RasterError({ message: 'The canvas deck paints with effect-ui-canvas, not HTML.' }),
    );
    return {
      measure: (lines) =>
        Effect.sync(() =>
          lines.map((line) => {
            context.font = `${line.bold ? 700 : 400} ${line.size}px "${line.bold ? Fonts.families.bold : Fonts.families.regular}"`;
            return Math.ceil(context.measureText(line.text).width);
          }),
        ),
      rgba: () => unsupported,
      png: () => unsupported,
    };
  }),
);
