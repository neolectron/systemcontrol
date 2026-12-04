import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Context, Effect, Layer, Stream } from 'effect';

/** Builds a plugin Layer whose dependencies are already provided, and returns the Registry it registered with. */
export const registryOf = <E>(plugin: Layer.Layer<never, E, Registry>) =>
  Effect.map(Layer.build(plugin.pipe(Layer.provideMerge(Registry.layer))), Context.get(Registry));

/** The first `count` states of a stream, e.g. a watched source or a face. */
export const first = <A, E>(stream: Stream.Stream<A, E>, count = 1) =>
  Effect.map(Stream.runCollect(Stream.take(stream, count)), (values) => [...values]);

export const ready = <A>(value: A) => ({ _tag: 'Ready' as const, value });
