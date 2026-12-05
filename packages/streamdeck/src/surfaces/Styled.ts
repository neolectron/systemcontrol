import type { Face } from '@systemcontrol/core/contract/Face.ts';
import type { Live } from '@systemcontrol/core/registry/Registry.ts';
import { Schema, Stream } from 'effect';
import type { Dial, Show, Tile } from '../profile/Profile.ts';
import type { Look } from './FaceView.ts';

/** The faces of a surface's named sources, by variable name, as they arrive. */
export const VarFaces = Schema.Record(
  Schema.String,
  Schema.Struct({
    title: Schema.optional(Schema.String),
    value: Schema.optional(Schema.String),
  }),
);
export type VarFaces = typeof VarFaces.Type;

/** Every named source's face, merged into one record that updates as each one does. */
export const varFaces = <E>(
  vars: Readonly<Record<string, Show>>,
  face: (operation: string, input: Schema.Json) => Stream.Stream<Live<Face>, E>,
): Stream.Stream<VarFaces, E> =>
  Stream.mergeAll(
    Object.entries(vars).map(([name, show]) =>
      face(show.operation, show.input).pipe(Stream.map((live) => [name, live] as const)),
    ),
    { concurrency: 'unbounded' },
  ).pipe(
    Stream.scan(
      (): VarFaces => ({}),
      (all, [name, live]) => ({
        ...all,
        [name]:
          live._tag === 'Ready'
            ? {
                ...(live.value.title === undefined ? {} : { title: live.value.title }),
                ...(live.value.value === undefined ? {} : { value: live.value.value }),
              }
            : { value: '—' },
      }),
    ),
  );

/**
 * A text with its `{variables}` filled: `{value}` and `{title}` from the face
 * the surface shows, `{name}` and `{name.title}` from its named sources. An
 * unknown one is left empty.
 */
export const fill = (template: string, face: Face, vars: VarFaces): string =>
  template.replace(/\{([\w-]+)(?:\.(title|value))?\}/g, (_, name: string, field?: string) => {
    if (field === undefined && (name === 'value' || name === 'title')) return face[name] ?? '';
    const found = vars[name];
    return (field === 'title' ? found?.title : found?.value) ?? '';
  });

/**
 * How a key or dial looks with what was set on it: its icon, its label and
 * value texts (variables filled) and its colours. Artwork keeps the face's own
 * title and icon, drawn small, so the art stays visible.
 */
export const styled = (look: Look, surface: Tile | Dial | undefined, vars: VarFaces): Look => {
  if (surface === undefined) return look;
  const art = look.face.art !== undefined;
  const { face } = look;
  return {
    ...look,
    face: {
      ...face,
      ...(surface.icon !== undefined && !art ? { icon: surface.icon } : {}),
      ...(surface.label !== undefined && !art ? { title: fill(surface.label, face, vars) } : {}),
      ...(surface.value !== undefined ? { value: fill(surface.value, face, vars) } : {}),
    },
    ...(surface.color === undefined ? {} : { color: surface.color }),
    ...(surface.background === undefined ? {} : { background: surface.background }),
  };
};

/** How long a press of this surface lasts before it is a hold. */
export const holdOf = (surface: Tile | Dial | undefined) =>
  `${surface?.holdMs ?? 500} millis` as const;
