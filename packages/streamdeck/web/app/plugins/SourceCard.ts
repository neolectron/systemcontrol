import { pretty } from '@systemcontrol/core/Json.ts';
import { Operation } from '@systemcontrol/core/Registry.ts';
import { Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { TileFace } from '../../../src/deck/Queries.ts';
import { formFields, initial, problems } from '../../../src/studio/Forms.ts';
import { SourceValue } from '../../../src/studio/Queries.ts';
import { faceView } from '../../../src/ui/FaceView.ts';
import { InputForm } from '../components/InputForm.ts';
import { Button, Icon, operationIcon } from '../components/ui.ts';

export const SourceCardMessage = UiSchema.TaggedEnum({
  ChangedInputForm: { value: Schema.Json },
  ToggledRaw: {},
});

const preview = 88;

/**
 * One source of a plugin, live: drawn as a key would show it, with its raw
 * JSON value on demand. A source that takes input watches nothing until
 * the input is valid.
 */
export const SourceCardNoDeps = Html.component({
  name: 'SourceCard',
  props: Schema.Struct({ operation: Operation }),
  model: Schema.Struct({ input: Schema.Json, raw: Schema.Boolean }),
  message: SourceCardMessage,
  queries: {
    face: {
      query: TileFace,
      args: ({ props, model }) =>
        problems(formFields(props.operation.input), model.input).length > 0
          ? undefined
          : { operation: props.operation.id, input: model.input },
    },
    value: {
      query: SourceValue,
      args: ({ props, model }) =>
        !model.raw || problems(formFields(props.operation.input), model.input).length > 0
          ? undefined
          : { id: props.operation.id, input: model.input },
    },
  },
}).make({
  init: ($) => ({ input: initial(formFields($.props.operation.input)), raw: false }),
  update: {
    ChangedInputForm: ($, { value }) => $.evolve({ input: value }),
    ToggledRaw: ($) => $.evolve({ raw: (raw) => !raw }),
  },
  view: (h, model) => {
    const { operation } = h.props;
    const fields = formFields(operation.input);
    const titleId = h.id('title');
    const live = AsyncResult.match(h.queries.face, {
      onInitial: ({ waiting }) =>
        h.p
          .class('muted')
          .children(waiting ? 'Waiting for a value…' : 'Fill in the settings to watch it.'),
      onFailure: () => h.p.class('field-error').children('Lost the engine.'),
      onSuccess: ({ value }) =>
        value._tag === 'Ready'
          ? h.div
              .class('source-live')
              .children(
                h.div
                  .class('source-face')
                  .children(
                    faceView(
                      h,
                      { face: value.value, activity: 'idle' },
                      { width: preview, height: preview },
                    ),
                  ),
                h.div
                  .class('source-text')
                  .children(
                    h.span.class('source-value').children(value.value.value ?? '—'),
                    value.value.title !== undefined &&
                      h.span.class('muted').children(value.value.title),
                  ),
              )
          : h.p
              .class('field-error')
              .attr('role', 'status')
              .children(`Unavailable: ${value.message}`),
    });
    return h.article
      .class('op-card', 'is-source')
      .attr('aria-labelledby', titleId)
      .children(
        h.header
          .class('op-header')
          .children(
            Icon(h, operationIcon(operation), 18),
            h.div
              .class('op-heading')
              .children(
                h.h4.class('op-title').attr('id', titleId).children(operation.title),
                h.p.class('op-description').children(operation.description),
                h.code.class('op-id').children(operation.id),
              ),
          ),
        fields.length > 0 &&
          InputForm(h, {
            props: { document: operation.input, value: model.input, omit: [], choices: {} },
            onEmit: { Changed: ({ value }) => SourceCardMessage.ChangedInputForm({ value }) },
          }),
        live,
        h.div.class('op-actions').children(
          Button(h, 'ghost')
            .class('button-small')
            .attr('aria-expanded', `${model.raw}`)
            .on('click', SourceCardMessage.ToggledRaw())
            .children(Icon(h, 'braces', 14), model.raw ? 'Hide raw value' : 'Show raw value'),
        ),
        model.raw &&
          AsyncResult.match(h.queries.value, {
            onInitial: () => h.pre.class('mono', 'raw').children('…'),
            onFailure: ({ cause }) => h.pre.class('mono', 'raw').children(String(cause)),
            onSuccess: ({ value }) =>
              h.pre
                .class('mono', 'raw')
                .children(
                  value._tag === 'Ready' ? pretty(value.value) : `Unavailable: ${value.message}`,
                ),
          }),
      );
  },
});

export const SourceCard = SourceCardNoDeps.pipe(
  Component.provide(Layer.mergeAll(TileFace.layer, SourceValue.layer)),
);
