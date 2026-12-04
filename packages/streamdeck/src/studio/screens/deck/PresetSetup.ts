import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { PresetRef } from '../../../profile/Profile.ts';
import { findPreset } from '../../editor/Catalogue.ts';
import { formFields } from '../../editor/Forms.ts';
import { StudioCatalogue, StudioPreset } from '../../rpc/Queries.ts';
import { InputForm } from '../components/InputForm.ts';
import { Icon, Notice } from '../components/ui.ts';

export const PresetSetupMessage = UiSchema.TaggedEnum({ ChangedConfig: { config: Schema.Json } });
export const PresetSetupEvents = UiSchema.TaggedEnum({ Changed: { config: Schema.Json } });

/**
 * A preset tile's setup: what it is, whether it is ready, and a form for its
 * config, generated from the Schema the plugin declared. The tile works as
 * soon as the engine resolves the config; until then it shows "Set up".
 */
export const PresetSetupNoDeps = Html.component({
  name: 'PresetSetup',
  props: Schema.Struct({
    preset: PresetRef,
    /** For a strip preset, how many dials it fills. */
    dials: Schema.optional(Schema.Int),
  }),
  model: Schema.Null,
  message: PresetSetupMessage,
  events: PresetSetupEvents,
  queries: {
    catalogue: { query: StudioCatalogue, args: () => ({}) },
    resolved: {
      query: StudioPreset,
      args: ({ props }) =>
        props.dials === undefined ? props.preset : { ...props.preset, dials: props.dials },
    },
  },
}).make({
  init: () => null,
  update: {
    ChangedConfig: ($, { config }) => $.emit(PresetSetupEvents.Changed({ config })),
  },
  view: (h) => {
    const { preset } = h.props;
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const info = findPreset(catalogue, preset.id);
    const resolved = Option.getOrUndefined(AsyncResult.value(h.queries.resolved));
    const fields = info === undefined ? [] : formFields(info.config);
    return h.section
      .class('preset-setup')
      .attr('aria-label', 'Tile setup')
      .children(
        h.h3
          .class('inspector-group')
          .children(Icon(h, info?.icon ?? 'square', 14), info?.title ?? preset.id),
        info !== undefined && h.p.class('muted').children(info.description),
        info === undefined
          ? Notice(h, 'danger', 'Its plugin isn’t loaded: the tile stays blank.')
          : resolved?._tag === 'Unconfigured'
            ? Notice(h, 'warning', `Needs setting up. ${resolved.message}`)
            : resolved?._tag === 'Ready' &&
              h.p.class('preset-ready').children(Icon(h, 'check', 14), 'Ready'),
        info !== undefined &&
          fields.length > 0 &&
          InputForm(h, {
            key: preset.id,
            props: { document: info.config, value: preset.config, omit: [], choices: {} },
            onEmit: { Changed: ({ value }) => PresetSetupMessage.ChangedConfig({ config: value }) },
          }),
      );
  },
});

export const PresetSetup = PresetSetupNoDeps.pipe(
  Component.provide(Layer.mergeAll(StudioCatalogue.layer, StudioPreset.layer)),
);
