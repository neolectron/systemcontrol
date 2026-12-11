import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Ref, Schema, Stream } from 'effect';
import { Renderer, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { html } from '../surfaces/Surface.ts';
import { DeckHost, type Frame } from './DeckHost.ts';

const Message = UiSchema.TaggedEnum({
  /** Counts a press on one key: only that key's text changes. */
  Pressed: { index: Schema.Int },
  /** Changes the model but nothing any key shows. */
  Noted: {},
});

/** Three keys showing how often each was pressed, plus a note no key shows. */
const Keys = Html.component({
  name: 'Keys',
  model: Schema.Struct({ counts: Schema.Array(Schema.Int), notes: Schema.Int }),
  message: Message,
}).make({
  init: () => ({ counts: [0, 0, 0], notes: 0 }),
  update: {
    Pressed: ($, { index }) =>
      $.evolve({
        counts: (counts) => counts.map((count, at) => (at === index ? count + 1 : count)),
      }),
    Noted: ($) => $.evolve({ notes: (n) => n + 1 }),
  },
  view: (h, model) =>
    h.div.children(
      ...model.counts.map((count, index) =>
        h.div
          .attr('data-surface', `key:${index}`)
          .on('pointerdown', Message.Pressed({ index }))
          .on('keydown', Message.Noted())
          .children(h.span.class('count').children(String(count))),
      ),
    ),
});

const flushed = Effect.sleep('20 millis');

it.live(
  'publishes just the surfaces a change lands on, read from the renderer’s own mutations',
  () =>
    Effect.gen(function* () {
      const host = yield* DeckHost;
      const batches = yield* Ref.make<ReadonlyArray<ReadonlyArray<Frame>>>([]);
      const collector = yield* host.frames.pipe(
        Stream.runForEach((batch) => Ref.update(batches, (all) => [...all, batch])),
        Effect.forkScoped,
      );
      // The collector subscribes once its fiber runs.
      yield* flushed;
      yield* Renderer.mount(Keys, {}, host.root);
      yield* flushed;
      // The first flush draws every surface, together.
      const [first] = yield* Ref.get(batches);
      assert.deepStrictEqual(
        first?.map((frame) => frame.surface),
        ['key:0', 'key:1', 'key:2'],
      );

      yield* Ref.set(batches, []);
      assert.isTrue(host.fire('key:1', 'pointerdown'));
      yield* flushed;
      const after = yield* Ref.get(batches);
      assert.deepStrictEqual(
        after.map((batch) => batch.map((frame) => frame.surface)),
        [['key:1']],
      );
      assert.include(html(after[0]?.[0]?.node ?? ''), '<span class="count">1</span>');

      // A change no surface shows publishes nothing.
      yield* Ref.set(batches, []);
      assert.isTrue(host.fire('key:2', 'keydown'));
      yield* flushed;
      assert.deepStrictEqual(yield* Ref.get(batches), []);

      // The current frames hold every surface as drawn now.
      const current = yield* host.current;
      assert.deepStrictEqual(
        current.map((frame) => [frame.surface, html(frame.node)]),
        [0, 1, 0].map((count, index) => [
          `key:${index}`,
          `<div data-surface="key:${index}"><span class="count">${count}</span></div>`,
        ]),
      );
      yield* Fiber.interrupt(collector);
    }).pipe(Effect.scoped, Effect.provide(DeckHost.layer)),
);
