import { StudioRoute } from '../routes.ts';
import { Router } from 'effect/ui';
import { assert, describe, it } from '@effect/vitest';
import { Effect, type Schema } from 'effect';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../../../profile/Profile.ts';
import { Selection } from '../../editor/Grid.ts';
import { DeckDraft, DeckDraftMessage, SurfaceEdit, type DeckDraftShare } from './DeckDraft.ts';
import { EditorGrid, EditorGridMessage } from './EditorGrid.ts';
import { SurfaceEditorNoDeps, SurfaceEditorMessage, variableName } from './SurfaceEditor.ts';
import type { Slot } from '../../editor/Gestures.ts';
import { PageTitle, PageTitleMessage } from './PageTitle.ts';
import { OpenOnDeck, PageDotsMessage, PageDotsNoDeps, topPages } from './PageDots.ts';
import { LibraryMessage, LibraryNoDeps, startingInput } from '../library/Library.ts';
import { findOperation, findPreset } from '../../editor/Catalogue.ts';
import { trail } from '../../editor/ProfileOps.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import {
  operationPreview,
  ReadyTilesMessage,
  ReadyTilesNoDeps,
  readyConfig,
} from '../library/TileGrid.ts';
import { SavePrefs } from '../components/Prefs.ts';
import { catalogue, profile, snapshot } from '../../testing/fixtures.ts';

const operation = (id: string) => {
  const found = findOperation(catalogue, id);
  if (found === undefined) throw new Error(`no ${id} in the fixtures`);
  return found;
};

const layout = snapshot().layout;
const share = (overrides: Partial<DeckDraftShare> = {}): DeckDraftShare => ({
  draft: profile as Profile,
  page: 'home',
  selection: null,
  dirty: false,
  conflict: false,
  saving: false,
  ...overrides,
});
const brightness = { action: 'deck.set-brightness', input: { percent: 40 } };

describe('SurfaceEditor', () => {
  it.effect(
    'edits the selected surface’s label and icon, clears it, opens its folder, closes',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(SurfaceEditorNoDeps, { layout });
        s.loaded('catalogue', catalogue);
        s.shared(DeckDraft, share({ selection: Selection.Key({ index: 1 }) }));
        const edited = (edit: SurfaceEdit) => DeckDraftMessage.EditedSurface({ edit });
        s.send(SurfaceEditorMessage.UpdatedLabel({ label: 'Tunes' })).sent(
          DeckDraft,
          edited(SurfaceEdit.Label({ label: 'Tunes' })),
        );
        s.send(SurfaceEditorMessage.PickedIcon({ icon: null })).sent(
          DeckDraft,
          edited(SurfaceEdit.Icon({ icon: null })),
        );
        s.send(SurfaceEditorMessage.ClickedClear()).sent(DeckDraft, edited(SurfaceEdit.Cleared()));
        s.send(SurfaceEditorMessage.ClickedOpenFolder({ page: 'music' })).sent(
          DeckDraft,
          DeckDraftMessage.OpenedPage({ page: 'music' }),
        );
        s.send(SurfaceEditorMessage.ClickedClose()).sent(
          DeckDraft,
          DeckDraftMessage.SelectedSurface({ selection: null }),
        );
      }),
  );
});

