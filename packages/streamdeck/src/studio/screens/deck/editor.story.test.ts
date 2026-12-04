import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../../../profile/Profile.ts';
import { Selection } from '../../editor/Grid.ts';
import { DeckDraft, DeckDraftMessage, type DeckDraftShare } from './DeckDraft.ts';
import { EditorGrid, EditorGridMessage } from './EditorGrid.ts';
import { Inspector, InspectorMessage } from './Inspector.ts';
import { Naming, PageBar, PageBarMessage } from './PageBar.ts';
import { OpenOnDeck, PageDotsMessage, PageDotsNoDeps, topPages } from './PageDots.ts';
import { LibraryMessage, LibraryNoDeps, startingInput } from '../library/Library.ts';
import { findOperation, findPreset } from '../../editor/Catalogue.ts';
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

describe('Inspector', () => {
  it.effect('edits the selected key: label, icon, gestures and what it shows', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Inspector, { layout });
      s.shared(DeckDraft, share({ selection: Selection.Key({ index: 0 }) }));
      s.send(InspectorMessage.UpdatedLabel({ label: 'Lamp' })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({
          page: 'home',
          index: 0,
          tile: { tap: { action: 'demo.toggle', input: {} }, label: 'Lamp' },
        }),
      );
      s.send(InspectorMessage.ChangedBinding({ slot: 'hold', binding: brightness })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({
          page: 'home',
          index: 0,
          tile: { tap: { action: 'demo.toggle', input: {} }, hold: brightness },
        }),
      );
      s.send(
        InspectorMessage.ChangedBinding({
          slot: 'show',
          binding: { action: 'demo.lamp', input: {} },
        }),
      ).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({
          page: 'home',
          index: 0,
          tile: {
            tap: { action: 'demo.toggle', input: {} },
            show: { operation: 'demo.lamp', input: {} },
          },
        }),
      );
      // Removing the only action leaves nothing: the key is cleared.
      s.send(InspectorMessage.ChangedBinding({ slot: 'tap', binding: null })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({ page: 'home', index: 0, tile: null }),
      );
    }),
  );

  it.effect('an empty label or the default icon removes the field', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Inspector, { layout });
      s.shared(DeckDraft, share({ selection: Selection.Key({ index: 1 }) }));
      const folder = { tap: { action: 'deck.open-page', input: { page: 'music' } } };
      s.send(InspectorMessage.UpdatedLabel({ label: '' })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({
          page: 'home',
          index: 1,
          tile: { ...folder, icon: 'folder' },
        }),
      );
      s.send(InspectorMessage.PickedIcon({ icon: null })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedKey({
          page: 'home',
          index: 1,
          tile: { ...folder, label: 'Music' },
        }),
      );
      s.send(InspectorMessage.ClickedOpenFolder({ page: 'music' })).sent(
        DeckDraft,
        DeckDraftMessage.OpenedPage({ page: 'music' }),
      );
    }),
  );

  it.effect('edits a dial on its own record', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Inspector, { layout });
      s.shared(DeckDraft, share({ selection: Selection.Dial({ index: 1 }) }));
      const turn = { action: 'deck.adjust-brightness', input: {} };
      s.send(InspectorMessage.ChangedBinding({ slot: 'turn', binding: turn })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedDial({ page: 'home', index: 1, dial: { turn } }),
      );
    }),
  );

  it.effect('with nothing selected, edits go nowhere', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(Inspector, { layout });
      s.shared(DeckDraft, share());
      s.send(InspectorMessage.UpdatedLabel({ label: 'x' })).send(InspectorMessage.ClickedClear());
      assert.isFalse(s.model.advanced);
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

describe('PageBar', () => {
  it.effect('adds a folder after asking its name, and refuses an empty one', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PageBar, {});
      s.shared(DeckDraft, share());
      s.send(PageBarMessage.ClickedNewFolder());
      assert.deepStrictEqual(s.model.naming, Naming.NewFolder());
      s.send(PageBarMessage.UpdatedName({ text: '   ' })).send(PageBarMessage.SubmittedName());
      assert.strictEqual(s.model.error, 'Give it a name');
      s.send(PageBarMessage.UpdatedName({ text: '  Lights ' }))
        .send(PageBarMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.AddedFolder({ name: 'Lights' }));
      assert.isNull(s.model.naming);
      s.send(PageBarMessage.ClickedNewFolder()).send(
        PageBarMessage.PressedNameKey({ key: 'Escape' }),
      );
      assert.isNull(s.model.naming);
    }),
  );

  it.effect('renames and deletes (after confirming) the page being edited', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PageBar, {});
      s.shared(DeckDraft, share({ page: 'music' }));
      s.send(PageBarMessage.ClickedRename());
      assert.strictEqual(s.model.text, 'Music');
      s.send(PageBarMessage.UpdatedName({ text: 'Tunes' }))
        .send(PageBarMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.RenamedPage({ page: 'music', name: 'Tunes' }));
      s.send(PageBarMessage.ClickedDelete()).send(PageBarMessage.ClosedConfirm()).expectNone();
      s.send(PageBarMessage.ClickedDelete())
        .send(PageBarMessage.ConfirmedDelete())
        .sent(DeckDraft, DeckDraftMessage.RemovedPage({ page: 'music' }));
    }),
  );
});

describe('PageDots', () => {
  const saved = profile as Profile;

  it.effect('in Use a dot shows that page on the deck; in Edit it opens it in the editor', () =>
    Effect.gen(function* () {
      const use = yield* Story.make(PageDotsNoDeps, { mode: 'use', saved, onDeck: 'home' });
      use.shared(DeckDraft, share());
      use.send(PageDotsMessage.ClickedPage({ page: 'music' })).expectExact(OpenOnDeck);
      assert.deepStrictEqual(use.pending[0]?.command.args, { page: 'music' });
      use.resolve(OpenOnDeck, PageDotsMessage.OpenedOnDeck());

      const edit = yield* Story.make(PageDotsNoDeps, { mode: 'edit', saved, onDeck: 'home' });
      edit.shared(DeckDraft, share());
      edit
        .send(PageDotsMessage.ClickedPage({ page: 'music' }))
        .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
        .expectNone();
      edit
        .send(PageDotsMessage.ClickedAdd())
        .sent(
          DeckDraft,
          DeckDraftMessage.AddedPage({ name: `Page ${topPages(saved).length + 1}` }),
        );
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
      const s = yield* Story.make(LibraryNoDeps, {});
      s.loaded('catalogue', catalogue);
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
  it.effect('the library places a tile; the grid takes one dropped; the inspector sets it up', () =>
    Effect.gen(function* () {
      const preset = findPreset(catalogue, 'demo.slot');
      if (preset === undefined) throw new Error('no demo.slot');
      const library = yield* Story.make(LibraryNoDeps, {});
      library.loaded('catalogue', catalogue);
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
      const inspector = yield* Story.make(Inspector, { layout });
      inspector.shared(
        DeckDraft,
        share({
          draft: {
            ...profile,
            pages: [{ ...profile.pages[0]!, dials: { '3': placed } }, ...profile.pages.slice(1)],
          } as Profile,
          selection: target,
        }),
      );
      inspector.send(InspectorMessage.ChangedPresetConfig({ config: { slot: 2 } })).sent(
        DeckDraft,
        DeckDraftMessage.ReplacedDial({
          page: 'home',
          index: 3,
          dial: { preset: { id: 'demo.slot', config: { slot: 2 } } },
        }),
      );
    }),
  );
});
