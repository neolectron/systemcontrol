import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Router } from 'effect/ui';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../src/deck/Profile.ts';
import { Selection } from '../src/studio/Grid.ts';
import { DeckDraft, DeckDraftMessage, type DeckDraftShare } from '../web/app/deck/DeckDraft.ts';
import { EditorGrid, EditorGridMessage } from '../web/app/deck/EditorGrid.ts';
import { Inspector, InspectorMessage } from '../web/app/deck/Inspector.ts';
import { Naming, PagesSidebar, PagesSidebarMessage } from '../web/app/deck/PagesSidebar.ts';
import { PluginsScreenMessage, PluginsScreenNoDeps } from '../web/app/plugins/PluginsScreen.ts';
import { StudioRoute } from '../web/app/routes.ts';
import { profile, snapshot } from './studio-fixtures.ts';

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

describe('PagesSidebar', () => {
  it.effect('adds a page and a folder after asking for their names', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PagesSidebar, {});
      s.shared(DeckDraft, share());
      s.send(PagesSidebarMessage.ClickedNewPage());
      assert.deepStrictEqual(s.model.naming, Naming.NewPage());
      assert.strictEqual(s.model.text, 'Page 3');
      s.send(PagesSidebarMessage.UpdatedName({ text: '  Lights ' }))
        .send(PagesSidebarMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.AddedPage({ name: 'Lights' }));
      assert.isNull(s.model.naming);

      s.send(PagesSidebarMessage.ClickedNewFolder())
        .send(PagesSidebarMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.AddedFolder({ name: 'New folder' }));
    }),
  );

  it.effect('refuses an empty name and Escape cancels', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PagesSidebar, {});
      s.shared(DeckDraft, share());
      s.send(PagesSidebarMessage.ClickedRename({ page: 'music' }));
      assert.strictEqual(s.model.text, 'Music');
      s.send(PagesSidebarMessage.UpdatedName({ text: '   ' })).send(
        PagesSidebarMessage.SubmittedName(),
      );
      assert.strictEqual(s.model.error, 'Give it a name');
      s.send(PagesSidebarMessage.PressedNameKey({ key: 'Escape' }));
      assert.isNull(s.model.naming);
    }),
  );

  it.effect('renames, opens and deletes (after confirming) a page', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PagesSidebar, {});
      s.shared(DeckDraft, share());
      s.send(PagesSidebarMessage.ClickedRename({ page: 'music' }))
        .send(PagesSidebarMessage.UpdatedName({ text: 'Tunes' }))
        .send(PagesSidebarMessage.SubmittedName())
        .sent(DeckDraft, DeckDraftMessage.RenamedPage({ page: 'music', name: 'Tunes' }));
      s.send(PagesSidebarMessage.ClickedPage({ page: 'music' })).sent(
        DeckDraft,
        DeckDraftMessage.OpenedPage({ page: 'music' }),
      );
      s.send(PagesSidebarMessage.ClickedDelete({ page: 'music' }));
      assert.strictEqual(s.model.deleting, 'music');
      s.send(PagesSidebarMessage.ClosedConfirm());
      assert.isNull(s.model.deleting);
      s.send(PagesSidebarMessage.ClickedDelete({ page: 'music' }))
        .send(PagesSidebarMessage.ConfirmedDelete())
        .sent(DeckDraft, DeckDraftMessage.RemovedPage({ page: 'music' }));
    }),
  );
});

describe('PluginsScreen', () => {
  const route = StudioRoute.Plugins({ search: {} });

  it.effect('opens and closes plugins; the search goes to the URL', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(PluginsScreenNoDeps, { route });
      s.keepPending('catalogue');
      s.send(PluginsScreenMessage.ToggledPlugin({ id: 'demo' })).send(
        PluginsScreenMessage.ToggledPlugin({ id: 'deck' }),
      );
      assert.deepStrictEqual(s.model.open, ['demo', 'deck']);
      s.send(PluginsScreenMessage.ToggledPlugin({ id: 'demo' }));
      assert.deepStrictEqual(s.model.open, ['deck']);
      s.send(PluginsScreenMessage.UpdatedSearch({ text: 'lamp' }));
      assert.strictEqual(s.pending[0]?.command.name, 'effect/ui/Router/PatchSearch');
      s.expectExact(Router.PatchSearch);
      assert.deepInclude(s.pending[0]?.command.args, { route, patch: { q: 'lamp' } });
      s.resolve(Router.PatchSearch, 'navigated');
    }),
  );
});
