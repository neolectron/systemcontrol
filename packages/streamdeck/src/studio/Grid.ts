import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { keyCount, type Layout } from '../device/Device.ts';

/** What the editor has selected on the page it edits: a key or a dial. */
export const Selection = UiSchema.TaggedEnum({
  Key: { index: Schema.Int },
  Dial: { index: Schema.Int },
});
export type Selection = typeof Selection.Type;

export type Direction = 'left' | 'right' | 'up' | 'down';

export const direction = (key: string): Direction | undefined =>
  key === 'ArrowLeft'
    ? 'left'
    : key === 'ArrowRight'
      ? 'right'
      : key === 'ArrowUp'
        ? 'up'
        : key === 'ArrowDown'
          ? 'down'
          : undefined;

/**
 * Where an arrow key moves the selection in the editor: across the key
 * grid, and down from the last row into the dials (and back up), each dial
 * under the keys it sits below. Edges stop; nothing selected starts on the
 * first key.
 */
export const step = (selection: Selection | null, to: Direction, layout: Layout): Selection => {
  const { columns, rows, dials } = layout;
  if (selection === null) return Selection.Key({ index: 0 });
  if (selection._tag === 'Key') {
    const row = Math.floor(selection.index / columns);
    const column = selection.index % columns;
    switch (to) {
      case 'left':
        return Selection.Key({ index: column > 0 ? selection.index - 1 : selection.index });
      case 'right':
        return Selection.Key({
          index: column < columns - 1 ? selection.index + 1 : selection.index,
        });
      case 'up':
        return Selection.Key({ index: row > 0 ? selection.index - columns : selection.index });
      case 'down':
        if (row < rows - 1) return Selection.Key({ index: selection.index + columns });
        return dials > 0
          ? Selection.Dial({ index: Math.min(dials - 1, Math.floor((column * dials) / columns)) })
          : selection;
    }
  }
  switch (to) {
    case 'left':
      return Selection.Dial({ index: Math.max(0, selection.index - 1) });
    case 'right':
      return Selection.Dial({ index: Math.min(dials - 1, selection.index + 1) });
    case 'up': {
      const column = Math.min(columns - 1, Math.floor(((selection.index + 0.5) * columns) / dials));
      return Selection.Key({
        index: Math.min(keyCount(layout) - 1, (rows - 1) * columns + column),
      });
    }
    case 'down':
      return selection;
  }
};

/** The key an arrow moves a dragged key to, for moving keys with the keyboard. */
export const neighbour = (index: number, to: Direction, layout: Layout): number | undefined => {
  const next = step(Selection.Key({ index }), to, layout);
  return next._tag === 'Key' && next.index !== index ? next.index : undefined;
};

export const surfaceName = (selection: Selection) =>
  selection._tag === 'Key' ? `Key ${selection.index + 1}` : `Dial ${selection.index + 1}`;

/** The deck's width in device pixels, gaps and padding included; CSS scales it to fit. */
export const naturalWidth = (layout: Layout, gap = 12) =>
  Math.max(
    layout.columns * layout.key.width + (layout.columns + 1) * gap,
    (layout.lcd?.width ?? 0) + 2 * gap,
  );
