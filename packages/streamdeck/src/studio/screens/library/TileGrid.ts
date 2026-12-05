import { Offers } from '@systemcontrol/core/contract/Preset.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { PresetInfo, type Operation } from '@systemcontrol/core/registry/Registry.ts';
import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import { formFields, initial, problems } from '../../editor/Forms.ts';
import { Icon, operationIcon } from '../components/ui.ts';
import type { Dial, PresetRef, Tile } from '../../../profile/Profile.ts';
import { SourceValue } from '../../rpc/Queries.ts';
import { DeckDraft, DeckDraftMessage } from '../deck/DeckDraft.ts';
import { SurfacePreview } from '../deck/SurfacePreview.ts';

/** The drag type of a plugin's preset tile: its preset id. */
export const presetDrag = 'application/x-deck-preset';
/** Beside it for a ready tile: its config, as JSON. */
export const presetConfigDrag = 'application/x-deck-preset-config';

const decodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
/** A ready tile's config from its drag data; a broken one places the tile unconfigured. */
export const readyConfig = (text: string | undefined): { readonly config?: Schema.Json } => {
  const config = text === undefined ? Option.none() : decodeConfig(text);
  return Option.isSome(config) ? { config: config.value } : {};
};

/** How the library shows its items: rows with a small key, or a grid of keys. */
export const LibraryView = Schema.Literals(['list', 'tiles']);
export type LibraryView = typeof LibraryView.Type;

/** How wide a key is drawn in the library, in CSS pixels, per view. */
const keyWidth = { tiles: 56, list: 28 } as const;

/** What a library item draws as its key: a key or dial surface, or a strip app's first dial. */
export type Preview =
  | { readonly kind: 'key' | 'dial'; readonly surface: Tile | Dial }
  | { readonly kind: 'strip'; readonly preset: PresetRef };

/** A preset's surface, as its tile shows it. */
export const presetPreview = (preset: PresetInfo, config: Schema.Json): Preview =>
  preset.surface === 'strip'
    ? { kind: 'strip', preset: { id: preset.id, config } }
    : { kind: preset.surface, surface: { preset: { id: preset.id, config } } };

/**
 * An action or source as a key: an action's tap, a source shown live. One
 * that needs settings first shows its icon and name, as a key would until set up.
 */
export const operationPreview = (operation: Operation): Preview => {
  const input = initial(formFields(operation.input));
  const ready = problems(formFields(operation.input), input).length === 0;
  const plain = { icon: operation.icon ?? operationIcon(operation), label: operation.title };
  return {
    kind: 'key',
    surface: !ready
      ? plain
      : operation.kind === 'action'
        ? { tap: { action: operation.id, input } }
        : { show: { operation: operation.id, input } },
  };
};

/** An item's key, drawn live like the deck draws it, at the view's size. */
export const thumb = <M>(
  h: Html.H<M>,
  key: string,
  preview: Preview,
  layout: Layout,
  view: LibraryView,
) => {
  const segment = {
    width:
      layout.lcd === null
        ? layout.key.width
        : Math.floor(layout.lcd.width / Math.max(1, layout.dials)),
    height: layout.lcd?.height ?? layout.key.height,
  };
  return (
    h.div
      .class('library-thumb', preview.kind !== 'key' && 'is-dial')
      // A surface like the deck's own: its palette and rules (key colour, radius, text) apply.
      .attrs({
        'data-surface': preview.kind === 'key' ? 'key:0' : 'dial:0',
        style: `zoom:${keyWidth[view] / layout.key.width}`,
      })
      .children(
        SurfacePreview(h, {
          key: `${key}:face`,
          props:
            preview.kind === 'key'
              ? { kind: 'key', surface: preview.surface, ...layout.key }
              : preview.kind === 'strip'
                ? {
                    kind: 'dial',
                    strip: { preset: preview.preset, index: 0, dials: layout.dials },
                    ...segment,
                  }
                : { kind: 'dial', surface: preview.surface, ...segment },
        }),
      )
  );
};