describe('SurfaceEditor, what it does', () => {
  const edited = (edit: SurfaceEdit) => DeckDraftMessage.EditedSurface({ edit });
  const bound = (slot: Slot, binding: { action: string; input: Schema.Json } | null) =>
    edited(SurfaceEdit.Bound({ slot, binding }));
  const editing = (surface: object, selection: Selection = Selection.Key({ index: 1 })) =>
    Effect.gen(function* () {
      const s = yield* Story.make(SurfaceEditorNoDeps, { layout });
      s.loaded('catalogue', catalogue);
      const draft = profile as Profile;
      const [home, ...rest] = draft.pages;
      s.shared(
        DeckDraft,
        share({
          draft: {
            ...draft,
            pages: [
              selection._tag === 'Key'
                ? { ...home!, keys: { ...home!.keys, [String(selection.index)]: surface } }
                : { ...home!, dials: { ...home!.dials, [String(selection.index)]: surface } },
              ...rest,
            ],
          } as Profile,
          selection,
        }),
      );
      return s;
    });

  it.effect(
    'a gesture takes the action chosen, from its defaults; its settings edit it; Nothing empties it',
    () =>
      Effect.gen(function* () {
        const s = yield* editing({ tap: brightness });
        s.send(SurfaceEditorMessage.ChoseOperation({ slot: 'hold', id: 'demo.toggle' })).sent(
          DeckDraft,
          bound('hold', { action: 'demo.toggle', input: {} }),
        );
        s.send(SurfaceEditorMessage.ChangedInput({ slot: 'tap', value: { percent: 10 } })).sent(
          DeckDraft,
          bound('tap', { action: 'deck.set-brightness', input: { percent: 10 } }),
        );
        s.send(SurfaceEditorMessage.ChoseOperation({ slot: 'tap', id: '' })).sent(
          DeckDraft,
          bound('tap', null),
        );
      }),
  );

  it.effect('on a dial, a turn starts from the form’s defaults, without its delta', () =>
    Effect.gen(function* () {
      const s = yield* editing({}, Selection.Dial({ index: 1 }));
      s.send(
        SurfaceEditorMessage.ChoseOperation({ slot: 'turn', id: 'deck.adjust-brightness' }),
      ).sent(DeckDraft, bound('turn', { action: 'deck.adjust-brightness', input: {} }));
    }),
  );

  it.effect('sets colours, the value text, and a hold time within bounds', () =>
    Effect.gen(function* () {
      const s = yield* editing({ tap: brightness });
      s.send(SurfaceEditorMessage.PickedColor({ field: 'color', color: '#ff6b6b' })).sent(
        DeckDraft,
        edited(SurfaceEdit.Styled({ field: 'color', value: '#ff6b6b' })),
      );
      s.send(SurfaceEditorMessage.UpdatedValue({ value: '' })).sent(
        DeckDraft,
        edited(SurfaceEdit.Styled({ field: 'value', value: null })),
      );
      s.send(SurfaceEditorMessage.ChangedHold({ text: '800' })).sent(
        DeckDraft,
        edited(SurfaceEdit.HeldFor({ ms: 800 })),
      );
      // Out of bounds, nothing changes until it is valid.
      s.send(SurfaceEditorMessage.ChangedHold({ text: '20' })).expectNone();
    }),
  );

  it.effect('adds a source as a variable, named after it, and inserts it in the value', () =>
    Effect.gen(function* () {
      const s = yield* editing({ tap: brightness, value: 'Lamp ' });
      s.send(SurfaceEditorMessage.AddedVariable({ id: 'demo.lamp' })).sent(
        DeckDraft,
        edited(SurfaceEdit.Variable({ name: 'lamp', show: { operation: 'demo.lamp', input: {} } })),
      );
      s.send(SurfaceEditorMessage.InsertedVariable({ name: 'lamp' })).sent(
        DeckDraft,
        edited(SurfaceEdit.Styled({ field: 'value', value: 'Lamp {lamp}' })),
      );
      assert.strictEqual(variableName('monitor.cpu', ['cpu']), 'cpu2');
    }),
  );
});

describe('EditorGrid', () => {
  it.effect('arrows move the selection, Alt+arrows move the key, Delete clears it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EditorGrid, { layout });
      s.keepPending('catalogue');
      s.shared(DeckDraft, share());
      s.send(EditorGridMessage.PressedGridKey({ key: 'ArrowRight', alt: false })).sent(
        DeckDraft,
        DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 0 }) }),
      );
      s.shared(DeckDraft, share({ selection: Selection.Key({ index: 0 }) }));
      s.send(EditorGridMessage.PressedGridKey({ key: 'ArrowDown', alt: true })).sent(
        DeckDraft,
        DeckDraftMessage.SwappedKeys({ page: 'home', from: 0, to: 4 }),
      );
      s.send(EditorGridMessage.PressedGridKey({ key: 'Delete', alt: false })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({ page: 'home', index: 0, tile: null }),
      );
      s.send(EditorGridMessage.DroppedKey({ from: 1, to: 6 })).sent(
        DeckDraft,
        DeckDraftMessage.SwappedKeys({ page: 'home', from: 1, to: 6 }),
      );
      // Dropping a key on itself changes nothing.
      s.send(EditorGridMessage.DroppedKey({ from: 3, to: 3 })).send(
        EditorGridMessage.PressedGridKey({ key: 'Escape', alt: false }),
      );
      s.sent(DeckDraft, DeckDraftMessage.SelectedSurface({ selection: null }));
    }),
  );
});

