import { Option } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { textLines, type LineName, type Look } from '../ui/FaceView.ts';

type Size = { readonly width: number; readonly height: number };

/** The `TextWidths` args for the lines a look draws; none while it draws no text. */
export const widthArgs = (look: Look, size: Size) => {
  const lines = textLines(look, size);
  return lines.length === 0
    ? undefined
    : { lines: lines.map(({ text, size: fontSize, bold }) => ({ text, size: fontSize, bold })) };
};

/** The look with the widths the renderer measured for its lines, once they arrived. */
export const measured = (
  look: Look,
  size: Size,
  widths: AsyncResult.AsyncResult<ReadonlyArray<number>, unknown>,
): Look => {
  const lines = textLines(look, size);
  const values = Option.getOrUndefined(AsyncResult.value(widths));
  if (values === undefined || values.length !== lines.length) return look;
  return {
    ...look,
    widths: Object.fromEntries(lines.map((line, index) => [line.name, values[index]])) as Partial<
      Record<LineName, number>
    >,
  };
};
