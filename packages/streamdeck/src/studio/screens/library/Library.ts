import type { Operation, PresetInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
  findOperation,
  findPreset,
  hueOf,
  searchPlugins,
  type PluginMatch,
} from '../../editor/Catalogue.ts';
import { formFields, initial } from '../../editor/Forms.ts';
import { StudioCatalogue, StudioSnapshot } from '../../rpc/Queries.ts';
import { findPage } from '../../editor/ProfileOps.ts';
import { uses, type Slot } from '../../editor/Gestures.ts';
import { PresetSetup } from '../deck/PresetSetup.ts';
import { ItemEditor } from './ItemEditor.ts';
import {
  LibraryView,
  operationPreview,
  presetCell,
  ReadyTiles,
  startingConfig,
  thumb,
} from './TileGrid.ts';
import { SavePrefs, StudioPrefs } from '../components/Prefs.ts';
import { plusXl } from '../../../device/Device.ts';
import { Icon, IconButton } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage, SurfaceEdit } from '../deck/DeckDraft.ts';
import { ActionCard } from './ActionCard.ts';
import { SourceCard } from './SourceCard.ts';

/** The drag type of a library item: its operation id. */
export const operationDrag = 'application/x-deck-operation';
/** What a dropped or placed operation starts with: its form's defaults. */
export const startingInput = (operation: Operation) => initial(formFields(operation.input));

const pluginOf = (id: string) => id.split('.')[0] ?? id;

export const LibraryMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { text: Schema.String },
  ToggledPlugin: { id: Schema.String },
  ToggledOperation: { id: Schema.String },
  ClickedPlace: { id: Schema.String },
  ClickedPlacePreset: { id: Schema.String },
  ChangedPresetConfig: { config: Schema.Json },
  ChangedStripConfig: { config: Schema.Json },
  ClickedRemoveStrip: {},
  ChoseView: { view: LibraryView },
});

/**
 * Every plugin's tiles, actions and sources, as the official app's right
 * column: a search, plugins that fold open, and items to drag onto a key or a
 * dial (or place on the selection with +). With nothing selected an item opens
 * to run the action or watch the source. With a key or dial selected, the
 * plugins it uses come first and open, and the items it uses open on their
 * settings for it: where it is the selection's editor.
 */
