import { Effect, Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Head, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { DeckSnapshot } from '../../../src/deck/Queries.ts';
import { keyCount } from '../../../src/device/Device.ts';
import { SourceValue } from '../../../src/studio/Queries.ts';
import { StudioClient } from '../../../src/studio/StudioClient.ts';
import { toast } from '../components/Toasts.ts';
import { Icon, Notice } from '../components/ui.ts';

export const SettingsScreenMessage = UiSchema.TaggedEnum({
  MovedBrightness: { percent: Schema.Int },
  SucceededSetBrightness: {},
  FailedSetBrightness: { reason: Schema.String },
});

/** Sets the backlight now; the deck plugin saves it. The latest move wins. */
export class SetBrightness extends Command.Service<SetBrightness>()('studio/SetBrightness', {
  args: { percent: Schema.Int },
  success: SettingsScreenMessage,
  mode: 'switch',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ percent }) =>
        client.Invoke({ action: 'deck.set-brightness', input: { percent } }).pipe(
          Effect.match({
            onSuccess: () => SettingsScreenMessage.SucceededSetBrightness(),
            onFailure: (error) =>
              SettingsScreenMessage.FailedSetBrightness({ reason: error.message }),
          }),
        );
    }),
  );
}

const brightnessOf = (
  result: AsyncResult.AsyncResult<{ readonly _tag: string; readonly value?: unknown }, unknown>,
) =>
  AsyncResult.isSuccess(result) &&
  result.value._tag === 'Ready' &&
  typeof result.value.value === 'number'
    ? result.value.value
    : undefined;

/**
 * The device and the backlight. The slider acts at once (no Save), and
 * shows the deck's own value, so a dial turn moves it too.
 */
export const SettingsScreenNoDeps = Html.component({
  name: 'SettingsScreen',
  model: Schema.Struct({
    /** Where the slider is while a move is on its way; `null` shows the deck's value. */
    pending: Schema.NullOr(Schema.Int),
  }),
  message: SettingsScreenMessage,
  queries: {
    snapshot: { query: DeckSnapshot, args: () => ({}) },
    brightness: { query: SourceValue, args: () => ({ id: 'deck.brightness', input: {} }) },
  },
}).make({
  init: () => ({ pending: null }),
  update: {
    MovedBrightness: ($, { percent }) =>
      $.evolve({ pending: percent }).run(SetBrightness.make({ percent })),
    SucceededSetBrightness: ($) => $.evolve({ pending: null }),
    FailedSetBrightness: ($, { reason }) =>
      $.evolve({ pending: null }).send(
        ToastProvider,
        toast('brightness', 'Couldn’t change the brightness', 'error', reason),
      ),
  },
  head: () => [Head.title('Settings')],
  view: (h, model) => {
    const sliderId = h.id('brightness');
    const live = brightnessOf(h.queries.brightness);
    const value = model.pending ?? live;
    return h.section.class('screen', 'settings-screen').children(
      h.header.class('screen-header').children(h.h1.class('screen-title').children('Settings')),
      h.section.class('panel').children(
        h.h2.class('panel-title').children('Brightness'),
        h.p.class('muted').children('Applies right away and is remembered across restarts.'),
        h.div.class('slider-row').children(
          Icon(h, 'sun-dim', 16),
          h.label.class('sr-only').attr('for', sliderId).children('Brightness'),
          h.input
            .class('slider')
            .attrs({
              id: sliderId,
              type: 'range',
              min: '0',
              max: '100',
              step: '1',
              disabled: value === undefined ? '' : undefined,
              'aria-valuetext': value === undefined ? 'Unknown' : `${value} %`,
            })
            .value(String(value ?? 0))
            .on('input', ({ value: moved }) =>
              SettingsScreenMessage.MovedBrightness({ percent: Math.round(Number(moved)) }),
            ),
          Icon(h, 'sun', 16),
          h.output
            .class('slider-value')
            .attr('for', sliderId)
            .children(value === undefined ? '—' : `${value} %`),
        ),
      ),
      h.section.class('panel').children(
        h.h2.class('panel-title').children('Device'),
        AsyncResult.match(h.queries.snapshot, {
          onInitial: () => h.p.class('muted').children('Connecting…'),
          onFailure: () => Notice(h, 'danger', 'The deck engine is unreachable.'),
          onSuccess: ({ value: { layout, status } }) =>
            h.dl
              .class('facts')
              .children(
                h.dt('Model'),
                h.dd(layout.model),
                h.dt('Connection'),
                h.dd(
                  status._tag === 'Connected'
                    ? `Connected (serial ${status.serial})`
                    : `Unplugged: ${status.reason}`,
                ),
                h.dt('Keys'),
                h.dd(
                  `${keyCount(layout)} (${layout.columns} × ${layout.rows}, ${layout.key.width} px)`,
                ),
                h.dt('Dials'),
                h.dd(
                  layout.dials === 0
                    ? 'None'
                    : `${layout.dials}${layout.lcd === null ? '' : ', with a touch strip'}`,
                ),
              ),
        }),
      ),
      h.section
        .class('panel')
        .children(
          h.h2.class('panel-title').children('Storage'),
          h.p.children(
            'The profile, the page the deck shows, the brightness and plugin settings are saved by systemcontrol, by default as JSON files in ',
            h.code('$XDG_STATE_HOME/systemcontrol'),
            ' (usually ',
            h.code('~/.local/state/systemcontrol'),
            '). A restart or a replug restores the deck as it was.',
          ),
        ),
    );
  },
});

export const SettingsScreen = SettingsScreenNoDeps.pipe(
  Component.provide(Layer.mergeAll(SetBrightness.layer, DeckSnapshot.layer, SourceValue.layer)),
);
