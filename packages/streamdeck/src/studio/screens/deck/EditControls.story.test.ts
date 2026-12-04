import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Router } from 'effect/ui';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../../../profile/Profile.ts';
import { profile } from '../../testing/fixtures.ts';
import { StudioRoute } from '../routes.ts';
import { DeckDraft, DeckDraftMessage, type DeckDraftShare } from './DeckDraft.ts';
import { EditControlsMessage, EditControlsNoDeps } from './EditControls.ts';

const route = StudioRoute.Deck({ search: { mode: 'edit', pane: 'library' } });
const share = (overrides: Partial<DeckDraftShare> = {}): DeckDraftShare => ({
  draft: profile as Profile,
  page: 'home',
  selection: null,
  dirty: false,
  conflict: false,
  saving: false,
  ...overrides,
});
const start = () => Story.make(EditControlsNoDeps, { route });
/** It went back to Use, keeping the rest of the URL. */
const leaves = (s: Effect.Success<ReturnType<typeof start>>) => {
  // The selection goes with Edit.
  s.sent(DeckDraft, DeckDraftMessage.SelectedSurface({ selection: null }));
  s.expectExact(Router.PatchSearch);
  assert.deepInclude(s.pending[0]?.command.args, { route, patch: { mode: 'use' } });
  s.resolve(Router.PatchSearch, 'navigated');
};

describe('EditControls', () => {
  it.effect('✓ with nothing changed just finishes editing', () =>
    Effect.gen(function* () {
      const s = yield* start();
      s.shared(DeckDraft, share());
      s.send(EditControlsMessage.ClickedDone());
      leaves(s);
    }),
  );

  it.effect('✓ with changes saves, and finishes only once the save landed', () =>
    Effect.gen(function* () {
      const s = yield* start();
      s.shared(DeckDraft, share({ dirty: true }));
      s.send(EditControlsMessage.ClickedDone())
        .sent(DeckDraft, DeckDraftMessage.RequestedSave())
        .expectNone();
      assert.isTrue(s.model.finishing);
      // Saving (the draft's change arrives as ChangedDraft): still editing.
      s.shared(DeckDraft, share({ dirty: true, saving: true }));
      s.expectNone();
      // Saved: done.
      s.shared(DeckDraft, share());
      leaves(s);
      assert.isFalse(s.model.finishing);
    }),
  );

  it.effect('a failed save keeps editing, with the changes', () =>
    Effect.gen(function* () {
      const s = yield* start();
      s.shared(DeckDraft, share({ dirty: true }));
      s.send(EditControlsMessage.ClickedDone()).sent(DeckDraft, DeckDraftMessage.RequestedSave());
      s.shared(DeckDraft, share({ dirty: true, saving: true }));
      s.shared(DeckDraft, share({ dirty: true, saving: false }));
      s.expectNone();
      assert.isFalse(s.model.finishing);
    }),
  );

  it.effect('✕ drops the changes and finishes; Ctrl+S saves and keeps editing', () =>
    Effect.gen(function* () {
      const s = yield* start();
      s.shared(DeckDraft, share({ dirty: true }));
      s.send(EditControlsMessage.PressedSaveShortcut())
        .sent(DeckDraft, DeckDraftMessage.RequestedSave())
        .expectNone();
      s.send(EditControlsMessage.ClickedCancel()).sent(
        DeckDraft,
        DeckDraftMessage.RequestedDiscard(),
      );
      leaves(s);
    }),
  );
});
