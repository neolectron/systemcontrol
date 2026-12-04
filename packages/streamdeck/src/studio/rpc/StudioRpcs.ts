import {
  Activity,
  InvocationError,
  Live,
  PluginInfo,
} from '@systemcontrol/core/registry/Registry.ts';
import { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { LiveFace, Snapshot } from '../../surfaces/DeckBackend.ts';
import { SurfaceChange } from '../../surfaces/Surface.ts';
import { Input } from '../../device/Device.ts';
import { Profile } from '../../profile/Profile.ts';

export class SaveFailed extends Schema.TaggedError<SaveFailed>()('SaveFailed', {
  message: Schema.String,
}) {}

/**
 * The Studio's link to the engine, over one websocket. The live deck mirrors
 * the engine's surfaces and sends input shaped like the device's; the editor
 * adds faces for its previews, the catalogue, saving and the activity log.
 */
export class StudioRpcs extends RpcGroup.make(
  Rpc.make('Snapshot', { success: Snapshot, stream: true }),
  Rpc.make('Surfaces', { success: SurfaceChange, stream: true }),
  Rpc.make('Preset', {
    payload: { id: Schema.String, config: Schema.Json, dials: Schema.optional(Schema.Int) },
    success: Resolved,
    error: InvocationError,
  }),
  Rpc.make('DeckStyle', { success: Schema.String, stream: true }),
  Rpc.make('Input', { payload: { input: Input } }),
  Rpc.make('Face', {
    payload: { operation: Schema.String, input: Schema.Json },
    success: LiveFace,
    stream: true,
  }),
  Rpc.make('Watch', {
    payload: { id: Schema.String, input: Schema.Json },
    success: Live(Schema.Json),
    error: InvocationError,
    stream: true,
  }),
  Rpc.make('Invoke', {
    payload: { action: Schema.String, input: Schema.Json },
    success: Schema.Json,
    error: InvocationError,
  }),
  Rpc.make('Catalogue', { success: Schema.Array(PluginInfo), stream: true }),
  Rpc.make('SaveProfile', { payload: { profile: Profile }, error: SaveFailed }),
  Rpc.make('Activity', { success: Schema.Array(Activity), stream: true }),
) {}
