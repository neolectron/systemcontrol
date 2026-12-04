import { Effect, Queue, Schema, Stream } from 'effect';
import { Mount } from 'effect/ui';

export const Room = Schema.Struct({ width: Schema.Number, height: Schema.Number });
export type Room = typeof Room.Type;

/** Room left under the window's bottom edge. */
const margin = 24;

/**
 * The space an element offers: its content width, and the height from its
 * top to the bottom of the window. Updated when either changes.
 */
export const MeasureRoom = Mount.makeStream('studio/MeasureRoom', {}, (node: HTMLElement) =>
  Stream.callback<Room>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const measure = () =>
          Queue.offerUnsafe(queue, {
            width: Math.floor(node.clientWidth),
            height: Math.floor(window.innerHeight - node.getBoundingClientRect().top - margin),
          });
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        window.addEventListener('resize', measure);
        measure();
        return { observer, measure };
      }),
      ({ observer, measure }) =>
        Effect.sync(() => {
          observer.disconnect();
          window.removeEventListener('resize', measure);
        }),
    ),
  ).pipe(Stream.changesWith((a, b) => a.width === b.width && a.height === b.height)),
);

/**
 * How much to shrink something to fit the room, using at most `share` of its
 * height (the rest is for what sits below); never enlarged, and never below
 * half size, where scrolling beats unreadable keys.
 */
export const fit = (
  room: Room | null,
  size: { readonly width: number; readonly height: number },
  share = 1,
) =>
  room === null
    ? 1
    : Math.min(1, room.width / size.width, Math.max(0.5, (room.height * share) / size.height));