/**
 * One library item that goes on the deck as it is: a key in the grid, or a
 * row with its small key in the list. Drag it onto the deck, or click to put
 * it on the selection or the first free place.
 */
export const entryCell = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly title: string;
    readonly description: string;
    readonly preview: Preview;
    readonly drag: Readonly<Record<string, string>>;
    readonly layout: Layout;
    readonly view: LibraryView;
    readonly onClick: M;
  },
) => {
  const { title, view } = options;
  const face = thumb(h, options.key, options.preview, options.layout, view);
  return h.li
    .key(options.key)
    .class(
      view === 'tiles' ? 'library-tile' : 'library-item',
      view === 'tiles' && options.preview.kind !== 'key' && 'is-dial',
    )
    .attrs({
      title: `${title}: ${options.description}`,
      role: 'button',
      tabindex: '0',
      'aria-label': `Put ${title} on the deck`,
    })
    .draggable(options.drag, { effectAllowed: 'copy' })
    .on('click', options.onClick)
    .on('keydown', ({ key }) => (key === 'Enter' || key === ' ' ? options.onClick : undefined))
    .children(
      view === 'tiles'
        ? [face, h.span.class('library-tile-title').children(title)]
        : h.div
            .class('library-row')
            .children(
              face,
              h.span.class('library-item-title').children(title),
              Icon(h, 'plus', 14),
            ),
    );
};

/** A preset as a library item: its drag data carries its config when it comes ready. */
export const presetCell = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly preset: PresetInfo;
    readonly config: Schema.Json;
    readonly title: string;
    readonly layout: Layout;
    readonly view: LibraryView;
    readonly ready: boolean;
    readonly onClick: M;
  },
) =>
  entryCell(h, {
    key: options.key,
    title: options.title,
    description: options.preset.description,
    preview: presetPreview(options.preset, options.config),
    drag: {
      [presetDrag]: options.preset.id,
      ...(options.ready ? { [presetConfigDrag]: Json.stringify(options.config) } : {}),
    },
    layout: options.layout,
    view: options.view,
    onClick: options.onClick,
  });

export const ReadyTilesMessage = UiSchema.TaggedEnum({
  ClickedTile: { config: Schema.Json },
});

/**
 * The tiles of a preset a plugin offers ready from what it sees now, such as
 * a switch per running service: dropped, they work without setting up.
 */
export const ReadyTilesNoDeps = Html.component({
  name: 'ReadyTiles',
  props: Schema.Struct({
    preset: PresetInfo,
    layout: Layout,
    view: LibraryView,
  }),
  model: Schema.Null,
  message: ReadyTilesMessage,
  queries: {
    offers: {
      query: SourceValue,
      args: ({ props }) =>
        props.preset.offers === undefined ? undefined : { id: props.preset.offers, input: {} },
    },
  },
}).make({
  init: () => null,
  update: {
    ClickedTile: ($, { config }) =>
      $.send(
        DeckDraft,
        DeckDraftMessage.PlacedPreset({ preset: $.props.preset, target: null, config }),
      ),
  },
  view: (h) => {
    const { preset, layout, view } = h.props;
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.offers));
    const offers =
      live?._tag === 'Ready'
        ? Option.getOrElse(Schema.decodeUnknownOption(Offers)(live.value), () => [])
        : [];
    if (offers.length === 0) return h.div.children();
    return h.div.children(
      h.h4.class('library-group').children('Ready for you'),
      h.ul.class(view === 'tiles' ? 'library-tiles' : 'library-items').children(
        offers.map((offer) =>
          presetCell(h, {
            key: `${preset.id}:${Json.stringify(offer.config)}`,
            preset,
            config: offer.config,
            title: offer.title,
            layout,
            view,
            ready: true,
            onClick: ReadyTilesMessage.ClickedTile({ config: offer.config }),
          }),
        ),
      ),
    );
  },
});

export const ReadyTiles = ReadyTilesNoDeps.pipe(Component.provide(SourceValue.layer));

/** What a preset starts with when placed unconfigured: its form's defaults. */
export const startingConfig = (preset: PresetInfo) => initial(formFields(preset.config));
