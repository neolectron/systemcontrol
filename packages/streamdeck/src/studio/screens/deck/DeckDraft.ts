import { Effect, Layer, Option, Schema } from 'effect';
import { folderPreset } from '../../../engine/OrganizationPlugin.ts';
import { AsyncResult } from 'effect/reactivity';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import type { Snapshot } from '../../../surfaces/DeckBackend.ts';
import { Operation, PresetInfo } from '@systemcontrol/core/registry/Registry.ts';
import { formFields, initial } from '../../editor/Forms.ts';
import { Binding, Dial, PresetRef, Profile, Show, Tile } from '../../../profile/Profile.ts';
import { Slot } from '../../editor/Gestures.ts';
import { StudioSnapshot } from '../../rpc/Queries.ts';
import { keyCount } from '../../../device/Device.ts';
import { Selection } from '../../editor/Grid.ts';
import * as Ops from '../../editor/ProfileOps.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { toast } from '../components/Toasts.ts';

/** A change to the selected key or dial. */
export const SurfaceEdit = UiSchema.TaggedEnum({
  Label: { label: Schema.String },
  Icon: { icon: Schema.NullOr(Schema.String) },
  /** What sits in a gesture (or what it shows); `null` empties it. */
  Bound: { slot: Slot, binding: Schema.NullOr(Binding) },
  PresetConfig: { config: Schema.Json },
  /** The value text or a colour; `null` goes back to the face's own. */
  Styled: {
    field: Schema.Literals(['value', 'color', 'background']),
    value: Schema.NullOr(Schema.String),
  },
  /** How long a press lasts before it is a hold; `null` is the default. */
  HeldFor: { ms: Schema.NullOr(Schema.Int) },
  /** A named source its texts can use; `null` removes it. */
  Variable: { name: Schema.String, show: Schema.NullOr(Show) },
  RenamedVariable: { from: Schema.String, to: Schema.String },
  Cleared: {},
});
export type SurfaceEdit = typeof SurfaceEdit.Type;

export const DeckDraftMessage = UiSchema.TaggedEnum({
  ChangedSavedProfile: { profile: Profile },
  OpenedPage: { page: Schema.String },
  SelectedSurface: { selection: Schema.NullOr(Selection) },
  ReplacedKey: { page: Schema.String, index: Schema.Int, tile: Schema.NullOr(Tile) },
  ReplacedDial: { page: Schema.String, index: Schema.Int, dial: Schema.NullOr(Dial) },
  SwappedKeys: { page: Schema.String, from: Schema.Int, to: Schema.Int },
  AddedPage: { name: Schema.String },
  RenamedPage: { page: Schema.String, name: Schema.String },
  RemovedPage: { page: Schema.String },
  /** An operation put on a surface: `target`, else the selected key, else the first empty one. */
  Placed: { operation: Operation, input: Schema.Json, target: Schema.NullOr(Selection) },
  /**
   * A plugin's preset put on a surface of its kind: `target`, else the
   * selection, else the first empty one. It starts from its config's defaults
   * and may still need setting up.
   */
  /** A preset tile placed, with its config when it comes ready (a plugin's offer). */
  PlacedPreset: {
    preset: PresetInfo,
    target: Schema.NullOr(Selection),
    config: Schema.optional(Schema.Json),
  },
  /** The page's strip app set (or removed, with null). */
  ChangedStrip: { page: Schema.String, strip: Schema.NullOr(PresetRef) },
  /** A new key of one's own (or dial): on `target`, else the first empty key, selected to set up. */
  AddedBlank: { target: Schema.NullOr(Selection), icon: Schema.optional(Schema.String) },
  /** A profile read from a file: the draft becomes it, to check before ✓. */
  ImportedProfile: { profile: Profile },
  EditedSurface: { edit: SurfaceEdit },
  RequestedSave: {},
  RequestedDiscard: {},
  RequestedReload: {},
  KeptDraft: {},
  SucceededSaveProfile: { profile: Profile },
  FailedSaveProfile: { reason: Schema.String },
});
export type DeckDraftMessage = typeof DeckDraftMessage.Type;

export class SaveProfile extends Command.Service<SaveProfile>()('studio/SaveProfile', {
  args: { profile: Profile },
  success: DeckDraftMessage,
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ profile }) =>
        client.SaveProfile({ profile }).pipe(
          Effect.match({
            onSuccess: () => DeckDraftMessage.SucceededSaveProfile({ profile }),
            onFailure: (error) => DeckDraftMessage.FailedSaveProfile({ reason: error.message }),
          }),
        );
    }),
  );
}

