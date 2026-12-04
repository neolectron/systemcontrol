import { assert, describe, it } from '@effect/vitest';
import * as Suggest from '@systemcontrol/core/contract/Suggest.ts';
import { Effect, Schema } from 'effect';
import { Story } from 'effect/ui/testing';
import { formFields } from '../../editor/Forms.ts';
import { InputForm, InputFormEvents, InputFormMessage } from './InputForm.ts';
import { SuggestFieldEvents, SuggestFieldMessage, SuggestFieldNoDeps } from './SuggestField.ts';

const Services = { id: 'units.services' };
const document = Schema.toJsonSchemaDocument(
  Schema.Struct({
    scope: Schema.Literals(['system', 'user']),
    // Checked, like a unit name: the keyword then sits in an `allOf` part.
    unit: Schema.String.check(Schema.isMinLength(1)).annotate({
      [Suggest.keyword]: { source: Services.id, input: {} },
    }),
  }),
  { includeAnnotationKey: (key) => key === Suggest.keyword },
) as unknown as Schema.Json;

const suggestions = [
  {
    value: 'jellyfin.service',
    label: 'jellyfin',
    detail: 'system · running',
    fill: { scope: 'system' },
  },
  {
    value: 'syncthing.service',
    label: 'syncthing',
    detail: 'user · stopped',
    fill: { scope: 'user' },
  },
];

describe('suggested fields', () => {
  it('a field a plugin suggests knows its source', () => {
    const unit = formFields(document).find((field) => field.name === 'unit');
    assert.deepStrictEqual(unit?.kind === 'text' && unit.suggest, {
      source: Services.id,
      input: {},
    });
  });

  it.effect('picking a suggestion fills its fields; any other text is kept as typed', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(SuggestFieldNoDeps, {
        id: 'unit',
        value: '',
        source: Services.id,
        input: {},
        invalid: false,
      });
      s.loaded('suggestions', { _tag: 'Ready', value: suggestions });
      // Opened, it lists everything; typing makes the text filter it.
      s.send(SuggestFieldMessage.RequestedOpen({ typed: false }));
      assert.isFalse(s.model.filtering);
      s.send(SuggestFieldMessage.Updated({ text: 'syncthing.service' })).emitted(
        SuggestFieldEvents.Changed({ text: 'syncthing.service', fill: { scope: 'user' } }),
      );
      assert.isTrue(s.model.filtering);
      s.send(SuggestFieldMessage.RequestedClose()).send(
        SuggestFieldMessage.RequestedOpen({ typed: false }),
      );
      assert.isFalse(s.model.filtering);
      // Typing into the closed field opens it already filtering.
      s.send(SuggestFieldMessage.RequestedClose()).send(
        SuggestFieldMessage.RequestedOpen({ typed: true }),
      );
      assert.isTrue(s.model.filtering);
      s.send(SuggestFieldMessage.Updated({ text: 'my-own.service' })).emitted(
        SuggestFieldEvents.Changed({ text: 'my-own.service', fill: null }),
      );
    }),
  );

  it.effect('the form puts the text in its field and the fill beside it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(InputForm, {
        document,
        value: { scope: 'system' },
        omit: [],
        choices: {},
      });
      s.send(
        InputFormMessage.Suggested({
          path: ['unit'],
          text: 'syncthing.service',
          fill: { scope: 'user' },
        }),
      ).emitted(InputFormEvents.Changed({ value: { scope: 'user', unit: 'syncthing.service' } }));
    }),
  );
});
