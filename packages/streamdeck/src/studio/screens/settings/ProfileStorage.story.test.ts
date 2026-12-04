import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Router } from 'effect/ui';
import { ToastProvider } from 'effect/ui/kit';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../../../profile/Profile.ts';
import { exportProfile } from '../../../profile/ProfileFile.ts';
import { catalogue, snapshot } from '../../testing/fixtures.ts';
import { toast } from '../components/Toasts.ts';
import { DeckDraft, DeckDraftMessage } from '../deck/DeckDraft.ts';
import { StudioRoute } from '../routes.ts';
import {
  ExportProfile,
  ProfileStorageMessage,
  ProfileStorageNoDeps,
  ReadProfile,
} from './ProfileStorage.ts';

const route = StudioRoute.Deck({ search: { mode: 'use', pane: 'settings' } });
const start = Effect.gen(function* () {
  const s = yield* Story.make(ProfileStorageNoDeps, { route });
  s.loaded('snapshot', snapshot());
  s.loaded('catalogue', catalogue);
  return s;
});

describe('ProfileStorage', () => {
  it.effect('exports through the deck plugin', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.send(ProfileStorageMessage.ClickedExport()).expectExact(ExportProfile);
      s.resolve(ExportProfile, ProfileStorageMessage.Exported());
    }),
  );

  it.effect('an imported file becomes the draft, opens Edit and lists what won’t work here', () =>
    Effect.gen(function* () {
      const s = yield* start;
      const file = new File(['{}'], 'mine.json');
      s.send(ProfileStorageMessage.ChoseFile({ file })).expectExact(ReadProfile);
      s.resolve(
        ReadProfile,
        ProfileStorageMessage.FailedRead({ reason: 'mine.json isn’t a systemcontrol profile.' }),
      );
      s.sent(
        ToastProvider,
        toast('profile', 'Couldn’t import', 'error', 'mine.json isn’t a systemcontrol profile.'),
      );

      const profile: Profile = {
        home: 'home',
        pages: [
          {
            id: 'home',
            name: 'Home',
            keys: { '0': { tap: { action: 'obs.record', input: {} } } },
            dials: {},
          },
        ],
      };
      s.send(
        ProfileStorageMessage.ReadFile({
          file: exportProfile(profile, snapshot().layout),
          name: 'friend.json',
        }),
      )
        .sent(DeckDraft, DeckDraftMessage.ImportedProfile({ profile }))
        .sent(
          ToastProvider,
          toast(
            'profile',
            'Imported friend.json',
            'success',
            'Check it on the deck, then ✓ to apply or ✕ to drop it.',
          ),
        )
        .expectExact(Router.PatchSearch);
      assert.deepInclude(s.pending[0]?.command.args, { route, patch: { mode: 'edit' } });
      s.resolve(Router.PatchSearch, 'navigated');
      assert.strictEqual(s.model.imported?.name, 'friend.json');
      assert.lengthOf(s.model.imported?.warnings ?? [], 1);
      assert.include(s.model.imported?.warnings[0], 'obs');
    }),
  );
});