export const DeckDraftModel = Schema.Struct({
  /** The saved profile the draft started from; `null` until the engine answers. */
  base: Schema.NullOr(Profile),
  draft: Schema.NullOr(Profile),
  /** The page being edited, which need not be the page the deck shows. */
  page: Schema.String,
  selection: Schema.NullOr(Selection),
  /** The saved profile changed elsewhere while the draft had changes. */
  conflict: Schema.Boolean,
  saving: Schema.Boolean,
});
export type DeckDraftModel = typeof DeckDraftModel.Type;

export const DeckDraftShare = Schema.Struct({
  draft: Schema.NullOr(Profile),
  page: Schema.String,
  selection: Schema.NullOr(Selection),
  dirty: Schema.Boolean,
  conflict: Schema.Boolean,
  saving: Schema.Boolean,
});
export type DeckDraftShare = typeof DeckDraftShare.Type;

export const dirty = (model: Pick<DeckDraftModel, 'base' | 'draft'>) =>
  model.base !== null && model.draft !== null && !Ops.same(model.base, model.draft);

/** Keeps the edited page valid after the profile changed under it. */
const settle = (model: DeckDraftModel, draft: Profile): DeckDraftModel => {
  const kept = Ops.findPage(draft, model.page) !== undefined;
  return {
    ...model,
    draft,
    page: kept ? model.page : draft.home,
    selection: kept ? model.selection : null,
  };
};

/** Applies an edit to the draft, if there is one. */
const edit = (model: DeckDraftModel, f: (draft: Profile) => Profile): DeckDraftModel =>
  model.draft === null ? model : settle(model, f(model.draft));

const DeckDraftDef = Html.component({
  name: 'DeckDraft',
  model: DeckDraftModel,
  message: DeckDraftMessage,
  queries: {
    snapshot: {
      query: StudioSnapshot,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: ({ profile }) => DeckDraftMessage.ChangedSavedProfile({ profile }),
        }),
    },
  },
  shares: {
    value: ({ model }): DeckDraftShare => ({
      draft: model.draft,
      page: model.page,
      selection: model.selection,
      dirty: dirty(model),
      conflict: model.conflict,
      saving: model.saving,
    }),
    schema: DeckDraftShare,
    receives: [
      'OpenedPage',
      'SelectedSurface',
      'ReplacedKey',
      'ReplacedDial',
      'SwappedKeys',
      'AddedPage',
      'RenamedPage',
      'RemovedPage',
      'Placed',
      'PlacedPreset',
      'ChangedStrip',
      'AddedBlank',
      'ImportedProfile',
      'EditedSurface',
      'RequestedSave',
      'RequestedDiscard',
      'RequestedReload',
      'KeptDraft',
    ],
  },
});

const savedProfile = DeckDraftDef.update('ChangedSavedProfile', ($, { profile }) => {
  const { base, draft } = $.model;
  if (base === null || draft === null)
    return $.set({
      ...$.model,
      base: profile,
      draft: profile,
      page: profile.home,
      selection: null,
    });
  if (Ops.same(profile, base)) return $.model;
  // Saved here, or the same change made elsewhere: nothing to reconcile.
  if (Ops.same(profile, draft)) return $.evolve({ base: profile, conflict: false });
  // A clean draft follows the saved profile; a dirty one asks first.
  return dirty($.model)
    ? $.evolve({ conflict: true })
    : $.set({ ...settle($.model, profile), base: profile });
});

/** How many keys the deck has, from its layout; none until the engine answers. */
const keyTotal = ($: {
  readonly queries: { readonly snapshot: AsyncResult.AsyncResult<Snapshot, unknown> };
}) =>
  Option.match(AsyncResult.value($.queries.snapshot), {
    onNone: () => 0,
    onSome: ({ layout }) => keyCount(layout),
  });

/** How many dials the deck has; none until the engine answers. */
const dialTotal = ($: {
  readonly queries: { readonly snapshot: AsyncResult.AsyncResult<Snapshot, unknown> };
}) =>
  Option.match(AsyncResult.value($.queries.snapshot), {
    onNone: () => 0,
    onSome: ({ layout }) => layout.dials,
  });