describe('EditorGrid drops', () => {
  it.effect('an action or source dropped from the library goes on that key or dial', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(EditorGrid, { layout });
      s.loaded('catalogue', catalogue);
      s.shared(DeckDraft, share());
      const target = Selection.Dial({ index: 2 });
      s.send(EditorGridMessage.DroppedOperation({ id: 'deck.adjust-brightness', target })).sent(
        DeckDraft,
        DeckDraftMessage.Placed({
          operation: operation('deck.adjust-brightness'),
          input: {},
          target,
        }),
      );
      // Its form's defaults come along; an unknown id changes nothing.
      s.send(
        EditorGridMessage.DroppedOperation({
          id: 'demo.lamp',
          target: Selection.Key({ index: 5 }),
        }),
      ).sent(
        DeckDraft,
        DeckDraftMessage.Placed({
          operation: operation('demo.lamp'),
          input: startingInput(operation('demo.lamp')),
          target: Selection.Key({ index: 5 }),
        }),
      );
      s.send(
        EditorGridMessage.DroppedOperation({
          id: 'gone.away',
          target: Selection.Key({ index: 5 }),
        }),
      ).expectNone();
    }),
  );
});

describe('PageTitle', () => {
  it.effect('names the page by its path, and a page above it opens that page', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        trail(profile as Profile, 'music').map((page) => page.name),
        ['Home', 'Music'],
      );
      const s = yield* Story.make(PageTitle, {
        mode: 'edit',
        saved: profile as Profile,
        onDeck: 'home',
      });
      s.shared(DeckDraft, share({ page: 'music' }));
      s.send(PageTitleMessage.ClickedCrumb({ page: 'home' })).sent(
        DeckDraft,
        DeckDraftMessage.OpenedPage({ page: 'home' }),
      );
    }),
  );

  it.effect('renames and deletes (after confirming) the page being edited', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PageTitle, {
        mode: 'edit',
        saved: profile as Profile,
        onDeck: 'home',
      });
      s.shared(DeckDraft, share({ page: 'music' }));
      s.send(PageTitleMessage.ClickedRename());
      assert.strictEqual(s.model.text, 'Music');
      s.send(PageTitleMessage.UpdatedName({ text: '   ' })).send(PageTitleMessage.SubmittedName());
      assert.strictEqual(s.model.error, 'Give it a name');
      s.send(PageTitleMessage.UpdatedName({ text: 'Tunes' }))
        .send(PageTitleMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.RenamedPage({ page: 'music', name: 'Tunes' }));
      s.send(PageTitleMessage.ClickedDelete()).send(PageTitleMessage.ClosedConfirm()).expectNone();
      s.send(PageTitleMessage.ClickedDelete())
        .send(PageTitleMessage.ConfirmedDelete())
        .sent(DeckDraft, DeckDraftMessage.RemovedPage({ page: 'music' }));
    }),
  );
});

const deckRoute = StudioRoute.Deck({ search: { mode: 'use', pane: 'library' } });

