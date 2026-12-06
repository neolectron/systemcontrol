import { assert, describe, it } from '@effect/vitest';
import { layOut, segments, underPanel } from './DeckView.ts';
import type { Page } from '../profile/Profile.ts';

const spans = (placed: ReadonlyArray<{ _tag: string; from: number; span: number }>) =>
  placed.map(({ _tag, from, span }) => `${_tag} ${from}+${span}`);

describe('the touch screen’s regions', () => {
  it('a strip app’s regions go left to right, cut at the edge, the rest drawn empty', () => {
    const now = { operation: 'media.now-playing', input: {} };
    assert.deepStrictEqual(spans(layOut([{ span: 1 }, { span: 3, panel: now }, { span: 1 }], 6)), [
      'Face 0+1',
      'Panel 1+3',
      'Face 4+1',
      'Face 5+1',
    ]);
    assert.deepStrictEqual(spans(layOut([{ span: 4 }, { span: 4 }, { span: 1 }], 6)), [
      'Face 0+4',
      'Face 4+2',
    ]);
    // An app region runs only its own gestures: no fallback to the knob below.
    assert.isFalse(layOut([{ span: 1 }], 1).every((each) => each._tag === 'Face' && each.segment));
  });

  it('without an app, a segment per dial, under the panel the deck opened', () => {
    const page: Page = { id: 'home', name: 'Home', keys: {}, dials: {} };
    const own = segments(page, 6);
    assert.isTrue(own.every((each) => each._tag === 'Face' && each.segment));
    const panel = { id: 1, operation: 'media.now-playing', input: {}, from: 1, span: 3 };
    assert.deepStrictEqual(spans(underPanel(own, panel, 6)), [
      'Panel 1+3',
      'Face 0+1',
      'Face 4+1',
      'Face 5+1',
    ]);
    // Over an app's layout too: what it covers in part goes, the segments left are drawn empty.
    assert.deepStrictEqual(spans(underPanel(layOut([{ span: 2 }, { span: 4 }], 6), panel, 6)), [
      'Panel 1+3',
      'Face 0+1',
      'Face 4+1',
      'Face 5+1',
    ]);
  });
});
