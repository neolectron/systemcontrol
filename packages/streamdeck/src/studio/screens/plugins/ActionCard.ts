import { pretty } from '@systemcontrol/core/contract/Json.ts';
import { Operation } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Layer, Schema } from 'effect';
import { Command, Component, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { describeProblem, formFields, initial, problems } from '../../editor/Forms.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.ts';
import { InputForm } from '../components/InputForm.ts';
import { toast } from '../components/Toasts.ts';
import { Button, DangerBadge, Icon, operationIcon } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage } from '../deck/DeckDraft.ts';
import { StudioRoute } from '../routes.ts';

const Navigation = Router.navigable(StudioRoute);

export const Result = UiSchema.TaggedEnum({
  Succeeded: { output: Schema.Json },
  Failed: { reason: Schema.String },
});

export const ActionCardMessage = UiSchema.TaggedEnum({
  ChangedInputForm: { value: Schema.Json },
  ClickedRun: {},
  ConfirmedRun: {},
  ClosedConfirm: {},
  ClickedAddToDeck: {},
  SucceededRunAction: { output: Schema.Json },
  FailedRunAction: { reason: Schema.String },
});

export class RunAction extends Command.Service<RunAction>()('studio/RunAction', {
  args: { action: Schema.String, input: Schema.Json },
  success: ActionCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ action, input }) =>
        client.Invoke({ action, input }).pipe(
          Effect.match({
            onSuccess: (output) => ActionCardMessage.SucceededRunAction({ output }),
            onFailure: (error) => ActionCardMessage.FailedRunAction({ reason: error.message }),
          }),
        );
    }),
  );
}

/**
 * One action of a plugin: its form, Run (asking first when the action says
 * so), the last result, and "Add to deck", which puts it on a key of the
 * page being edited and opens the editor there.
 */
export const ActionCardNoDeps = Html.component({
  name: 'ActionCard',
  props: Schema.Struct({ operation: Operation }),
  model: Schema.Struct({
    input: Schema.Json,
    result: Schema.NullOr(Result),
    confirming: Schema.Boolean,
  }),
  message: ActionCardMessage,
}).make({
  init: ($) => ({
    input: initial(formFields($.props.operation.input)),
    result: null,
    confirming: false,
  }),
  update: ($, message) => {
    const { operation } = $.props;
    const run = () =>
      $.evolve({ confirming: false }).run(
        RunAction.make({ action: operation.id, input: $.model.input }),
      );
    switch (message._tag) {
      case 'ChangedInputForm':
        return $.evolve({ input: message.value });
      case 'ClickedRun':
        return operation.danger === 'confirm' ? $.evolve({ confirming: true }) : run();
      case 'ConfirmedRun':
        return run();
      case 'ClosedConfirm':
        return $.evolve({ confirming: false });
      case 'ClickedAddToDeck':
        return $.send(
          DeckDraft,
          DeckDraftMessage.PlacedAction({
            binding: { action: operation.id, input: $.model.input },
          }),
        ).run(Navigation.Deck.push({ search: { mode: 'edit' } }).pipe(Command.asNoop));
      case 'SucceededRunAction':
        return $.evolve({ result: Result.Succeeded({ output: message.output }) }).send(
          ToastProvider,
          toast('run', `Ran “${operation.title}”`, 'success'),
        );
      case 'FailedRunAction':
        return $.evolve({ result: Result.Failed({ reason: message.reason }) }).send(
          ToastProvider,
          toast('run', `“${operation.title}” failed`, 'error', message.reason),
        );
    }
  },
  view: (h, model) => {
    const { operation } = h.props;
    const fields = formFields(operation.input);
    const issues = problems(fields, model.input);
    const running = h.isRunning(RunAction);
    const titleId = h.id('title');
    return h.article
      .class('op-card')
      .attr('aria-labelledby', titleId)
      .children(
        h.header
          .class('op-header')
          .children(
            Icon(h, operationIcon(operation), 18),
            h.div
              .class('op-heading')
              .children(
                h.h4
                  .class('op-title')
                  .attr('id', titleId)
                  .children(operation.title, DangerBadge(h, operation)),
                h.p.class('op-description').children(operation.description),
                h.code.class('op-id').children(operation.id),
              ),
          ),
        InputForm(h, {
          props: { document: operation.input, value: model.input, omit: [], choices: {} },
          onEmit: { Changed: ({ value }) => ActionCardMessage.ChangedInputForm({ value }) },
        }),
        h.div.class('op-actions').children(
          Button(h, operation.danger === 'confirm' ? 'danger' : 'primary')
            .class('button-small')
            .attrs({
              title: issues[0] === undefined ? undefined : describeProblem(fields, issues[0]),
            })
            .disabled(running || issues.length > 0)
            .on('click', ActionCardMessage.ClickedRun())
            .children(Icon(h, 'play', 14), running ? 'Running…' : 'Run'),
          Button(h, 'ghost')
            .class('button-small')
            .on('click', ActionCardMessage.ClickedAddToDeck())
            .children(Icon(h, 'plus', 14), 'Add to deck'),
        ),
        model.result !== null &&
          Result.match(model.result, {
            Succeeded: ({ output }) =>
              h.div
                .class('op-result', 'is-success')
                .attr('role', 'status')
                .children(
                  h.span.children(Icon(h, 'check', 14), 'Done'),
                  output !== null && h.pre.class('mono').children(pretty(output)),
                ),
            Failed: ({ reason }) =>
              h.div
                .class('op-result', 'is-failure')
                .attr('role', 'alert')
                .children(h.span.children(Icon(h, 'circle-alert', 14), reason)),
          }),
        ConfirmDialog(h, {
          open: model.confirming,
          title: `Run “${operation.title}”?`,
          description: operation.description,
          confirm: 'Run',
          onConfirm: ActionCardMessage.ConfirmedRun(),
          onClose: ActionCardMessage.ClosedConfirm(),
        }),
      );
  },
});

export const ActionCard = ActionCardNoDeps.pipe(Component.provide(Layer.mergeAll(RunAction.layer)));