describe('PageDots', () => {
  const saved = profile as Profile;

  it.effect('in Use a dot shows that page on the deck; in Edit it opens it in the editor', () =>
    Effect.gen(function* () {
      const use = yield* Story.make(PageDotsNoDeps, {
        mode: 'use',
        saved,
        onDeck: 'home',
        route: deckRoute,
      });
      use.shared(DeckDraft, share());
      use.send(PageDotsMessage.ClickedPage({ page: 'music' })).expectExact(OpenOnDeck);
      assert.deepStrictEqual(use.pending[0]?.command.args, { page: 'music' });
      use.resolve(OpenOnDeck, PageDotsMessage.OpenedOnDeck());
      // + in Use adds the page and opens Edit on it.
      use
        .send(PageDotsMessage.ClickedAdd())
        .sent(DeckDraft, DeckDraftMessage.AddedPage({ name: `Page ${topPages(saved).length + 1}` }))
        .expectExact(Router.PatchSearch);
      assert.deepInclude(use.pending[0]?.command.args, { patch: { mode: 'edit' } });
      use.resolve(Router.PatchSearch, 'navigated');

      const edit = yield* Story.make(PageDotsNoDeps, {
        mode: 'edit',
        saved,
        onDeck: 'home',
        route: deckRoute,
      });
      edit.shared(DeckDraft, share());
      edit
        .send(PageDotsMessage.ClickedPage({ page: 'music' }))
        .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
        .expectNone();
      // In Edit, it only adds the page.
      edit
        .send(PageDotsMessage.ClickedAdd())
        .sent(DeckDraft, DeckDraftMessage.AddedPage({ name: `Page ${topPages(saved).length + 1}` }))
        .expectNone();
    }),
  );

  it('lists pages but not folders, which their keys open', () => {
    // The fixture's Music page is opened by a key on Home: a folder.
    assert.deepStrictEqual(
      topPages(saved).map((page) => page.id),
      ['home'],
    );
    assert.deepStrictEqual(
      topPages({
        ...saved,
        pages: [...saved.pages, { id: 'two', name: 'Two', keys: {}, dials: {} }],
      }).map((page) => page.id),
      ['home', 'two'],
    );
  });
});

describe('Library', () => {
  it.effect('folds plugins open, searches, opens an item and places it on the deck', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LibraryNoDeps, { route: deckRoute });
      s.loaded('catalogue', catalogue);
      s.loaded('snapshot', snapshot());
      s.loaded('prefs', {});
      s.shared(DeckDraft, share());
      s.send(LibraryMessage.ToggledPlugin({ id: 'demo' })).send(
        LibraryMessage.ToggledPlugin({ id: 'deck' }),
      );
      assert.deepStrictEqual(s.model.open, ['demo', 'deck']);
      s.send(LibraryMessage.ToggledPlugin({ id: 'demo' }));
      assert.deepStrictEqual(s.model.open, ['deck']);
      s.send(LibraryMessage.UpdatedSearch({ text: 'lamp' }));
      assert.strictEqual(s.model.text, 'lamp');
      s.send(LibraryMessage.ToggledOperation({ id: 'demo.toggle' }));
      assert.strictEqual(s.model.expanded, 'demo.toggle');
      s.send(LibraryMessage.ToggledOperation({ id: 'demo.toggle' }));
      assert.isNull(s.model.expanded);
      s.send(LibraryMessage.ClickedPlace({ id: 'deck.set-brightness' })).sent(
        DeckDraft,
        DeckDraftMessage.Placed({
          operation: operation('deck.set-brightness'),
          input: startingInput(operation('deck.set-brightness')),
          target: null,
        }),
      );
    }),
  );
});

