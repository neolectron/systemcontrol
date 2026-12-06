import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import { DeckScreen, RunScreenAction, ScreenMessage } from './DeckScreen.ts';
import { shown } from './DeckKnob.ts';
import type { Dial } from '../profile/Profile.ts';

const bind = (action: string) => ({ action, input: { target: 'master' } });
const props = (dial: Dial, segment = true) => ({
  from: 0,
  span: 1,
  dial,
  width: 200,
  height: 100,
  segment,
  dials: 6,
});
const start = (dial: Dial, segment = true) =>
  Effect.gen(function* () {
    const s = yield* Story.make(DeckScreen, props(dial, segment));
    if (shown(dial) !== undefined) s.keepPending('face');
    return s;
  });
const ran = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly args: unknown } }>;
}) => (s.pending[0]?.command.args as { binding: { action: string; input: unknown } }).binding;

describe('DeckScreen', () => {
  it.effect('taps, double taps, long presses and swipes', () =>
    Effect.gen(function* () {
      const s = yield* start({
        touch: bind('s.tap'),
        touchDouble: bind('s.double'),
        touchHold: bind('s.hold'),
        swipeLeft: bind('s.left'),
        swipeRight: bind('s.right'),
      });
      s.send(ScreenMessage.PressedScreen({ x: 50 }))
        .send(ScreenMessage.ReleasedScreen({ x: 50 }))
        .expectNone();
      s.send(ScreenMessage.ElapsedScreenDouble()).expectExact(RunScreenAction);
      assert.strictEqual(ran(s).action, 's.tap');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());

      s.send(ScreenMessage.PressedScreen({ x: 50 })).send(ScreenMessage.ReleasedScreen({ x: 50 }));
      s.send(ScreenMessage.PressedScreen({ x: 52 }))
        .send(ScreenMessage.ReleasedScreen({ x: 52 }))
        .expectExact(RunScreenAction);
      assert.strictEqual(ran(s).action, 's.double');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());

      s.send(ScreenMessage.PressedScreen({ x: 150 }));
      s.send(ScreenMessage.ReleasedScreen({ x: 20 })).expectExact(RunScreenAction);
      assert.strictEqual(ran(s).action, 's.left');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());
      s.send(ScreenMessage.PressedScreen({ x: 20 })).send(ScreenMessage.ReleasedScreen({ x: 160 }));
      assert.strictEqual(ran(s).action, 's.right');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());

      s.send(ScreenMessage.PressedScreen({ x: 50 })).send(ScreenMessage.ElapsedScreenHold());
      assert.strictEqual(ran(s).action, 's.hold');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());
      s.send(ScreenMessage.ReleasedScreen({ x: 50 })).expectNone();

      s.send(ScreenMessage.LongPressedScreen()).expectExact(RunScreenAction);
      assert.strictEqual(ran(s).action, 's.hold');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());
    }),
  );

  it.effect('the deck’s own segment falls back to the knob press', () =>
    Effect.gen(function* () {
      const s = yield* start({ press: bind('audio.toggle-mute') });
      s.send(ScreenMessage.PressedScreen({ x: 10 }))
        .send(ScreenMessage.ReleasedScreen({ x: 10 }))
        .expectExact(RunScreenAction);
      assert.strictEqual(ran(s).action, 'audio.toggle-mute');
      s.resolve(RunScreenAction, ScreenMessage.SucceededAction());
    }),
  );

  describe('a mixer slot playing Spotify', () => {
    const slot: Dial = {
      press: { action: 'audio.toggle-mute', input: { target: 'slot:1' } },
      show: { operation: 'audio.volume', input: { target: 'slot:1' } },
    };
    const spotify = {
      _tag: 'Ready' as const,
      value: {
        title: 'Spotify',
        value: '30 %',
        gauge: { value: 0.15, mark: 0.5 },
        opens: { operation: 'media.now-playing', input: { player: 'spotify' } },
      },
    };

    it.effect('as the deck’s own segment, a tap opens the panel the face offers', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(DeckScreen, { ...props(slot), from: 1 });
        s.loaded('face', spotify);
        s.keepPending('widths');
        s.send(ScreenMessage.PressedScreen({ x: 10 }))
          .send(ScreenMessage.ReleasedScreen({ x: 10 }))
          .expectExact(RunScreenAction);
        assert.deepStrictEqual(ran(s), {
          action: 'deck.show-panel',
          input: {
            operation: 'media.now-playing',
            input: { player: 'spotify' },
            around: 1,
            span: 4,
          },
        });
        s.resolve(RunScreenAction, ScreenMessage.SucceededAction());
      }),
    );

    it.effect('in a strip app’s region, a tap runs only what the app gave it', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(DeckScreen, { ...props(slot, false), from: 1 });
        s.loaded('face', spotify);
        s.keepPending('widths');
        // No panel of the deck's, no fallback to the knob: the app laid this region out.
        s.send(ScreenMessage.PressedScreen({ x: 10 }))
          .send(ScreenMessage.ReleasedScreen({ x: 10 }))
          .expectNone();
        const expand = { action: 'audio.expand', input: { target: 'slot:1', slots: 5 } };
        const app = yield* Story.make(DeckScreen, {
          ...props({ ...slot, touch: expand }, false),
          from: 1,
        });
        app.loaded('face', spotify);
        app.keepPending('widths');
        app
          .send(ScreenMessage.PressedScreen({ x: 10 }))
          .send(ScreenMessage.ReleasedScreen({ x: 10 }))
          .expectExact(RunScreenAction);
        assert.deepStrictEqual(ran(app), expand);
        app.resolve(RunScreenAction, ScreenMessage.SucceededAction());
      }),
    );

    it.effect('scrolls a name only when the renderer measured it wider than the screen', () =>
      Effect.gen(function* () {
        const s = yield* Story.make(DeckScreen, { ...props(slot), from: 1 });
        s.loaded('face', spotify);
        // The lines a gauge face draws: the name, then the value inside the ring.
        assert.deepStrictEqual(s.queryInfo.find((query) => query.name === 'widths')?.args, {
          lines: [
            { text: 'Spotify', size: 15, bold: false },
            { text: '30 %', size: 100, bold: true },
          ],
        });
        s.loaded('widths', [52, 190]);
        assert.isFalse(s.subscriptions.some((key) => key.startsWith('scroll')));
        s.loaded('widths', [260, 190]);
        assert.isTrue(s.subscriptions.some((key) => key.startsWith('scroll')));
      }),
    );
  });
});
