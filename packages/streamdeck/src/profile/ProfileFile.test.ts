import { assert, it } from '@effect/vitest';
import { Schema } from 'effect';
import { catalogue, profile, snapshot } from '../studio/testing/fixtures.ts';
import { exportProfile, ProfileFile, review, usedIds } from './ProfileFile.ts';
import type { Profile } from './Profile.ts';

const layout = snapshot().layout;

it('an export lists the deck and the plugins its tiles use, and decodes as a ProfileFile', () => {
  const file = exportProfile(profile, layout);
  assert.strictEqual(file.kind, 'systemcontrol.profile');
  assert.deepStrictEqual(file.deck, { model: layout.model, keys: 8, dials: 2 });
  assert.deepInclude(file.plugins, 'deck');
  // Round trip through JSON, as a downloaded file.
  const back = Schema.decodeUnknownSync(Schema.fromJsonString(ProfileFile))(JSON.stringify(file));
  assert.deepStrictEqual(back, file);
});

it('finds every action, shown source, preset and strip app a profile uses', () => {
  const used: Profile = {
    home: 'home',
    pages: [
      {
        id: 'home',
        name: 'Home',
        keys: {
          '0': { tap: { action: 'a.tap', input: {} }, show: { operation: 'a.face', input: {} } },
          '1': { preset: { id: 'b.key', config: {} } },
        },
        dials: { '0': { turn: { action: 'c.turn', input: {} } } },
        strip: { id: 'd.strip', config: {} },
      },
    ],
  };
  assert.deepStrictEqual(usedIds(used), ['a.tap', 'a.face', 'b.key', 'c.turn', 'd.strip']);
});

it('says what won’t work here: missing plugins, unknown operations, keys and dials beyond the deck', () => {
  const here = { catalogue, layout };
  const fits: Profile = {
    home: 'home',
    pages: [
      {
        id: 'home',
        name: 'Home',
        keys: { '0': { tap: { action: 'demo.toggle', input: {} } } },
        dials: {},
      },
    ],
  };
  assert.deepStrictEqual(review(exportProfile(fits, layout), here), []);
  const foreign: Profile = {
    home: 'home',
    pages: [
      {
        id: 'home',
        name: 'Home',
        keys: {
          '0': { tap: { action: 'obs.record', input: {} } },
          '1': { tap: { action: 'demo.gone', input: {} } },
          '20': { tap: { action: 'demo.toggle', input: {} } },
        },
        dials: { '5': { turn: { action: 'deck.adjust-brightness', input: {} } } },
      },
    ],
  };
  const warnings = review(
    { ...exportProfile(foreign, layout), deck: { model: 'Stream Deck XL', keys: 32, dials: 0 } },
    here,
  );
  assert.strictEqual(warnings.length, 4);
  assert.include(warnings[0], 'obs');
  assert.include(warnings[1], 'demo.gone');
  assert.include(warnings[2], '1 key beyond this deck’s 8 (made on a Stream Deck XL)');
  assert.include(warnings[3], '1 dial beyond');
});
