import { assert, describe, it } from '@effect/vitest';
import { Schema } from 'effect';
import { hueOf, searchOperations, searchPlugins } from './Catalogue.ts';
import { formFields, initial, parseJson, problems, put, withChoices } from './Forms.ts';
import { Selection, step } from './Grid.ts';
import { geometry } from '../../surfaces/Geometry.ts';
import { plusXl } from '../../device/Device.ts';
import { iconNames, kebab, searchIcons } from './Icons.ts';
import * as Ops from './ProfileOps.ts';
import { exists } from '../../surfaces/Icon.ts';
import { catalogue, profile, snapshot } from '../testing/fixtures.ts';

const document = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema) as unknown as Schema.Json;
const layout = snapshot().layout;

describe('ProfileOps', () => {
  it('sets, clears and swaps keys without touching the input', () => {
    const tile = { tap: { action: 'demo.toggle', input: {} } };
    const set = Ops.setKey(profile, 'home', 5, tile);
    assert.deepStrictEqual(Ops.findPage(set, 'home')?.keys['5'], tile);
    assert.isUndefined(Ops.findPage(profile, 'home')?.keys['5']);
    // An empty tile is no tile.
    assert.isUndefined(Ops.findPage(Ops.setKey(set, 'home', 5, {}), 'home')?.keys['5']);
    const swapped = Ops.swapKeys(profile, 'home', 0, 1);
    assert.deepStrictEqual(
      Ops.findPage(swapped, 'home')?.keys['0'],
      Ops.findPage(profile, 'home')?.keys['1'],
    );
    assert.deepStrictEqual(
      Ops.findPage(swapped, 'home')?.keys['1'],
      Ops.findPage(profile, 'home')?.keys['0'],
    );
  });

  it('compares profiles structurally, ignoring key order and undefined fields', () => {
    assert.isTrue(Ops.same({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1, d: undefined }));
    assert.isFalse(Ops.same({ a: [1, 2] }, { a: [2, 1] }));
  });

  it('gives pages unique ids from their names', () => {
    assert.strictEqual(Ops.pageId(profile, 'Music'), 'music-2');
    assert.strictEqual(Ops.pageId(profile, 'Éclairage du salon'), 'eclairage-du-salon');
    assert.strictEqual(Ops.pageId(profile, '!!!'), 'page');
  });

  it('a folder is a page with a back key and a key that opens it', () => {
    const { profile: next, id } = Ops.addFolder(profile, 'home', 4, 'Lights');
    assert.strictEqual(id, 'lights');
    assert.deepStrictEqual(
      Ops.findPage(next, 'home')?.keys['4'],
      Ops.folderKey(Ops.findPage(next, 'lights')!),
    );
    assert.deepStrictEqual(Ops.findPage(next, 'lights')?.keys['0'], Ops.backKey);
    assert.isTrue(Ops.isOpened(next, 'lights'));
  });

  it('removing a page unlinks the gestures that opened it and keeps the home page', () => {
    const withHold = Ops.setKey(profile, 'home', 3, {
      tap: { action: 'demo.toggle', input: {} },
      hold: { action: 'deck.open-page', input: { page: 'music' } },
    });
    const removed = Ops.removePage(withHold, 'music');
    assert.isUndefined(Ops.findPage(removed, 'music'));
    assert.isUndefined(Ops.findPage(removed, 'home')?.keys['1']);
    assert.deepStrictEqual(Ops.findPage(removed, 'home')?.keys['3'], {
      tap: { action: 'demo.toggle', input: {} },
    });
    assert.strictEqual(Ops.removePage(profile, 'home'), profile);
  });

  it('finds the first empty key, preferring the one asked for', () => {
    const home = Ops.findPage(profile, 'home')!;
    assert.strictEqual(Ops.firstEmptyKey(home, 8), 2);
    assert.strictEqual(Ops.firstEmptyKey(home, 8, 6), 6);
    assert.strictEqual(Ops.firstEmptyKey(home, 8, 0), 2);
    assert.isUndefined(Ops.firstEmptyKey(home, 2));
  });
});

