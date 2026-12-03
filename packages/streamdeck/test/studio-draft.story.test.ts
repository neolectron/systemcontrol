import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { ToastProvider } from 'effect/ui/kit';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../src/deck/Profile.ts';
import * as Ops from '../src/studio/ProfileOps.ts';
import { toast } from '../web/app/components/Toasts.ts';
import { Selection } from '../src/studio/Grid.ts';
import { DeckDraft, DeckDraftMessage, SaveProfile, dirty } from '../web/app/deck/DeckDraft.ts';
import { profile, snapshot } from './studio-fixtures.ts';

const toggle = { action: 'demo.toggle', input: {} };
const brightness = { action: 'deck.set-brightness', input: { percent: 40 } };

const loaded = Effect.gen(function* () {
  const s = yield* Story.make(DeckDraft, {});
  s.loaded('snapshot', snapshot());
  return s;
});

describe('DeckDraft', () => {
  it.effect('starts from the saved profile on its home page, clean', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      assert.deepStrictEqual(s.model.draft, profile);
      assert.strictEqual(s.model.page, 'home');
      assert.isFalse(dirty(s.model));
    }),
  );

  it.effect('edits make it dirty, a save sends the draft and makes it clean again', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.ReplacedKey({ page: 'home', index: 2, tile: { tap: brightness } }));
      assert.isTrue(dirty(s.model));
      const draft = s.model.draft as Profile;
      s.send(DeckDraftMessage.RequestedSave()).expectExact(SaveProfile);
      assert.deepStrictEqual(s.pending[0]?.command.args, { profile: draft });
      assert.isTrue(s.model.saving);
      // The engine echoes the saved profile before the RPC answers: not a conflict.
      s.loaded('snapshot', snapshot(draft));
      assert.isFalse(s.model.conflict);
      s.resolve(SaveProfile, DeckDraftMessage.SucceededSaveProfile({ profile: draft }));
      s.sent(ToastProvider, toast('save', 'Saved', 'success', 'The deck now shows your changes.'));
      assert.isFalse(dirty(s.model));
      assert.isFalse(s.model.saving);
    }),
  );

  it.effect('a failed save keeps the draft and says why', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.ReplacedKey({ page: 'home', index: 2, tile: { tap: brightness } }));
      s.send(DeckDraftMessage.RequestedSave());
      s.resolve(SaveProfile, DeckDraftMessage.FailedSaveProfile({ reason: 'Disk full' }));
      s.sent(ToastProvider, toast('save', 'Couldn’t save', 'error', 'Disk full'));
      assert.isTrue(dirty(s.model));
    }),
  );

  it.effect('a clean draft follows changes saved elsewhere; a dirty one asks', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      const elsewhere = Ops.setKey(profile, 'home', 5, { tap: toggle });
      s.loaded('snapshot', snapshot(elsewhere));
      assert.deepStrictEqual(s.model.draft, elsewhere);
      assert.isFalse(s.model.conflict);

      s.send(DeckDraftMessage.RenamedPage({ page: 'music', name: 'Tunes' }));
      const again = Ops.setKey(elsewhere, 'home', 6, { tap: toggle });
      s.loaded('snapshot', snapshot(again));
      assert.isTrue(s.model.conflict);
      assert.strictEqual(Ops.findPage(s.model.draft as Profile, 'music')?.name, 'Tunes');

      // Reload takes the saved profile and drops the local rename.
      s.send(DeckDraftMessage.RequestedReload());
      assert.deepStrictEqual(s.model.draft, again);
      assert.isFalse(s.model.conflict);
      assert.isFalse(dirty(s.model));
    }),
  );

  it.effect('keeping the draft after a conflict saves over the newer profile', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.RenamedPage({ page: 'music', name: 'Tunes' }));
      const newer = Ops.setKey(profile, 'home', 6, { tap: toggle });
      s.loaded('snapshot', snapshot(newer));
      s.send(DeckDraftMessage.KeptDraft());
      assert.isFalse(s.model.conflict);
      assert.deepStrictEqual(s.model.base, newer);
      assert.isTrue(dirty(s.model));
    }),
  );

  it.effect('a folder goes on the selected empty key and gets a back key', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 3 }) }));
      s.send(DeckDraftMessage.AddedFolder({ name: 'Lights' }));
      const draft = s.model.draft as Profile;
      assert.deepStrictEqual(Ops.findPage(draft, 'home')?.keys['3'], {
        label: 'Lights',
        icon: 'folder',
        tap: { action: 'deck.open-page', input: { page: 'lights' } },
      });
      assert.deepStrictEqual(Ops.findPage(draft, 'lights')?.keys['0'], Ops.backKey);
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 3 }));
    }),
  );

  it.effect('placing an action fills the selected key, else the first empty one', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.PlacedAction({ binding: brightness }));
      assert.deepStrictEqual(Ops.findPage(s.model.draft as Profile, 'home')?.keys['2'], {
        tap: brightness,
      });
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 2 }));

      s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 1 }) }));
      s.send(DeckDraftMessage.PlacedAction({ binding: toggle }));
      // The folder key keeps its label and icon; its tap is replaced.
      assert.deepStrictEqual(Ops.findPage(s.model.draft as Profile, 'home')?.keys['1'], {
        label: 'Music',
        icon: 'folder',
        tap: toggle,
      });
    }),
  );

  it.effect('a full page refuses a new action and says so', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      for (let index = 2; index < 8; index++)
        s.send(DeckDraftMessage.ReplacedKey({ page: 'home', index, tile: { tap: toggle } }));
      const before = s.model.draft;
      s.send(DeckDraftMessage.PlacedAction({ binding: brightness }));
      s.sent(
        ToastProvider,
        toast(
          'place',
          'This page is full',
          'error',
          'Select a key to replace, or open another page.',
        ),
      );
      assert.deepStrictEqual(s.model.draft, before);
    }),
  );

  it.effect('removing the edited page goes back home and unlinks its folder key', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.OpenedPage({ page: 'music' }));
      assert.strictEqual(s.model.page, 'music');
      s.send(DeckDraftMessage.RemovedPage({ page: 'music' }));
      assert.strictEqual(s.model.page, 'home');
      const draft = s.model.draft as Profile;
      assert.isUndefined(Ops.findPage(draft, 'music'));
      assert.isUndefined(Ops.findPage(draft, 'home')?.keys['1']);
      s.send(DeckDraftMessage.RequestedDiscard());
      assert.deepStrictEqual(s.model.draft, profile);
    }),
  );

  it.effect('swapping keys moves the selection with the dragged key', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.SwappedKeys({ page: 'home', from: 0, to: 4 }));
      const page = Ops.findPage(s.model.draft as Profile, 'home');
      assert.isUndefined(page?.keys['0']);
      assert.deepStrictEqual(page?.keys['4'], { tap: toggle });
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 4 }));
    }),
  );
});
