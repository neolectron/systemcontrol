import { Offers } from '@systemcontrol/core/contract/Preset.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { PresetInfo, type Operation } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, Mount, UiSchema } from 'effect/ui';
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
/** The drag type of the New tile: a key of one's own, its value the icon it starts with. */
export const newDrag = 'application/x-deck-new';
/** Beside it for a ready tile: its config, as JSON. */
export const presetConfigDrag = 'application/x-deck-preset-config';

const decodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
/** A ready tile's config from its drag data; a broken one places the tile unconfigured. */
export const readyConfig = (text: string | undefined): { readonly config?: Schema.Json } => {
  const config = text === undefined ? Option.none() : decodeConfig(text);
  return Option.isSome(config) ? { config: config.value } : {};
};

/**
 * Brings an element into view when it mounts, and again whenever `at`
 * changes: the library's item the selected key is made from.
 */
export const Reveal = Mount.makeStream(
  'studio/Reveal',
  { args: { at: Schema.String } },
  (node: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.mapEffect(() =>
        Effect.sync(() => node.scrollIntoView({ block: 'center', behavior: 'smooth' })),
      ),
      Stream.drain,
    ),
);

/** `element`, revealed when the selection uses it. */
export const revealed = <E extends { readonly onMount: (mount: never) => E }>(
  element: E,
  used: boolean,
  at: string,
): E => (used ? element.onMount(Reveal({ at }) as never) : element);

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
        'data-surface': preview.kind === 'key' ? 'key:0' : 'screen:0:1',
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
    /** Whether the selected key is made of it: lit, and brought into view. */
    readonly used?: boolean | undefined;
    readonly reveal?: string | undefined;
  },
) => {
  const { title, view } = options;
  const face = thumb(h, options.key, options.preview, options.layout, view);
  return revealed(h.li, options.used === true, `${options.reveal ?? ''}:${options.key}`)
    .key(options.key)
    .class(
      view === 'tiles' ? 'library-tile' : 'library-item',
      view === 'tiles' && options.preview.kind !== 'key' && 'is-dial',
      options.used === true && 'is-used',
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

/**
 * The last item of a plugin: a dotted key with + that makes a key of one's
 * own, opened in the editor to choose its look and what each press does.
 */
export const newCell = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly icon: string | undefined;
    readonly layout: Layout;
    readonly view: LibraryView;
    readonly onClick: M;
  },
) => {
  const { view, layout } = options;
  const size = { tiles: 56, list: 28 }[view];
  const face = h.div
    .class('library-new-face')
    .attr(
      'style',
      `width:${size}px;height:${Math.round((size * layout.key.height) / layout.key.width)}px`,
    )
    .children(Icon(h, 'plus', view === 'tiles' ? 20 : 14));
  return h.li
    .key(options.key)
    .class(view === 'tiles' ? 'library-tile' : 'library-item', 'is-new')
    .attrs({
      title: 'A key of your own: its look, and what each press does',
      role: 'button',
      tabindex: '0',
      'aria-label': 'New key',
    })
    .draggable({ [newDrag]: options.icon ?? '' }, { effectAllowed: 'copy' })
    .on('click', options.onClick)
    .on('keydown', ({ key }) => (key === 'Enter' || key === ' ' ? options.onClick : undefined))
    .children(
      view === 'tiles'
        ? [face, h.span.class('library-tile-title').children('New')]
        : h.div
            .class('library-row')
            .children(face, h.span.class('library-item-title').children('New')),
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
    readonly used?: boolean | undefined;
    readonly reveal?: string | undefined;
  },
) =>
  entryCell(h, {
    used: options.used,
    reveal: options.reveal,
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
    /** The config of the selected key's tile of this preset, to light its ready tile. */
    used: Schema.optional(Schema.NullOr(Schema.Json)),
    reveal: Schema.optional(Schema.String),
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
    const { preset, layout, view, used, reveal } = h.props;
    const usedKey = used === undefined || used === null ? undefined : Json.stringify(used);
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.offers));
    const offers =
      live?._tag === 'Ready'
        ? Option.getOrElse(Schema.decodeUnknownOption(Offers)(live.value), () => [])
        : [];
    if (offers.length === 0) return h.div.children();
    // First in the plugin, apart from its other items by a faint line.
    return h.div.children(
      h.ul.class(view === 'tiles' ? 'library-tiles' : 'library-items', 'is-ready').children(
        offers.map((offer) =>
          presetCell(h, {
            key: `${preset.id}:${Json.stringify(offer.config)}`,
            preset,
            config: offer.config,
            title: offer.title,
            layout,
            view,
            ready: true,
            used: usedKey === Json.stringify(offer.config),
            reveal,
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