export const LibraryNoDeps = Html.component({
  name: 'Library',
  model: Schema.Struct({
    text: Schema.String,
    open: Schema.Array(Schema.String),
    expanded: Schema.NullOr(Schema.String),
    /** The view chosen here, until then the saved one. */
    view: Schema.NullOr(LibraryView),
  }),
  message: LibraryMessage,
  reads: { draft: DeckDraft },
  queries: {
    catalogue: { query: StudioCatalogue, args: () => ({}) },
    snapshot: { query: StudioSnapshot, args: () => ({}) },
    prefs: { query: StudioPrefs, args: () => ({}) },
  },
}).make({
  init: () => ({ text: '', open: [], expanded: null, view: null }),
  update: {
    UpdatedSearch: ($, { text }) => $.evolve({ text }),
    ChoseView: ($, { view }) =>
      $.evolve({ view }).run(SavePrefs.make({ prefs: { libraryView: view } }).pipe(Command.asNoop)),
    ToggledPlugin: ($, { id }) =>
      $.evolve({
        open: (open) => (open.includes(id) ? open.filter((other) => other !== id) : [...open, id]),
      }),
    ToggledOperation: ($, { id }) =>
      $.evolve({ expanded: (expanded) => (expanded === id ? null : id) }),
    ChangedPresetConfig: ($, { config }) =>
      $.send(
        DeckDraft,
        DeckDraftMessage.EditedSurface({ edit: SurfaceEdit.PresetConfig({ config }) }),
      ),
    ChangedStripConfig: ($, { config }) => {
      const { draft, page } = $.reads.draft;
      const strip = draft === null ? undefined : findPage(draft, page)?.strip;
      return strip === undefined
        ? $.model
        : $.send(
            DeckDraft,
            DeckDraftMessage.ChangedStrip({ page, strip: { id: strip.id, config } }),
          );
    },
    ClickedRemoveStrip: ($) =>
      $.send(DeckDraft, DeckDraftMessage.ChangedStrip({ page: $.reads.draft.page, strip: null })),
    ClickedPlacePreset: ($, { id }) => {
      const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
      const preset = findPreset(catalogue, id);
      return preset === undefined
        ? $.model
        : $.send(DeckDraft, DeckDraftMessage.PlacedPreset({ preset, target: null }));
    },
    ClickedPlace: ($, { id }) => {
      const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
      const operation = findOperation(catalogue, id);
      return operation === undefined
        ? $.model
        : $.send(
            DeckDraft,
            DeckDraftMessage.Placed({ operation, input: startingInput(operation), target: null }),
          );
    },
  },
  view: (h, model) => {
    const searchId = h.id('search');
    const layout = Option.getOrUndefined(AsyncResult.value(h.queries.snapshot))?.layout ?? plusXl;
    const view =
      model.view ??
      Option.getOrUndefined(AsyncResult.value(h.queries.prefs))?.libraryView ??
      'tiles';
    const searching = model.text.trim() !== '';
    const { draft, page: pageId, selection } = h.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    const surface =
      page === undefined || selection === null
        ? undefined
        : selection._tag === 'Key'
          ? page.keys[String(selection.index)]
          : page.dials[String(selection.index)];
    // A dial with nothing of its own on a page with a strip app: the app's.
    const strip = selection?._tag === 'Dial' && surface === undefined ? page?.strip : undefined;
    const used =
      selection === null ? new Map<string, ReadonlyArray<Slot>>() : uses(surface, selection._tag);
    const usedPreset = surface?.preset?.id ?? strip?.id;
    const dials = Option.getOrUndefined(AsyncResult.value(h.queries.snapshot))?.layout.dials ?? 0;
    const choices = {
      page: (draft?.pages ?? []).map((each) => ({ value: each.id, label: each.name })),
    };
    const usedPlugins = new Set(
      [...used.keys(), ...(usedPreset === undefined ? [] : [usedPreset])].map(pluginOf),
    );
    const item = (operation: Operation) => {
      const slots = used.get(operation.id);
      const expanded = model.expanded === operation.id || slots !== undefined;
      const bodyId = h.id(`op-${operation.id}`);
      return h.li
        .key(operation.id)
        .class('library-item', expanded && 'is-open', slots !== undefined && 'is-used')
        .attrs({ 'data-operation': operation.id, title: operation.description })
        .draggable({ [operationDrag]: operation.id }, { effectAllowed: 'copy' })
        .children(
          h.div.class('library-row').children(
            // The whole row opens it; + beside it puts it on the deck.
            h.button
              .class('library-row-toggle')
              .attrs({
                type: 'button',
                'aria-expanded': `${expanded}`,
                'aria-controls': bodyId,
                'aria-label':
                  operation.kind === 'action'
                    ? `Try ${operation.title}`
                    : `Watch ${operation.title}`,
              })
              .on('click', LibraryMessage.ToggledOperation({ id: operation.id }))
              .children(
                thumb(h, operation.id, operationPreview(operation), layout, 'list'),
                h.span.class('library-item-title').children(operation.title),
                Icon(h, expanded ? 'chevron-up' : 'chevron-down', 14),
              ),
            IconButton(h, 'plus', `Put ${operation.title} on the deck`).on(
              'click',
              LibraryMessage.ClickedPlace({ id: operation.id }),
            ),
          ),
          expanded && h.div.class('library-item-body').attr('id', bodyId).children(body(operation)),
        );
    };
    /** What an opened action or source shows: its settings on the selection, else a try. */
    const body = (operation: Operation) =>
      selection !== null
        ? ItemEditor(h, {
            key: `${pageId}:${selection._tag}:${selection.index}:${operation.id}`,
            props: {
              operation,
              kind: selection._tag,
              ...(surface === undefined ? {} : { surface }),
              choices,
            },
          })
        : operation.kind === 'action'
          ? ActionCard(h, { key: operation.id, props: { operation } })
          : SourceCard(h, { key: operation.id, props: { operation } });
    /** In the grid: an action or source as a key; a click opens it under the grid. */
    const operationTile = (operation: Operation) => {
      const open = model.expanded === operation.id || used.has(operation.id);
      return h.li
        .key(operation.id)
        .class('library-tile', open && 'is-open', used.has(operation.id) && 'is-used')
        .attrs({
          'data-operation': operation.id,
          title: `${operation.title}: ${operation.description}`,
          role: 'button',
          tabindex: '0',
          'aria-expanded': `${open}`,
        })
        .draggable({ [operationDrag]: operation.id }, { effectAllowed: 'copy' })
        .on('click', LibraryMessage.ToggledOperation({ id: operation.id }))
        .on('keydown', ({ key }) =>
          key === 'Enter' || key === ' '
            ? LibraryMessage.ToggledOperation({ id: operation.id })
            : undefined,
        )
        .children(
          thumb(h, operation.id, operationPreview(operation), layout, 'tiles'),
          h.span.class('library-tile-title').children(operation.title),
        );
    };
    /** Under the grid, the actions and sources opened from it. */
    const panels = (operations: ReadonlyArray<Operation>) =>
      operations
        .filter((operation) => model.expanded === operation.id || used.has(operation.id))
        .map((operation) =>
          h.div
            .key(`${operation.id}:panel`)
            .class('library-panel')
            .children(
              h.div
                .class('library-panel-title')
                .children(
                  h.span.children(operation.title),
                  IconButton(h, 'plus', `Put ${operation.title} on the deck`).on(
                    'click',
                    LibraryMessage.ClickedPlace({ id: operation.id }),
                  ),
                  IconButton(h, 'x', 'Close').on(
                    'click',
                    LibraryMessage.ToggledOperation({ id: operation.id }),
                  ),
                ),
              body(operation),
            ),
        );
    const tile = (preset: PresetInfo) =>
      presetCell(h, {
        key: preset.id,
        preset,
        config: startingConfig(preset),
        title: preset.title,
        layout,
        view,
        ready: false,
        onClick: LibraryMessage.ClickedPlacePreset({ id: preset.id }),
      });
    /** The settings of the plugin's preset the selection uses. */
    const setup = (presets: ReadonlyArray<PresetInfo>) => {
      const mine = selection === null ? undefined : presets.find((each) => each.id === usedPreset);
      if (mine === undefined) return false;
      return h.div.class('library-setup').children(
        h.h4.class('library-group').children(mine.title),
        strip !== undefined
          ? [
              PresetSetup(h, {
                key: `${pageId}:strip`,
                props: { preset: strip, dials },
                onEmit: {
                  Changed: ({ config }) => LibraryMessage.ChangedStripConfig({ config }),
                },
              }),
              h.button
                .class('button', 'button-ghost', 'button-small')
                .attr('type', 'button')
                .on('click', LibraryMessage.ClickedRemoveStrip())
                .children(Icon(h, 'x', 14), 'Remove the strip app'),
            ]
          : surface?.preset !== undefined &&
              PresetSetup(h, {
                key: `${pageId}:${selection?._tag}:${selection?.index}:preset`,
                props: { preset: surface.preset },
                onEmit: {
                  Changed: ({ config }) => LibraryMessage.ChangedPresetConfig({ config }),
                },
              }),
      );
    };
    const plugin = ({ plugin: info, presets, actions, sources }: PluginMatch) => {
      const open = searching || model.open.includes(info.id) || usedPlugins.has(info.id);
      const bodyId = h.id(`plugin-${info.id}`);
      return h.section
        .key(info.id)
        .class('library-plugin', open && 'is-open')
        .attr('style', `--hue: ${hueOf(info.id)}`)
        .children(
          h.h3.class('library-plugin-heading').children(
            h.button
              .attrs({ type: 'button', 'aria-expanded': `${open}`, 'aria-controls': bodyId })
              .class('library-plugin-toggle')
              .on('click', LibraryMessage.ToggledPlugin({ id: info.id }))
              .children(
                Icon(h, open ? 'chevron-down' : 'chevron-right', 14),
                h.span.class('library-plugin-icon').children(Icon(h, info.icon ?? 'blocks', 14)),
                h.span.class('library-plugin-title').children(info.title),
              ),
          ),
          open &&
            h.div.attr('id', bodyId).children(
              setup(presets),
              presets
                .filter((preset) => preset.offers !== undefined)
                .map((preset) =>
                  ReadyTiles(h, { key: `${preset.id}:ready`, props: { preset, layout, view } }),
                ),
              view === 'tiles' && [
                h.ul
                  .class('library-tiles')
                  .children(presets.map(tile), [...actions, ...sources].map(operationTile)),
                ...panels([...actions, ...sources]),
              ],
              view === 'list' &&
                h.ul
                  .class('library-items')
                  .children(presets.map(tile), [...actions, ...sources].map(item)),
            ),
        );
    };
    return h.section
      .class('pane-body', 'library')
      .attr('aria-label', 'Library')
      .children(
        h.div.class('library-toolbar').children(
          h.div.class('search', 'library-search').children(
            h.label.class('sr-only').attr('for', searchId).children('Search actions and sources'),
            Icon(h, 'search', 16),
            h.input
              .class('input')
              .attrs({ id: searchId, type: 'search', placeholder: 'Search' })
              .value(model.text)
              .on('input', ({ value }) => LibraryMessage.UpdatedSearch({ text: value })),
          ),
          h.div
            .class('view-toggle')
            .attrs({ role: 'group', 'aria-label': 'Show as' })
            .children(
              IconButton(h, 'layout-grid', 'Tiles')
                .attr('aria-pressed', `${view === 'tiles'}`)
                .on('click', LibraryMessage.ChoseView({ view: 'tiles' })),
              IconButton(h, 'list', 'List')
                .attr('aria-pressed', `${view === 'list'}`)
                .on('click', LibraryMessage.ChoseView({ view: 'list' })),
            ),
        ),
        AsyncResult.match(h.queries.catalogue, {
          // The deck's logo says when the engine isn't there.
          onInitial: () => h.div.children(),
          onFailure: () => h.div.children(),
          onSuccess: ({ value }) => {
            // The plugins the selection uses first, in catalogue order otherwise.
            const found = searchPlugins(value, model.text).toSorted(
              (a, b) => Number(usedPlugins.has(b.plugin.id)) - Number(usedPlugins.has(a.plugin.id)),
            );
            return found.length === 0
              ? h.p.class('muted', 'library-empty').children('Nothing matches.')
              : h.div.class('library-plugins').children(found.map(plugin));
          },
        }),
      );
  },
});

export const Library = LibraryNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(StudioCatalogue.layer, StudioSnapshot.layer, StudioPrefs.layer, SavePrefs.layer),
  ),
);
