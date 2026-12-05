import { Offers } from '@systemcontrol/core/contract/Preset.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { PresetInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import { formFields, initial } from '../../editor/Forms.ts';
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

/** How wide a tile is drawn in the library, in CSS pixels. */
const tileWidth = 56;

/**
 * One preset tile as a small key, drawn live like the deck draws it: an
 * unconfigured one says "Set up", a ready one shows its state. Drag it onto
 * the deck, or click to put it on the selection or the first free place.
 */
export const tileCell = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly preset: PresetInfo;
    readonly config: Schema.Json;
    readonly title: string;
    readonly layout: Layout;
    readonly ready: boolean;
    readonly onClick: M;
  },
) => {
  const { preset, config, title, layout, ready } = options;
  const segment = {
    width:
      layout.lcd === null
        ? layout.key.width
        : Math.floor(layout.lcd.width / Math.max(1, layout.dials)),
    height: layout.lcd?.height ?? layout.key.height,
  };
  const ref = { id: preset.id, config };
  const dial = preset.surface !== 'key';
  return h.li
    .key(options.key)
    .class('library-tile', dial && 'is-dial')
    .attrs({
      'data-preset': preset.id,
      title: `${title}: ${preset.description}`,
      role: 'button',
      tabindex: '0',
      'aria-label': `Put ${title} on the deck`,
    })
    .draggable(
      { [presetDrag]: preset.id, ...(ready ? { [presetConfigDrag]: Json.stringify(config) } : {}) },
      { effectAllowed: 'copy' },
    )
    .on('click', options.onClick)
    .on('keydown', ({ key }) => (key === 'Enter' || key === ' ' ? options.onClick : undefined))
    .children(
      h.div
        .class('library-tile-face')
        .attr('style', `zoom:${tileWidth / layout.key.width}`)
        .children(
          SurfacePreview(h, {
            key: `${options.key}:face`,
            props:
              preset.surface === 'key'
                ? { kind: 'key', surface: { preset: ref }, ...layout.key }
                : preset.surface === 'dial'
                  ? { kind: 'dial', surface: { preset: ref }, ...segment }
                  : {
                      kind: 'dial',
                      strip: { preset: ref, index: 0, dials: layout.dials },
                      ...segment,
                    },
          }),
        ),
      h.span.class('library-tile-title').children(title),
    );
};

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
    const { preset, layout } = h.props;
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.offers));
    const offers =
      live?._tag === 'Ready'
        ? Option.getOrElse(Schema.decodeUnknownOption(Offers)(live.value), () => [])
        : [];
    if (offers.length === 0) return h.div.children();
    return h.div.children(
      h.h4.class('library-group').children('Ready for you'),
      h.ul.class('library-tiles').children(
        offers.map((offer) =>
          tileCell(h, {
            key: `${preset.id}:${Json.stringify(offer.config)}`,
            preset,
            config: offer.config,
            title: offer.title,
            layout,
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
