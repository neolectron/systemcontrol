import { describe, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';
import { Combobox, ComboboxEvents } from 'effect/ui/kit';
import { Locator } from 'effect/ui/testing';
import { InputForm, InputFormEvents } from './InputForm.ts';
import { catalogue } from '../../testing/fixtures.ts';

const document = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema) as unknown as Schema.Json;
const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

const input = document(
  Schema.Struct({
    name: Schema.String.annotate({ description: 'Who to greet' }),
    percent: Percent,
    loud: Schema.Boolean,
    mode: Schema.Literals(['soft', 'hard']),
    page: Schema.String,
    extra: Schema.optional(Schema.Array(Schema.String)),
    delta: Schema.Int,
  }),
);
const props = {
  document: input,
  value: { loud: false, mode: 'soft' },
  omit: ['delta'],
  choices: {
    page: [
      { value: 'home', label: 'Home' },
      { value: 'music', label: 'Music' },
    ],
  },
};

describe('InputForm', () => {
  it.effect(
    'draws a control per field from the JSON Schema, leaving out what the engine adds',
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(InputForm, props);
        s.expect(HtmlLocator.role('textbox', { name: /Name/ }))
          .toExist()
          .expect(HtmlLocator.role('textbox', { name: /Percent/ }))
          .toHaveAttribute('inputmode', 'numeric')
          .expect(Locator.text('0 – 100'))
          .toExist()
          .expect(HtmlLocator.role('checkbox', { name: 'Loud' }))
          .toBeChecked(false)
          .expect(HtmlLocator.role('combobox', { name: /Mode/ }))
          .toHaveValue('soft')
          // Page ids are offered as the profile's pages, by name.
          .expect(HtmlLocator.role('option', { name: 'Music' }))
          .toExist()
          .expect(HtmlLocator.role('textbox', { name: /Extra/ }))
          .toExist()
          .expect(Locator.text('Who to greet'))
          .toExist()
          .expect(Locator.text('Delta'))
          .toBeAbsent();
      }),
  );

  it.effect('reports valid edits and keeps invalid text with its error until it is fixed', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(InputForm, props);
      const percent = HtmlLocator.role('textbox', { name: /Percent/ });
      s.type(percent, '4.5')
        .expect(Locator.text('Enter a whole number'))
        .toExist()
        .expect(percent)
        .toHaveValue('4.5')
        .type(percent, '40')
        .emitted(InputFormEvents.Changed({ value: { loud: false, mode: 'soft', percent: 40 } }))
        .click(HtmlLocator.role('checkbox', { name: 'Loud' }))
        .emitted(InputFormEvents.Changed({ value: { loud: true, mode: 'soft' } }));
    }),
  );

  it.effect('a JSON field is checked when the user leaves it', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(InputForm, props);
      const extra = HtmlLocator.role('textbox', { name: /Extra/ });
      s.type(extra, '["a",')
        .blur(extra)
        .expect(Locator.text('Not valid JSON'))
        .toExist()
        .type(extra, '["a"]')
        .blur(extra)
        .emitted(InputFormEvents.Changed({ value: { loud: false, mode: 'soft', extra: ['a'] } }));
    }),
  );

  it.effect('an input with no fields says so', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(InputForm, {
        ...props,
        document: document(Schema.Struct({})),
        value: {},
      });
      s.expect(Locator.text('No settings needed.')).toExist();
    }),
  );
});
