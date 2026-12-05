import { assert, it } from '@effect/vitest';
import { move } from './DeckState.ts';
import type { Profile } from './Profile.ts';

const page = (id: string, keys: Profile['pages'][number]['keys'] = {}) => ({
  id,
  name: id,
  keys,
  dials: {},
});
const profile: Profile = {
  home: 'home',
  pages: [
    page('home', { '0': { tap: { action: 'deck.open-page', input: { page: 'lights' } } } }),
    page('two'),
    page('lights'),
    page('three'),
  ],
};

it('next and previous go round the top pages, folders aside', () => {
  const next = (stack: ReadonlyArray<string>) => move(profile, { stack }, { _tag: 'Next' }).stack;
  const previous = (stack: ReadonlyArray<string>) =>
    move(profile, { stack }, { _tag: 'Previous' }).stack;
  assert.deepStrictEqual(next([]), ['two']);
  assert.deepStrictEqual(next(['two']), ['three']);
  assert.deepStrictEqual(next(['three']), []);
  assert.deepStrictEqual(previous([]), ['three']);
  // From a folder: on from home.
  assert.deepStrictEqual(next(['lights']), ['two']);
});
