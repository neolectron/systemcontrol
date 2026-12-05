import { folderPreset } from '../../../engine/OrganizationPlugin.ts';
import { assert, describe, it } from '@effect/vitest';
import { Effect, type Schema } from 'effect';
import { ToastProvider } from 'effect/ui/kit';
import { Story } from 'effect/ui/testing';
import type { Profile } from '../../../profile/Profile.ts';
import * as Ops from '../../editor/ProfileOps.ts';
import { toast } from '../components/Toasts.ts';
import { Selection } from '../../editor/Grid.ts';
import { DeckDraft, DeckDraftMessage, SaveProfile, SurfaceEdit, dirty } from './DeckDraft.ts';
import { findOperation, findPreset } from '../../editor/Catalogue.ts';
import { catalogue, profile, snapshot } from '../../testing/fixtures.ts';

const toggle = { action: 'demo.toggle', input: {} };
const brightness = { action: 'deck.set-brightness', input: { percent: 40 } };

/** The draft's `Placed` for a catalogue operation by id. */
const Placed = (id: string, input: Schema.Json, target: Selection | null) => {
  const operation = findOperation(catalogue, id);
  if (operation === undefined) throw new Error(`no ${id} in the fixtures`);
  return DeckDraftMessage.Placed({ operation, input, target });
};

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
      s.sent(ToastProvider, toast('save', 'Saved', 'success'));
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

  it.effect(
    'a dropped folder tile makes its folder: a page with a back key, opened by a key here',
    () =>
      Effect.gen(function* () {
        const s = yield* loaded;
        const folder = {
          id: folderPreset,
          plugin: 'organization',
          title: 'Folder',
          description: 'A folder.',
          surface: 'key',
          config: { dialect: 'draft-2020-12', schema: { type: 'object' }, definitions: {} },
        } as const;
        s.send(
          DeckDraftMessage.PlacedPreset({ preset: folder, target: Selection.Key({ index: 3 }) }),
        );
        const draft = s.model.draft as Profile;
        const name = `Folder ${profile.pages.length}`;
        const id = name.toLowerCase().replace(' ', '-');
        assert.deepStrictEqual(Ops.findPage(draft, 'home')?.keys['3'], {
          label: name,
          icon: 'folder',
          tap: { action: 'deck.open-page', input: { page: id } },
        });
        assert.deepStrictEqual(Ops.findPage(draft, id)?.keys['0'], Ops.backKey);
        // Renamed, its key follows.
        s.send(DeckDraftMessage.RenamedPage({ page: id, name: 'Lights' }));
        assert.strictEqual(
          Ops.findPage(s.model.draft as Profile, 'home')?.keys['3']?.label,
          'Lights',
        );
        assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 3 }));
      }),
  );

  it.effect('placing puts an operation on the target, the selection or the first empty key', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      const home = () => Ops.findPage(s.model.draft as Profile, 'home');
      s.send(Placed('deck.set-brightness', { percent: 40 }, null));
      assert.deepStrictEqual(home()?.keys['2'], { tap: brightness });
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 2 }));

      s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 1 }) }));
      s.send(Placed('demo.toggle', {}, null));
      // The folder key keeps its label and icon; its tap is replaced.
      assert.deepStrictEqual(home()?.keys['1'], { label: 'Music', icon: 'folder', tap: toggle });

      // On a dial: an action taking a delta turns, another presses; a source is shown.
      s.send(Placed('deck.adjust-brightness', {}, Selection.Dial({ index: 4 })));
      assert.deepStrictEqual(home()?.dials['4']?.turn, {
        action: 'deck.adjust-brightness',
        input: {},
      });
      s.send(Placed('demo.toggle', {}, Selection.Dial({ index: 4 })));
      assert.deepStrictEqual(home()?.dials['4']?.press, toggle);
      s.send(Placed('demo.lamp', {}, Selection.Key({ index: 6 })));
      assert.deepStrictEqual(home()?.keys['6'], { show: { operation: 'demo.lamp', input: {} } });
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 6 }));
    }),
  );

  it.effect('a full page refuses a new action and says so', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      for (let index = 2; index < 8; index++)
        s.send(DeckDraftMessage.ReplacedKey({ page: 'home', index, tile: { tap: toggle } }));
      const before = s.model.draft;
      s.send(Placed('deck.set-brightness', { percent: 40 }, null));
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

  it.effect('a preset goes on a surface of its kind, unconfigured if its config is empty', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      const preset = (id: string) => {
        const found = findPreset(catalogue, id);
        if (found === undefined) throw new Error(`no ${id}`);
        return found;
      };
      const home = () => Ops.findPage(s.model.draft as Profile, 'home');
      s.send(DeckDraftMessage.PlacedPreset({ preset: preset('demo.lamp-key'), target: null }));
      assert.deepStrictEqual(home()?.keys['2'], { preset: { id: 'demo.lamp-key', config: {} } });
      assert.deepStrictEqual(s.model.selection, Selection.Key({ index: 2 }));
      // A dial preset fills the first free dial, waiting for its slot.
      s.send(DeckDraftMessage.PlacedPreset({ preset: preset('demo.slot'), target: null }));
      const [index] = Object.keys(home()?.dials ?? {}).filter(
        (key) => home()?.dials[key]?.preset !== undefined,
      );
      assert.deepStrictEqual(home()?.dials[index ?? '']?.preset?.id, 'demo.slot');
      assert.strictEqual(s.model.selection?._tag, 'Dial');
      // Dropped on the wrong kind of surface: refused, and said.
      const before = s.model.draft;
      s.send(
        DeckDraftMessage.PlacedPreset({
          preset: preset('demo.slot'),
          target: Selection.Key({ index: 6 }),
        }),
      );
      s.sent(ToastProvider, toast('place', 'Slot goes on a dial', 'error', 'Drop it on a dial.'));
      assert.deepStrictEqual(s.model.draft, before);
    }),
  );

  it.effect(
    'a strip preset becomes the page’s strip app, wherever it is dropped, and can be removed',
    () =>
      Effect.gen(function* () {
        const s = yield* loaded;
        const strip = findPreset(catalogue, 'demo.strip');
        if (strip === undefined) throw new Error('no demo.strip');
        const home = () => Ops.findPage(s.model.draft as Profile, 'home');
        const dialsBefore = home()?.dials;
        s.send(
          DeckDraftMessage.PlacedPreset({ preset: strip, target: Selection.Key({ index: 3 }) }),
        );
        assert.deepStrictEqual(home()?.strip, { id: 'demo.strip', config: {} });
        // The page's own dials stay: they override the strip where they're set.
        assert.deepStrictEqual(home()?.dials, dialsBefore);
        assert.deepStrictEqual(s.model.selection, Selection.Dial({ index: 0 }));
        s.send(DeckDraftMessage.ChangedStrip({ page: 'home', strip: null }));
        assert.isUndefined(home()?.strip);
      }),
  );

  it.effect(
    'edits the selected surface: label, icon, gestures, what it shows; empty clears it',
    () =>
      Effect.gen(function* () {
        const s = yield* loaded;
        const edit = (change: SurfaceEdit) =>
          s.send(DeckDraftMessage.EditedSurface({ edit: change }));
        const key = () => Ops.findPage(s.model.draft as Profile, 'home')?.keys['0'];
        // Nothing selected: nothing changes.
        edit(SurfaceEdit.Label({ label: 'x' }));
        assert.isFalse(dirty(s.model));
        s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 0 }) }));
        edit(SurfaceEdit.Label({ label: 'Lamp' }));
        edit(SurfaceEdit.Bound({ slot: 'hold', binding: brightness }));
        edit(SurfaceEdit.Bound({ slot: 'show', binding: { action: 'demo.lamp', input: {} } }));
        assert.deepStrictEqual(key(), {
          tap: toggle,
          label: 'Lamp',
          hold: brightness,
          show: { operation: 'demo.lamp', input: {} },
        });
        edit(SurfaceEdit.Label({ label: '' }));
        edit(SurfaceEdit.Bound({ slot: 'hold', binding: null }));
        edit(SurfaceEdit.Bound({ slot: 'show', binding: null }));
        assert.deepStrictEqual(key(), { tap: toggle });
        // The last gesture gone, the key is empty.
        edit(SurfaceEdit.Bound({ slot: 'tap', binding: null }));
        assert.isUndefined(key());
        s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Dial({ index: 1 }) }));
        edit(
          SurfaceEdit.Bound({
            slot: 'turn',
            binding: { action: 'deck.adjust-brightness', input: {} },
          }),
        );
        assert.deepStrictEqual(Ops.findPage(s.model.draft as Profile, 'home')?.dials['1']?.turn, {
          action: 'deck.adjust-brightness',
          input: {},
        });
        edit(SurfaceEdit.Cleared());
        assert.isUndefined(Ops.findPage(s.model.draft as Profile, 'home')?.dials['1']);
      }),
  );

  it.effect('a preset placed ready keeps its config; placed plain it starts from its form', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      const preset = findPreset(catalogue, 'demo.slot');
      if (preset === undefined) throw new Error('no demo.slot');
      s.send(
        DeckDraftMessage.PlacedPreset({
          preset,
          target: Selection.Dial({ index: 0 }),
          config: { slot: 3 },
        }),
      );
      assert.deepStrictEqual(Ops.findPage(s.model.draft as Profile, 'home')?.dials['0'], {
        preset: { id: 'demo.slot', config: { slot: 3 } },
      });
    }),
  );

  it.effect('a surface’s variables are added, renamed (never onto another) and removed', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      const key = () => Ops.findPage(s.model.draft as Profile, 'home')?.keys['3'];
      s.send(DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 3 }) }));
      const cpu = { operation: 'demo.lamp', input: {} };
      const edit = (change: SurfaceEdit) =>
        s.send(DeckDraftMessage.EditedSurface({ edit: change }));
      edit(SurfaceEdit.Variable({ name: 'cpu', show: cpu }));
      edit(SurfaceEdit.Variable({ name: 'ram', show: cpu }));
      edit(SurfaceEdit.RenamedVariable({ from: 'cpu', to: 'ram' }));
      assert.deepStrictEqual(Object.keys(key()?.vars ?? {}), ['cpu', 'ram']);
      edit(SurfaceEdit.RenamedVariable({ from: 'cpu', to: 'load' }));
      assert.deepStrictEqual(Object.keys(key()?.vars ?? {}), ['load', 'ram']);
      edit(SurfaceEdit.HeldFor({ ms: 900 }));
      edit(SurfaceEdit.Variable({ name: 'load', show: null }));
      edit(SurfaceEdit.Variable({ name: 'ram', show: null }));
      assert.deepStrictEqual(key(), { holdMs: 900 });
    }),
  );

  it.effect('a new key lands on the first empty key, or where dropped, and is selected', () =>
    Effect.gen(function* () {
      const s = yield* loaded;
      s.send(DeckDraftMessage.AddedBlank({ target: null, icon: 'zap' }));
      const at = s.model.selection;
      assert.strictEqual(at?._tag, 'Key');
      const home = () => Ops.findPage(s.model.draft as Profile, 'home');
      assert.deepStrictEqual(home()?.keys[String(at?.index)], { label: 'New', icon: 'zap' });
      s.send(DeckDraftMessage.AddedBlank({ target: Selection.Dial({ index: 3 }) }));
      assert.deepStrictEqual(home()?.dials['3'], { label: 'New' });
      assert.deepStrictEqual(s.model.selection, Selection.Dial({ index: 3 }));
    }),
  );
});