describe('Presets in the editor', () => {
  it.effect('New makes a key of one’s own and opens Edit; dropped, it lands where it fell', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LibraryNoDeps, { route: deckRoute });
      s.loaded('catalogue', catalogue);
      s.loaded('snapshot', snapshot());
      s.loaded('prefs', {});
      s.shared(DeckDraft, share());
      s.send(LibraryMessage.ClickedNew({ icon: 'zap' }))
        .sent(DeckDraft, DeckDraftMessage.AddedBlank({ target: null, icon: 'zap' }))
        .expectExact(Router.PatchSearch);
      assert.deepInclude(s.pending[0]?.command.args, { patch: { mode: 'edit' } });
      s.resolve(Router.PatchSearch, 'navigated');
      const grid = yield* Story.make(EditorGrid, { layout });
      grid.loaded('catalogue', catalogue);
      grid.shared(DeckDraft, share());
      const dial = Selection.Dial({ index: 2 });
      grid
        .send(EditorGridMessage.DroppedNew({ target: dial, icon: '' }))
        .sent(DeckDraft, DeckDraftMessage.AddedBlank({ target: dial }));
    }),
  );

  it.effect('the library shows tiles or a list, and keeps the choice', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LibraryNoDeps, { route: deckRoute });
      s.loaded('catalogue', catalogue);
      s.loaded('snapshot', snapshot());
      s.loaded('prefs', { libraryView: 'tiles' });
      s.shared(DeckDraft, share());
      s.send(LibraryMessage.ChoseView({ view: 'list' }));
      assert.strictEqual(s.model.view, 'list');
      s.expectExact(SavePrefs);
      assert.deepStrictEqual(s.pending[0]?.command.args, { prefs: { libraryView: 'list' } });
      s.resolve(SavePrefs, undefined);
    }),
  );

  it('every action and source is a key: an action taps, a source shows, one needing settings shows its name', () => {
    const preview = (id: string) => {
      const found = findOperation(catalogue, id);
      if (found === undefined) throw new Error(id);
      return operationPreview(found);
    };
    assert.deepStrictEqual(preview('demo.toggle'), {
      kind: 'key',
      surface: { tap: { action: 'demo.toggle', input: {} } },
    });
    assert.deepStrictEqual(preview('demo.lamp'), {
      kind: 'key',
      surface: { show: { operation: 'demo.lamp', input: {} } },
    });
  });

  it.effect('a ready tile lands configured, by a click or dropped with its config', () =>
    Effect.gen(function* () {
      const preset = findPreset(catalogue, 'demo.slot');
      if (preset === undefined) throw new Error('no demo.slot');
      const ready = yield* Story.make(ReadyTilesNoDeps, { preset, layout, view: 'tiles' });
      ready
        .send(ReadyTilesMessage.ClickedTile({ config: { slot: 3 } }))
        .sent(
          DeckDraft,
          DeckDraftMessage.PlacedPreset({ preset, target: null, config: { slot: 3 } }),
        );
      const grid = yield* Story.make(EditorGrid, { layout });
      grid.loaded('catalogue', catalogue);
      grid.shared(DeckDraft, share());
      const target = Selection.Dial({ index: 2 });
      grid
        .send(
          EditorGridMessage.DroppedPreset({
            id: 'demo.slot',
            target,
            ...readyConfig(Json.stringify({ slot: 3 })),
          }),
        )
        .sent(DeckDraft, DeckDraftMessage.PlacedPreset({ preset, target, config: { slot: 3 } }));
      assert.deepStrictEqual(readyConfig('{broken'), {});
    }),
  );

  it.effect('the library places a tile; the grid takes one dropped; its editor sets it up', () =>
    Effect.gen(function* () {
      const preset = findPreset(catalogue, 'demo.slot');
      if (preset === undefined) throw new Error('no demo.slot');
      const library = yield* Story.make(LibraryNoDeps, { route: deckRoute });
      library.loaded('catalogue', catalogue);
      library.loaded('snapshot', snapshot());
      library.loaded('prefs', {});
      library.shared(DeckDraft, share());
      library
        .send(LibraryMessage.ClickedPlacePreset({ id: 'demo.slot' }))
        .sent(DeckDraft, DeckDraftMessage.PlacedPreset({ preset, target: null }));

      const grid = yield* Story.make(EditorGrid, { layout });
      grid.loaded('catalogue', catalogue);
      grid.shared(DeckDraft, share());
      const target = Selection.Dial({ index: 3 });
      grid
        .send(EditorGridMessage.DroppedPreset({ id: 'demo.slot', target }))
        .sent(DeckDraft, DeckDraftMessage.PlacedPreset({ preset, target }));

      const placed = { preset: { id: 'demo.slot', config: {} } };
      // Selected, the key's editor sets it up.
      const editor = yield* Story.make(SurfaceEditorNoDeps, { layout });
      editor.loaded('catalogue', catalogue);
      editor.shared(
        DeckDraft,
        share({
          draft: {
            ...profile,
            pages: [{ ...profile.pages[0]!, dials: { '3': placed } }, ...profile.pages.slice(1)],
          } as Profile,
          selection: target,
        }),
      );
      editor.send(SurfaceEditorMessage.ChangedPresetConfig({ config: { slot: 2 } })).sent(
        DeckDraft,
        DeckDraftMessage.EditedSurface({
          edit: SurfaceEdit.PresetConfig({ config: { slot: 2 } }),
        }),
      );
    }),
  );
});