export const DeckDraft = DeckDraftDef.make({
  init: () => ({
    base: null,
    draft: null,
    page: '',
    selection: null,
    conflict: false,
    saving: false,
  }),
  update: {
    ChangedSavedProfile: savedProfile,
    OpenedPage: ($, { page }) =>
      $.model.draft !== null && Ops.findPage($.model.draft, page) !== undefined
        ? $.evolve({ page, selection: page === $.model.page ? $.model.selection : null })
        : $.model,
    SelectedSurface: ($, { selection }) => $.evolve({ selection }),
    ReplacedKey: ($, { page, index, tile }) =>
      $.set(edit($.model, (draft) => Ops.setKey(draft, page, index, tile ?? undefined))),
    ReplacedDial: ($, { page, index, dial }) =>
      $.set(edit($.model, (draft) => Ops.setDial(draft, page, index, dial ?? undefined))),
    SwappedKeys: ($, { page, from, to }) =>
      $.set({
        ...edit($.model, (draft) => Ops.swapKeys(draft, page, from, to)),
        selection: Selection.Key({ index: to }),
      }),
    AddedPage: ($, { name }) => {
      if ($.model.draft === null) return $.model;
      const added = Ops.addPage($.model.draft, name);
      return $.set({ ...settle($.model, added.profile), page: added.id, selection: null });
    },
    RenamedPage: ($, { page, name }) =>
      name.trim() === ''
        ? $.model
        : $.set(edit($.model, (draft) => Ops.renamePage(draft, page, name.trim()))),
    RemovedPage: ($, { page }) => $.set(edit($.model, (draft) => Ops.removePage(draft, page))),
    Placed: ($, { operation, input, target }) => {
      const { draft, page, selection } = $.model;
      const current = draft === null ? undefined : Ops.findPage(draft, page);
      if (draft === null || current === undefined) return $.model;
      const empty = Ops.firstEmptyKey(current, keyTotal($));
      const at =
        target ?? selection ?? (empty === undefined ? undefined : Selection.Key({ index: empty }));
      if (at === undefined)
        return $.send(
          ToastProvider,
          toast(
            'place',
            'This page is full',
            'error',
            'Select a key to replace, or open another page.',
          ),
        );
      const key = String(at.index);
      const next =
        at._tag === 'Key'
          ? Ops.setKey(draft, page, at.index, Ops.place(current.keys[key], operation, input, 'Key'))
          : Ops.setDial(
              draft,
              page,
              at.index,
              Ops.place(current.dials[key], operation, input, 'Dial'),
            );
      return $.set({ ...settle($.model, next), selection: at });
    },
    AddedBlank: ($, { target, icon }) => {
      const { draft, page } = $.model;
      const current = draft === null ? undefined : Ops.findPage(draft, page);
      if (draft === null || current === undefined) return $.model;
      const empty = Ops.firstEmptyKey(current, keyTotal($));
      const at = target ?? (empty === undefined ? undefined : Selection.Key({ index: empty }));
      if (at === undefined)
        return $.send(
          ToastProvider,
          toast('place', 'This page is full', 'error', 'Clear a key, or drop it on one.'),
        );
      const blank = { label: 'New', ...(icon === undefined ? {} : { icon }) };
      const next =
        at._tag === 'Key'
          ? Ops.setKey(draft, page, at.index, blank)
          : Ops.setDial(draft, page, at.index, blank);
      return $.set({ ...settle($.model, next), selection: at });
    },
    ChangedStrip: ($, { page, strip }) =>
      $.set(edit($.model, (draft) => Ops.setStrip(draft, page, strip ?? undefined))),
    PlacedPreset: ($, { preset, target, config: ready }) => {
      const config = ready ?? initial(formFields(preset.config));
      const { draft, page, selection } = $.model;
      const current = draft === null ? undefined : Ops.findPage(draft, page);
      if (draft === null || current === undefined) return $.model;
      // A strip preset takes over the page's whole strip, wherever it was dropped.
      if (preset.surface === 'strip')
        return $.set({
          ...settle($.model, Ops.setStrip(draft, page, { id: preset.id, config })),
          selection: Selection.Dial({ index: 0 }),
        });
      const kind = preset.surface === 'key' ? 'Key' : 'Dial';
      const where = preset.surface === 'key' ? 'key' : 'dial';
      if (target !== null && target._tag !== kind)
        return $.send(
          ToastProvider,
          toast('place', `${preset.title} goes on a ${where}`, 'error', `Drop it on a ${where}.`),
        );
      const empty =
        kind === 'Key'
          ? Ops.firstEmptyKey(current, keyTotal($))
          : Ops.firstEmptyDial(current, dialTotal($));
      const index =
        target?.index ?? (selection?._tag === kind ? selection.index : undefined) ?? empty;
      if (index === undefined)
        return $.send(
          ToastProvider,
          toast('place', `No free ${where} on this page`, 'error', `Select a ${where} to replace.`),
        );
      const ref = { preset: { id: preset.id, config } };
      // A folder tile makes its folder: a new page, and here a key that opens it.
      const next =
        preset.id === folderPreset && ready === undefined && kind === 'Key'
          ? Ops.addFolder(draft, page, index, `Folder ${draft.pages.length}`).profile
          : kind === 'Key'
            ? Ops.setKey(draft, page, index, ref)
            : Ops.setDial(draft, page, index, ref);
      return $.set({
        ...settle($.model, next),
        selection: kind === 'Key' ? Selection.Key({ index }) : Selection.Dial({ index }),
      });
    },
    RequestedSave: ($) =>
      $.model.draft === null || !dirty($.model)
        ? $.model
        : $.evolve({ saving: true }).run(SaveProfile.make({ profile: $.model.draft })),
    RequestedDiscard: ($) =>
      $.model.base === null
        ? $.model
        : $.set({ ...settle($.model, $.model.base), conflict: false }),
    RequestedReload: ($) => {
      const saved =
        Option.getOrUndefined(AsyncResult.value($.queries.snapshot))?.profile ?? $.model.base;
      return saved === null
        ? $.model
        : $.set({ ...settle($.model, saved), base: saved, conflict: false });
    },
    ImportedProfile: ($, { profile }) =>
      $.set({ ...$.model, draft: profile, page: profile.home, selection: null }),
    EditedSurface: ($, { edit: change }) => {
      const { draft, page, selection } = $.model;
      const current = draft === null ? undefined : Ops.findPage(draft, page);
      if (draft === null || current === undefined || selection === null) return $.model;
      const key = String(selection.index);
      const surface: (Tile & Dial) | undefined =
        selection._tag === 'Key' ? current.keys[key] : current.dials[key];
      const next = Ops.meaningful(
        SurfaceEdit.match(change, {
          Label: ({ label }) => Ops.assign(surface, 'label', label),
          Icon: ({ icon }) => Ops.assign(surface, 'icon', icon ?? undefined),
          Styled: ({ field, value }) => Ops.assign(surface, field, value ?? undefined),
          HeldFor: ({ ms }) => Ops.assign(surface, 'holdMs', ms ?? undefined),
          Variable: ({ name, show }) => {
            const { [name]: _, ...others } = surface?.vars ?? {};
            const vars = show === null ? others : { ...surface?.vars, [name]: show };
            return Ops.assign(surface, 'vars', Object.keys(vars).length === 0 ? undefined : vars);
          },
          RenamedVariable: ({ from, to }) => {
            const vars = surface?.vars ?? {};
            const name = to.trim();
            if (
              name === '' ||
              name === from ||
              vars[from] === undefined ||
              vars[name] !== undefined
            )
              return surface;
            return Ops.assign(
              surface,
              'vars',
              Object.fromEntries(
                Object.entries(vars).map(([each, show]) => [each === from ? name : each, show]),
              ),
            );
          },
          Cleared: () => undefined,
          PresetConfig: ({ config }) =>
            surface?.preset === undefined
              ? surface
              : Ops.assign(surface, 'preset', { id: surface.preset.id, config }),
          Bound: ({ slot, binding }) =>
            slot === 'show'
              ? Ops.assign(
                  surface,
                  'show',
                  binding === null
                    ? undefined
                    : { operation: binding.action, input: binding.input },
                )
              : Ops.assign(surface, slot, binding ?? undefined),
        }),
      );
      return $.set(
        settle(
          $.model,
          selection._tag === 'Key'
            ? Ops.setKey(draft, page, selection.index, next)
            : Ops.setDial(draft, page, selection.index, next),
        ),
      );
    },
    KeptDraft: ($) => {
      const saved =
        Option.getOrUndefined(AsyncResult.value($.queries.snapshot))?.profile ?? $.model.base;
      return $.evolve({ base: saved, conflict: false });
    },
    SucceededSaveProfile: ($, { profile }) =>
      $.evolve({ base: profile, saving: false, conflict: false }).send(
        ToastProvider,
        toast('save', 'Saved', 'success'),
      ),
    FailedSaveProfile: ($, { reason }) =>
      $.evolve({ saving: false }).send(
        ToastProvider,
        toast('save', 'Couldn’t save', 'error', reason),
      ),
  },
});

/**
 * What the draft runs on. An owner is headless and cannot provide Layers
 * itself, so the component that places it provides these.
 */
export const DeckDraftLayer = Layer.mergeAll(SaveProfile.layer, StudioSnapshot.layer);
