import { Effect, Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { Binding } from '../../../src/deck/Profile.ts';
import { findOperation } from '../../../src/studio/Catalogue.ts';
import { formFields, initial, put } from '../../../src/studio/Forms.ts';
import { StudioCatalogue } from '../../../src/studio/Queries.ts';
import { StudioClient } from '../../../src/studio/StudioClient.ts';
import { ActionPicker } from '../components/ActionPicker.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.ts';
import { InputForm } from '../components/InputForm.ts';
import { toast } from '../components/Toasts.ts';
import { IconButton, Notice } from '../components/ui.ts';

const Choice = Schema.Struct({ value: Schema.String, label: Schema.String });

export const BindingSectionMessage = UiSchema.TaggedEnum({
  PickedAction: { operation: Schema.String },
  ChangedInputForm: { value: Schema.Json },
  ClickedRemove: {},
  ClickedRun: {},
  ConfirmedRun: {},
  ClosedConfirm: {},
  SucceededRunBinding: { title: Schema.String },
  FailedRunBinding: { title: Schema.String, reason: Schema.String },
});

export const BindingSectionEvents = UiSchema.TaggedEnum({
  Changed: { binding: Schema.NullOr(Binding) },
});

export class RunBinding extends Command.Service<RunBinding>()('studio/RunBinding', {
  args: { binding: Binding, title: Schema.String },
  success: BindingSectionMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ binding, title }) =>
        client.Invoke({ action: binding.action, input: binding.input }).pipe(
          Effect.match({
            onSuccess: () => BindingSectionMessage.SucceededRunBinding({ title }),
            onFailure: (error) =>
              BindingSectionMessage.FailedRunBinding({ title, reason: error.message }),
          }),
        );
    }),
  );
}

/**
 * One gesture of a key or dial (Tap, Hold, Turn…) or what it shows: an
 * action picker, the action's generated form, and Run now. The binding is
 * controlled; every change is reported with `Changed`.
 */
export const BindingSectionNoDeps = Html.component({
  name: 'BindingSection',
  props: Schema.Struct({
    title: Schema.String,
    hint: Schema.String,
    binding: Schema.NullOr(Binding),
    kind: Schema.Literals(['action', 'face']),
    /** Fields the engine fills in, such as a dial's `delta`. */
    omit: Schema.Array(Schema.String),
    choices: Schema.Record(Schema.String, Schema.Array(Choice)),
    /** Run now, with these fields added to the input; `null` hides it. */
    run: Schema.NullOr(
      Schema.Struct({ label: Schema.String, extra: Schema.Record(Schema.String, Schema.Json) }),
    ),
  }),
  model: Schema.Struct({ confirming: Schema.Boolean }),
  message: BindingSectionMessage,
  events: BindingSectionEvents,
  queries: { catalogue: { query: StudioCatalogue, args: () => ({}) } },
}).make({
  init: () => ({ confirming: false }),
  update: ($, message) => {
    const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
    const { binding, omit, run } = $.props;
    const operation = binding === null ? undefined : findOperation(catalogue, binding.action);
    const runnable = (): Binding | undefined =>
      binding === null || run === null
        ? undefined
        : {
            action: binding.action,
            input: Object.entries(run.extra).reduce(
              (input, [key, value]) => put(input, [key], value),
              binding.input,
            ),
          };
    const start = () => {
      const target = runnable();
      return target === undefined
        ? $.evolve({ confirming: false })
        : $.evolve({ confirming: false }).run(
            RunBinding.make({ binding: target, title: operation?.title ?? target.action }),
          );
    };
    switch (message._tag) {
      case 'PickedAction': {
        const picked = findOperation(catalogue, message.operation);
        const input = picked === undefined ? {} : initial(formFields(picked.input, omit));
        return $.emit(
          BindingSectionEvents.Changed({ binding: { action: message.operation, input } }),
        );
      }
      case 'ChangedInputForm':
        return binding === null
          ? $.model
          : $.emit(
              BindingSectionEvents.Changed({
                binding: { action: binding.action, input: message.value },
              }),
            );
      case 'ClickedRemove':
        return $.emit(BindingSectionEvents.Changed({ binding: null }));
      case 'ClickedRun':
        return operation?.danger === 'confirm' ? $.evolve({ confirming: true }) : start();
      case 'ConfirmedRun':
        return start();
      case 'ClosedConfirm':
        return $.evolve({ confirming: false });
      case 'SucceededRunBinding':
        return $.send(ToastProvider, toast('run', `Ran “${message.title}”`, 'success'));
      case 'FailedRunBinding':
        return $.send(
          ToastProvider,
          toast('run', `“${message.title}” failed`, 'error', message.reason),
        );
    }
  },
  view: (h, model) => {
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const { title, hint, binding, kind, omit, choices, run } = h.props;
    const operation = binding === null ? undefined : findOperation(catalogue, binding.action);
    const titleId = h.id('title');
    return h.section
      .class('binding')
      .attr('aria-labelledby', titleId)
      .children(
        h.header
          .class('binding-header')
          .children(
            h.div.children(
              h.h3.class('binding-title').attr('id', titleId).children(title),
              h.p.class('binding-hint').children(hint),
            ),
            binding !== null &&
              IconButton(h, 'x', `Remove the ${title.toLowerCase()} action`).on(
                'click',
                BindingSectionMessage.ClickedRemove(),
              ),
          ),
        ActionPicker(h, {
          props: { value: binding?.action ?? null, kind, label: `${title} action` },
          onEmit: {
            Picked: ({ operation: picked }) =>
              BindingSectionMessage.PickedAction({ operation: picked }),
          },
        }),
        binding !== null &&
          (operation === undefined
            ? AsyncResult.isSuccess(h.queries.catalogue) &&
              Notice(
                h,
                'warning',
                `“${binding.action}” isn’t available. Its plugin may be disabled.`,
              )
            : InputForm(h, {
                key: binding.action,
                props: { document: operation.input, value: binding.input, omit, choices },
                onEmit: {
                  Changed: ({ value }) => BindingSectionMessage.ChangedInputForm({ value }),
                },
              })),
        binding !== null &&
          operation !== undefined &&
          run !== null &&
          h.div.class('binding-actions').children(
            h.button
              .attr('type', 'button')
              .class('button', 'button-secondary', 'button-small')
              .disabled(h.isRunning(RunBinding))
              .on('click', BindingSectionMessage.ClickedRun())
              .children(h.isRunning(RunBinding) ? 'Running…' : run.label),
          ),
        operation !== undefined &&
          ConfirmDialog(h, {
            open: model.confirming,
            title: `Run “${operation.title}”?`,
            description: operation.description,
            confirm: 'Run',
            onConfirm: BindingSectionMessage.ConfirmedRun(),
            onClose: BindingSectionMessage.ClosedConfirm(),
          }),
      );
  },
});

export const BindingSection = BindingSectionNoDeps.pipe(
  Component.provide(Layer.mergeAll(RunBinding.layer, StudioCatalogue.layer)),
);