describe('Forms', () => {
  const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
  const input = document(
    Schema.Struct({
      page: Schema.String,
      percent: Percent,
      ratio: Schema.Number,
      on: Schema.Boolean,
      mode: Schema.Literals(['a', 'b']),
      note: Schema.optional(Schema.String.annotate({ description: 'A note' })),
      nested: Schema.Struct({ x: Schema.Int }),
      list: Schema.Array(Schema.String),
      delta: Schema.Int,
    }),
  );

  it('derives a field per property, by kind, leaving out what the engine fills in', () => {
    const fields = formFields(input, ['delta']);
    assert.deepStrictEqual(
      fields.map((field) => [field.name, field.kind, field.required]),
      [
        ['page', 'text', true],
        ['percent', 'number', true],
        ['ratio', 'number', true],
        ['on', 'boolean', true],
        ['mode', 'choice', true],
        ['note', 'text', false],
        ['nested', 'object', true],
        ['list', 'json', true],
      ],
    );
    const percent = fields[1];
    assert.isTrue(
      percent?.kind === 'number' &&
        percent.integer &&
        percent.minimum === 0 &&
        percent.maximum === 100,
    );
    const ratio = fields[2];
    assert.isTrue(ratio?.kind === 'number' && !ratio.integer && ratio.minimum === undefined);
    assert.strictEqual(fields[5]?.description, 'A note');
    assert.strictEqual(fields[1]?.label, 'Percent');
  });

  it('an empty input has no fields', () => {
    assert.deepStrictEqual(formFields(document(Schema.Struct({}))), []);
  });

  it('starts required switches off and choices on their first option, and reports what is missing', () => {
    const fields = formFields(input, ['delta']);
    const start = initial(fields);
    assert.deepStrictEqual(start, { on: false, mode: 'a', nested: {} });
    assert.deepStrictEqual(
      problems(fields, start).map((problem) => problem.path.join('.')),
      ['page', 'percent', 'ratio', 'nested.x', 'list'],
    );
    const filled = put(
      put(
        put(put(put(start, ['page'], 'x'), ['percent'], 140), ['ratio'], 0.5),
        ['nested', 'x'],
        1,
      ),
      ['list'],
      [],
    );
    assert.deepStrictEqual(problems(fields, filled), [
      { path: ['percent'], message: 'At most 100' },
    ]);
  });

  it('offers known values as a list instead of free text', () => {
    const [page] = withChoices(formFields(input), { page: [{ value: 'home', label: 'Home' }] });
    assert.isTrue(
      page?.kind === 'choice' && page.options[0] === 'home' && page.labels['home'] === 'Home',
    );
  });

  it('parses JSON text or says why not', () => {
    assert.deepStrictEqual(parseJson('{"a":[1]}'), { value: { a: [1] } });
    assert.deepStrictEqual(parseJson('{a'), { error: 'Not valid JSON' });
  });
});

describe('Catalogue search', () => {
  it('keeps a whole plugin when it matches, else only the matching operations', () => {
    assert.deepStrictEqual(
      searchPlugins(catalogue, 'lamp').map((match) => [
        match.plugin.id,
        match.actions.length,
        match.sources.length,
      ]),
      [['demo', 2, 1]],
    );
    assert.deepStrictEqual(
      searchPlugins(catalogue, 'bright').map((match) => [
        match.plugin.id,
        match.actions.map((action) => action.id),
      ]),
      [['deck', ['deck.set-brightness', 'deck.adjust-brightness']]],
    );
    assert.lengthOf(searchPlugins(catalogue, ''), 2);
    assert.lengthOf(searchPlugins(catalogue, 'nothing like this'), 0);
  });

  it('a picker lists actions only, or sources too for what a key shows, matching every word', () => {
    assert.notInclude(
      searchOperations(catalogue, 'action', 'lamp').map((operation) => operation.id),
      'demo.lamp',
    );
    assert.include(
      searchOperations(catalogue, 'face', 'lamp').map((operation) => operation.id),
      'demo.lamp',
    );
    assert.deepStrictEqual(
      searchOperations(catalogue, 'action', 'deck set').map((operation) => operation.id),
      ['deck.set-brightness'],
    );
  });
});

describe('Grid', () => {
  it('moves across keys, down into the dials and back up', () => {
    // 4 columns × 2 rows, 2 dials.
    assert.deepStrictEqual(step(null, 'right', layout), Selection.Key({ index: 0 }));
    assert.deepStrictEqual(
      step(Selection.Key({ index: 0 }), 'left', layout),
      Selection.Key({ index: 0 }),
    );
    assert.deepStrictEqual(
      step(Selection.Key({ index: 1 }), 'down', layout),
      Selection.Key({ index: 5 }),
    );
    assert.deepStrictEqual(
      step(Selection.Key({ index: 7 }), 'down', layout),
      Selection.Dial({ index: 1 }),
    );
    assert.deepStrictEqual(
      step(Selection.Dial({ index: 0 }), 'up', layout),
      Selection.Key({ index: 5 }),
    );
    assert.deepStrictEqual(
      step(Selection.Dial({ index: 1 }), 'right', layout),
      Selection.Dial({ index: 1 }),
    );
  });

  it('lays the + XL out like the hardware: keys span the screen bezel, knobs under segments', () => {
    const g = geometry(plusXl);
    const keys = plusXl.columns * plusXl.key.width + (plusXl.columns - 1) * g.keyGap;
    assert.strictEqual(keys, 1200 + 2 * g.bezel);
    assert.strictEqual(g.segment, 200);
    assert.strictEqual(g.width, keys + 2 * g.frame);
    // Without a screen, keys keep the same spacing ratio.
    assert.strictEqual(geometry({ ...plusXl, lcd: null, dials: 0 }).keyGap, 28);
  });
});

describe('Icons', () => {
  it('names every icon as the deck draws it, once', () => {
    assert.strictEqual(kebab('ArrowDown01'), 'arrow-down-0-1');
    assert.strictEqual(kebab('Volume2'), 'volume-2');
    assert.isTrue(iconNames.every(exists));
    assert.strictEqual(new Set(iconNames).size, iconNames.length);
    assert.include(iconNames, 'folder');
  });

  it('puts the exact match first', () => {
    assert.strictEqual(searchIcons('folder', 5)[0], 'folder');
    assert.lengthOf(searchIcons('', 10), 10);
  });
});

it('a plugin’s hue is stable and spreads plugins apart', () => {
  assert.strictEqual(hueOf('audio'), hueOf('audio'));
  const hues = ['audio', 'media', 'discord', 'desktop', 'steam', 'power'].map(hueOf);
  for (const hue of hues) assert.isTrue(hue >= 0 && hue < 360);
  assert.isAbove(new Set(hues).size, 4);
});
