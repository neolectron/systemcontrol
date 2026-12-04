import { DateTime, Effect, Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Router, UiSchema } from 'effect/ui';
import { Html, HtmlFiles } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { ProfileFile, review } from '../../../profile/ProfileFile.ts';
import { StudioCatalogue, StudioSnapshot } from '../../rpc/Queries.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { toast } from '../components/Toasts.ts';
import { Icon } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage } from '../deck/DeckDraft.ts';
import { StudioRoute } from '../routes.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

export const ProfileStorageMessage = UiSchema.TaggedEnum({
  ClickedExport: {},
  Exported: {},
  FailedExport: { reason: Schema.String },
  ChoseFile: { file: Schema.instanceOf(File) },
  ReadFile: { file: ProfileFile, name: Schema.String },
  FailedRead: { reason: Schema.String },
});

/** Downloads the saved profile, as the deck plugin exports it. */
export class ExportProfile extends Command.Service<ExportProfile>()('studio/ExportProfile', {
  success: ProfileStorageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () =>
        Effect.gen(function* () {
          const file = yield* client.Invoke({ action: 'deck.export-profile', input: {} });
          const day = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
          yield* HtmlFiles.download(
            new File([Json.pretty(file)], `systemcontrol-profile-${day}.json`, {
              type: 'application/json',
            }),
          );
          return ProfileStorageMessage.Exported();
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed(ProfileStorageMessage.FailedExport({ reason: error.message })),
          ),
        );
    }),
  );
}

/** Reads a chosen file as a profile, refusing anything that isn't one. */
export class ReadProfile extends Command.Service<ReadProfile>()('studio/ReadProfile', {
  args: { file: Schema.instanceOf(File) },
  success: ProfileStorageMessage,
  mode: 'switch',
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ file }) =>
      HtmlFiles.readAsText(file).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(ProfileFile))),
        Effect.match({
          onSuccess: (profile) =>
            ProfileStorageMessage.ReadFile({ file: profile, name: file.name }),
          onFailure: () =>
            ProfileStorageMessage.FailedRead({
              reason: `${file.name} isn’t a systemcontrol profile.`,
            }),
        }),
      ),
    ),
  );
}

/**
 * Settings → Storage: the profile as a file. Export downloads the saved one;
 * Import loads a file into the draft and opens Edit, so nothing changes on
 * the deck until ✓; what won't work here is listed below.
 */
export const ProfileStorageNoDeps = Html.component({
  name: 'ProfileStorage',
  props: Schema.Struct({ route: DeckRoute }),
  model: Schema.Struct({
    /** The last import: its file name and what won't work here. */
    imported: Schema.NullOr(
      Schema.Struct({ name: Schema.String, warnings: Schema.Array(Schema.String) }),
    ),
  }),
  message: ProfileStorageMessage,
  queries: {
    snapshot: { query: StudioSnapshot, args: () => ({}) },
    catalogue: { query: StudioCatalogue, args: () => ({}) },
  },
}).make({
  init: () => ({ imported: null }),
  update: {
    ClickedExport: ($) => $.run(ExportProfile.make()),
    Exported: ($) => $.model,
    FailedExport: ($, { reason }) =>
      $.send(ToastProvider, toast('profile', 'Couldn’t export', 'error', reason)),
    ChoseFile: ($, { file }) => $.run(ReadProfile.make({ file })),
    FailedRead: ($, { reason }) =>
      $.evolve({ imported: null }).send(
        ToastProvider,
        toast('profile', 'Couldn’t import', 'error', reason),
      ),
    ReadFile: ($, { file, name }) => {
      const layout = Option.getOrUndefined(AsyncResult.value($.queries.snapshot))?.layout;
      const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
      const warnings = layout === undefined ? [] : review(file, { catalogue, layout });
      return $.evolve({ imported: { name, warnings } })
        .send(DeckDraft, DeckDraftMessage.ImportedProfile({ profile: file.profile }))
        .send(
          ToastProvider,
          toast(
            'profile',
            `Imported ${name}`,
            'success',
            'Check it on the deck, then ✓ to apply or ✕ to drop it.',
          ),
        )
        .run(Router.patchSearch(StudioRoute, $.props.route, { mode: 'edit' }).pipe(Command.asNoop));
    },
  },
  view: (h, model) => {
    const fileId = h.id('file');
    return h.div.class('profile-storage').children(
      h.div.class('button-row').children(
        h.button
          .class('button', 'button-secondary')
          .attr('type', 'button')
          .disabled(h.isRunning(ExportProfile))
          .on('click', ProfileStorageMessage.ClickedExport())
          .children(Icon(h, 'download', 14), 'Export profile'),
        h.label
          .class('button', 'button-secondary')
          .attr('for', fileId)
          .children(Icon(h, 'upload', 14), 'Import profile…'),
        h.input
          .class('sr-only')
          .attrs({ id: fileId, type: 'file', accept: 'application/json,.json' })
          .on('change', ({ files }) =>
            files[0] === undefined
              ? undefined
              : ProfileStorageMessage.ChoseFile({ file: files[0] }),
          ),
      ),
      model.imported !== null &&
        h.div
          .class('import-result')
          .attr('role', 'status')
          .children(
            model.imported.warnings.length === 0
              ? h.p.children(Icon(h, 'check', 14), `${model.imported.name} fits this deck.`)
              : [
                  h.p.children(
                    Icon(h, 'triangle-alert', 14),
                    `${model.imported.name}: what won’t work here`,
                  ),
                  h.ul.children(
                    model.imported.warnings.map((warning) => h.li.key(warning).children(warning)),
                  ),
                ],
          ),
    );
  },
});

export const ProfileStorage = ProfileStorageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ExportProfile.layer,
      ReadProfile.layer,
      StudioSnapshot.layer,
      StudioCatalogue.layer,
      Router.PatchSearch.layer,
    ),
  ),
);
