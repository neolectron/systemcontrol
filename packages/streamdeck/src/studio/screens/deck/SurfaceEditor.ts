import type { Operation } from '@systemcontrol/core/registry/Registry.ts';
import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import type { Binding, Dial, Show, Tile } from '../../../profile/Profile.ts';
import { findOperation, findPlugin, findPreset, type Catalogue } from '../../editor/Catalogue.ts';
import { formFields, get, initial } from '../../editor/Forms.ts';
import {
  bindingAt,
  dialGestures,
  keyGestures,
  omitted,
  shows,
  type Gesture,
  type Slot,
} from '../../editor/Gestures.ts';
import { surfaceName } from '../../editor/Grid.ts';
import { findPage, openPage } from '../../editor/ProfileOps.ts';
import { StudioCatalogue } from '../../rpc/Queries.ts';
import { IconPicker } from '../components/IconPicker.ts';
import { InputForm } from '../components/InputForm.ts';
import { Icon, IconButton, operationIcon } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage, SurfaceEdit } from './DeckDraft.ts';
import { PresetSetup } from './PresetSetup.ts';
import { SurfacePreview } from './SurfacePreview.ts';

const SlotSchema = Schema.Literals([
  'tap',
  'hold',
  'double',
  'release',
  'turn',
  'pushTurn',
  'press',
  'touch',
  'touchHold',
  'touchDouble',
  'swipeLeft',
  'swipeRight',
  'show',
]);

export const SurfaceEditorMessage = UiSchema.TaggedEnum({
  UpdatedLabel: { label: Schema.String },
  UpdatedValue: { value: Schema.String },
  PickedIcon: { icon: Schema.NullOr(Schema.String) },
  PickedColor: {
    field: Schema.Literals(['color', 'background']),
    color: Schema.NullOr(Schema.String),
  },
  ChangedHold: { text: Schema.String },
  /** An action (or, for `show`, a source) chosen for a slot; `''` empties it. */
  ChoseOperation: { slot: SlotSchema, id: Schema.String },
  ChangedInput: { slot: SlotSchema, value: Schema.Json },
  AddedVariable: { id: Schema.String },
  RenamedVariable: { from: Schema.String, to: Schema.String },
  ChangedVariableInput: { name: Schema.String, value: Schema.Json },
  RemovedVariable: { name: Schema.String },
  InsertedVariable: { name: Schema.String },
  ChangedPresetConfig: { config: Schema.Json },
  ChangedStripConfig: { config: Schema.Json },
  ClickedRemoveStrip: {},
  ClickedClear: {},
  ClickedOpenFolder: { page: Schema.String },
  ClickedClose: {},
});

/** Colours offered for the icon and the background, beside a free pick. */
export const iconColors = [
  '#ffffff',
  '#7cb4ff',
  '#6fd39a',
  '#f0c36b',
  '#ff9f43',
  '#ff6b6b',
  '#c58cff',
  '#ff6fb5',
] as const;
export const backgroundColors = [
  '#1b3a63',
  '#1d4a33',
  '#5a4718',
  '#64321a',
  '#5e1f26',
  '#3f2a63',
  '#4a4d57',
  '#000000',
] as const;

/** The page a folder key opens, if it is one. */
const folderOf = (tile: Tile | undefined) => {
  const page = tile?.tap?.action === openPage ? get(tile.tap.input, ['page']) : undefined;
  return typeof page === 'string' ? page : undefined;
};

/** A variable name for a source, unique on the surface: `monitor.cpu` is `cpu`. */
export const variableName = (id: string, taken: ReadonlyArray<string>) => {
  const base = (id.split('.').at(-1) ?? id).replace(/[^\w-]/g, '');
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}${n}`;
  return name;
};

/**
 * What the editor calls a surface: its label (when it is plain text), else
 * what it is (its preset, or what it shows or runs), else its place.
 */
export const surfaceTitle = (
  surface: Tile | Dial | undefined,
  catalogue: Catalogue,
  fallback: string,
): string => {
  if (surface?.label !== undefined && surface.label !== '' && !surface.label.includes('{'))
    return surface.label;
  if (surface?.preset !== undefined)
    return findPreset(catalogue, surface.preset.id)?.title ?? fallback;
  const first = [shows, ...keyGestures, ...dialGestures]
    .map(({ slot }) => bindingAt(surface, slot))
    .find((binding) => binding !== undefined);
  return first === undefined
    ? fallback
    : (findOperation(catalogue, first.action)?.title ?? fallback);
};

/**
 * The selected key or dial, its whole setup in one place: how it looks (a
 * live preview, its icon and colours, its texts with `{variables}` from any
 * source), what it shows, and what each way of pressing it does, each with
 * its settings as they are now. The library under it shows where its pieces
 * come from.
 */
export const SurfaceEditorNoDeps = Html.component({
  name: 'SurfaceEditor',
  props: Schema.Struct({ layout: Layout }),
  model: Schema.Null,
  message: SurfaceEditorMessage,
  reads: { draft: DeckDraft },
  queries: { catalogue: { query: StudioCatalogue, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($, message) => {
    const { draft, page: pageId, selection } = $.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    const surface: (Tile & Dial) | undefined =
      page === undefined || selection === null
        ? undefined
        : selection._tag === 'Key'
          ? page.keys[String(selection.index)]
          : page.dials[String(selection.index)];
    const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
    const change = (to: SurfaceEdit) =>
      $.send(DeckDraft, DeckDraftMessage.EditedSurface({ edit: to }));
    const bound = (slot: Slot, binding: Binding | null) =>
      change(SurfaceEdit.Bound({ slot, binding }));
    switch (message._tag) {
      case 'UpdatedLabel':
        return change(SurfaceEdit.Label({ label: message.label }));
      case 'UpdatedValue':
        return change(
          SurfaceEdit.Styled({
            field: 'value',
            value: message.value === '' ? null : message.value,
          }),
        );
      case 'PickedIcon':
        return change(SurfaceEdit.Icon({ icon: message.icon }));
      case 'PickedColor':
        return change(SurfaceEdit.Styled({ field: message.field, value: message.color }));
      case 'ChangedHold': {
        const ms = Number(message.text);
        return message.text.trim() === ''
          ? change(SurfaceEdit.HeldFor({ ms: null }))
          : Number.isInteger(ms) && ms >= 150 && ms <= 5000
            ? change(SurfaceEdit.HeldFor({ ms }))
            : $.model;
      }
      case 'ChoseOperation': {
        const operation = findOperation(catalogue, message.id);
        return bound(
          message.slot,
          operation === undefined
            ? null
            : {
                action: operation.id,
                input: initial(formFields(operation.input, omitted(message.slot))),
              },
        );
      }
      case 'ChangedInput': {
        const current = bindingAt(surface, message.slot);
        return current === undefined
          ? $.model
          : bound(message.slot, { action: current.action, input: message.value });
      }
      case 'AddedVariable': {
        const source = findOperation(catalogue, message.id);
        if (source === undefined) return $.model;
        const name = variableName(source.id, Object.keys(surface?.vars ?? {}));
        return change(
          SurfaceEdit.Variable({
            name,
            show: { operation: source.id, input: initial(formFields(source.input)) },
          }),
        );
      }
      case 'RenamedVariable':
        return change(SurfaceEdit.RenamedVariable({ from: message.from, to: message.to }));
      case 'ChangedVariableInput': {
        const show = surface?.vars?.[message.name];
        return show === undefined
          ? $.model
          : change(
              SurfaceEdit.Variable({
                name: message.name,
                show: { operation: show.operation, input: message.value },
              }),
            );
      }
      case 'RemovedVariable':
        return change(SurfaceEdit.Variable({ name: message.name, show: null }));
      case 'InsertedVariable':
        return change(
          SurfaceEdit.Styled({
            field: 'value',
            value: `${surface?.value ?? ''}{${message.name}}`,
          }),
        );
      case 'ChangedPresetConfig':
        return change(SurfaceEdit.PresetConfig({ config: message.config }));
      case 'ChangedStripConfig':
        return page?.strip === undefined
          ? $.model
          : $.send(
              DeckDraft,
              DeckDraftMessage.ChangedStrip({
                page: pageId,
                strip: { id: page.strip.id, config: message.config },
              }),
            );
      case 'ClickedRemoveStrip':
        return $.send(DeckDraft, DeckDraftMessage.ChangedStrip({ page: pageId, strip: null }));
      case 'ClickedClear':
        return change(SurfaceEdit.Cleared());
      case 'ClickedOpenFolder':
        return $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
      case 'ClickedClose':
        return $.send(DeckDraft, DeckDraftMessage.SelectedSurface({ selection: null }));
    }
  },
  view: (h) => {
    const { layout } = h.props;
    const { draft, page: pageId, selection } = h.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    if (draft === null || page === undefined || selection === null) return h.div.children();
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const isKey = selection._tag === 'Key';
    const surface: (Tile & Dial) | undefined = isKey
      ? page.keys[String(selection.index)]
      : page.dials[String(selection.index)];
    // A dial with nothing of its own on a page with a strip app: the app's.
    const strip = !isKey && surface === undefined ? page.strip : undefined;
    const folder = isKey ? folderOf(surface) : undefined;
    const place = surfaceName(selection);
    const name = surfaceTitle(
      surface,
      catalogue,
      strip === undefined ? place : (findPreset(catalogue, strip.id)?.title ?? place),
    );
    const base = `${pageId}:${selection._tag}:${selection.index}`;
    const size = isKey
      ? layout.key
      : {
          width: layout.lcd === null ? 0 : Math.floor(layout.lcd.width / Math.max(1, layout.dials)),
          height: layout.lcd?.height ?? 0,
        };
    const actions = catalogue.flatMap((plugin) =>
      plugin.operations.filter((operation) => operation.kind === 'action').length === 0
        ? []
        : [plugin],
    );
    const choices = {
      page: draft.pages.map((each) => ({ value: each.id, label: each.name })),
    };

    /** A list of operations by plugin, as a select's options. */
    const options = (kind: 'action' | 'source', selected: string | undefined) =>
      catalogue.flatMap((plugin) => {
        const listed = plugin.operations.filter((operation) => operation.kind === kind);
        return listed.length === 0
          ? []
          : [
              h
                .el('optgroup')
                .key(plugin.id)
                .attr('label', plugin.title)
                .children(
                  listed.map((operation) =>
                    h.option
                      .key(operation.id)
                      .attrs({
                        value: operation.id,
                        selected: operation.id === selected ? '' : undefined,
                      })
                      .children(operation.title),
                  ),
                ),
            ];
      });

    /** Where an operation comes from: its icon, title and plugin. */
    const origin = (operation: Operation) =>
      h.div
        .class('slot-origin')
        .children(
          h.span.class('slot-origin-icon').children(Icon(h, operationIcon(operation), 16)),
          h.span
            .class('slot-origin-text')
            .children(
              h.strong.children(operation.title),
              h.span.class('muted').children(findPlugin(catalogue, operation.plugin)?.title ?? ''),
            ),
        );

    /** A gesture (or what the surface shows): what sits there, with its settings. */
    const slotRow = ({ slot, label }: Gesture) => {
      const binding = bindingAt(surface, slot);
      const operation =
        binding === undefined ? undefined : findOperation(catalogue, binding.action);
      const kind = slot === 'show' ? 'source' : 'action';
      const id = h.id(`slot-${slot}`);
      return h.div
        .key(slot)
        .class('slot-row', binding !== undefined && 'is-set')
        .children(
          h.div.class('slot-head').children(
            h.label.class('slot-label').attr('for', id).children(label),
            slot === 'hold' &&
              binding !== undefined &&
              h.label.class('slot-hold').children(
                'after',
                h.input
                  .class('input', 'input-small')
                  .attrs({
                    type: 'number',
                    min: '150',
                    max: '5000',
                    step: '50',
                    placeholder: '500',
                    'aria-label': 'Hold for, in milliseconds',
                  })
                  .value(surface?.holdMs === undefined ? '' : String(surface.holdMs))
                  .on('input', ({ value }) => SurfaceEditorMessage.ChangedHold({ text: value })),
                'ms',
              ),
            h.select
              .class('input', 'input-small', 'slot-select')
              .attr('id', id)
              .on('change', ({ value }) => SurfaceEditorMessage.ChoseOperation({ slot, id: value }))
              .children(
                h.option
                  .attrs({ value: '', selected: binding === undefined ? '' : undefined })
                  .children(
                    slot === 'show'
                      ? isKey
                        ? 'Its press action’s face'
                        : 'Its turn action’s face'
                      : 'Nothing',
                  ),
                options(kind, binding?.action),
                // A binding of the other kind (an action shown, say) still reads as itself.
                binding !== undefined &&
                  operation !== undefined &&
                  operation.kind !== kind &&
                  h.option.attrs({ value: operation.id, selected: '' }).children(operation.title),
              ),
          ),
          binding !== undefined &&
            operation !== undefined &&
            h.div.class('slot-body').children(
              origin(operation),
              formFields(operation.input, omitted(slot)).length > 0 &&
                InputForm(h, {
                  key: `${base}:${slot}:${operation.id}`,
                  props: {
                    document: operation.input,
                    value: binding.input,
                    omit: omitted(slot),
                    choices,
                  },
                  onEmit: {
                    Changed: ({ value }) => SurfaceEditorMessage.ChangedInput({ slot, value }),
                  },
                }),
            ),
          binding !== undefined &&
            operation === undefined &&
            h.p.class('field-error').children(`${binding.action} isn’t loaded.`),
        );
    };

    const swatches = (
      field: 'color' | 'background',
      palette: ReadonlyArray<string>,
      current: string | undefined,
      label: string,
    ) =>
      h.div
        .class('swatches')
        .attrs({ role: 'group', 'aria-label': label })
        .children(
          h.button
            .class('swatch', 'is-auto')
            .attrs({
              type: 'button',
              title: 'Automatic',
              'aria-label': `${label}: automatic`,
              'aria-pressed': `${current === undefined}`,
            })
            .on('click', SurfaceEditorMessage.PickedColor({ field, color: null }))
            .children(Icon(h, 'ban', 12)),
          palette.map((color) =>
            h.button
              .key(color)
              .class('swatch')
              .attrs({
                type: 'button',
                title: color,
                'aria-label': `${label}: ${color}`,
                'aria-pressed': `${current === color}`,
                style: `background:${color}`,
              })
              .on('click', SurfaceEditorMessage.PickedColor({ field, color })),
          ),
          h.input
            .class('swatch-custom')
            .attrs({
              type: 'color',
              'aria-label': `${label}: another colour`,
              title: 'Another colour',
            })
            .value(current ?? (field === 'color' ? '#ffffff' : '#24262e'))
            .on('change', ({ value }) => SurfaceEditorMessage.PickedColor({ field, color: value })),
        );

    const vars = Object.entries(surface?.vars ?? {});
    const variable = ([variableKey, show]: readonly [string, Show]) => {
      const source = findOperation(catalogue, show.operation);
      return h.div
        .key(variableKey)
        .class('variable-row')
        .children(
          h.div.class('variable-head').children(
            h.span.class('variable-brace').children('{'),
            h.input
              .class('input', 'input-small', 'variable-name')
              .attrs({
                type: 'text',
                'aria-label': `Name of {${variableKey}}`,
                spellcheck: 'false',
              })
              .value(variableKey)
              .on('change', ({ value }) =>
                SurfaceEditorMessage.RenamedVariable({ from: variableKey, to: value }),
              ),
            h.span.class('variable-brace').children('}'),
            source === undefined ? h.span.children(show.operation) : origin(source),
            IconButton(h, 'x', `Remove {${variableKey}}`).on(
              'click',
              SurfaceEditorMessage.RemovedVariable({ name: variableKey }),
            ),
          ),
          source !== undefined &&
            formFields(source.input).length > 0 &&
            InputForm(h, {
              key: `${base}:var:${variableKey}:${source.id}`,
              props: { document: source.input, value: show.input, omit: [], choices },
              onEmit: {
                Changed: ({ value }) =>
                  SurfaceEditorMessage.ChangedVariableInput({ name: variableKey, value }),
              },
            }),
        );
    };

    const section = (title: string, ...children: ReadonlyArray<unknown>) =>
      h.section
        .key(title)
        .class('editor-section')
        .attr('aria-label', title)
        .children(h.h3.class('editor-section-title').children(title), ...(children as []));

    const gestures = isKey ? keyGestures : dialGestures;
    return h.section
      .class('surface-editor')
      .attr('aria-label', `${name}, ${place}`)
      .children(
        h.header.class('surface-editor-head').children(
          h.div
            .class('surface-editor-preview', isKey ? 'is-key' : 'is-dial')
            .attr('data-surface', isKey ? 'key:0' : 'screen:0:1')
            .children(
              SurfacePreview(h, {
                key: base,
                props: {
                  kind: isKey ? 'key' : 'dial',
                  ...(surface === undefined ? {} : { surface }),
                  ...(strip !== undefined
                    ? { strip: { preset: strip, index: selection.index, dials: layout.dials } }
                    : {}),
                  width: size.width,
                  height: size.height,
                },
              }),
            ),
          h.div
            .class('surface-editor-name')
            .children(
              h.h2.children(name),
              h.span.class('muted').children(`${place} · ${page.name}`),
            ),
          h.div
            .class('surface-editor-tools')
            .children(
              folder !== undefined &&
                findPage(draft, folder) !== undefined &&
                IconButton(h, 'folder-open', `Edit the ${findPage(draft, folder)?.name} page`).on(
                  'click',
                  SurfaceEditorMessage.ClickedOpenFolder({ page: folder }),
                ),
              surface !== undefined &&
                IconButton(h, 'eraser', `Clear ${place}`).on(
                  'click',
                  SurfaceEditorMessage.ClickedClear(),
                ),
              IconButton(h, 'x', 'Close').on('click', SurfaceEditorMessage.ClickedClose()),
            ),
        ),
        strip !== undefined &&
          section(
            'Strip app',
            PresetSetup(h, {
              key: `${pageId}:strip`,
              props: { preset: strip, dials: layout.dials },
              onEmit: {
                Changed: ({ config }) => SurfaceEditorMessage.ChangedStripConfig({ config }),
              },
            }),
            h.button
              .class('button', 'button-ghost', 'button-small')
              .attr('type', 'button')
              .on('click', SurfaceEditorMessage.ClickedRemoveStrip())
              .children(Icon(h, 'x', 14), 'Remove the strip app'),
          ),
        surface?.preset !== undefined &&
          section(
            'Setup',
            PresetSetup(h, {
              key: `${base}:preset`,
              props: { preset: surface.preset },
              onEmit: {
                Changed: ({ config }) => SurfaceEditorMessage.ChangedPresetConfig({ config }),
              },
            }),
          ),
        section(
          'Look',
          h.div.class('look-row').children(
            IconPicker(h, {
              key: base,
              props: { value: surface?.icon ?? null, label: `${place} icon` },
              onEmit: { Picked: ({ icon }) => SurfaceEditorMessage.PickedIcon({ icon }) },
            }),
            h.input
              .class('input', 'input-small')
              .attrs({
                type: 'text',
                placeholder: 'Title: its own',
                'aria-label': 'Title',
                maxlength: '60',
              })
              .value(surface?.label ?? '')
              .on('input', ({ value }) => SurfaceEditorMessage.UpdatedLabel({ label: value })),
          ),
          h.input
            .class('input', 'input-small')
            .attrs({
              type: 'text',
              placeholder: 'Value: its own, or text with {variables}',
              'aria-label': 'Value',
              maxlength: '80',
            })
            .value(surface?.value ?? '')
            .on('input', ({ value }) => SurfaceEditorMessage.UpdatedValue({ value })),
          h.div
            .class('variable-chips')
            .attrs({ role: 'group', 'aria-label': 'Variables to insert' })
            .children(
              ['value', 'title', ...vars.map(([key]) => key)].map((key) =>
                h.button
                  .key(key)
                  .class('chip')
                  .attrs({ type: 'button', title: `Insert {${key}} in the value` })
                  .on('click', SurfaceEditorMessage.InsertedVariable({ name: key }))
                  .children(`{${key}}`),
              ),
            ),
          h.div.class('look-label').children('Icon colour'),
          swatches('color', iconColors, surface?.color, 'Icon colour'),
          h.div.class('look-label').children('Background'),
          swatches('background', backgroundColors, surface?.background, 'Background'),
        ),
        section(
          'Variables',
          vars.length === 0 &&
            h.p
              .class('muted', 'editor-hint')
              .children(
                'Any source’s value, to use in the title or value: {cpu} is its value, {cpu.title} its title.',
              ),
          vars.map(variable),
          h.select
            .class('input', 'input-small')
            .attr('aria-label', 'Add a variable')
            .on('change', ({ value }) => SurfaceEditorMessage.AddedVariable({ id: value }))
            .children(
              h.option.attrs({ value: '', selected: '' }).children('+ Add a variable from…'),
              options('source', undefined),
            ),
        ),
        section('Shows', slotRow({ slot: 'show', label: 'Source' })),
        actions.length > 0 && section('Actions', gestures.map(slotRow)),
      );
  },
});

export const SurfaceEditor = SurfaceEditorNoDeps.pipe(
  Component.provide(Layer.mergeAll(StudioCatalogue.layer)),
);
