import { Activity, InvocationError, Live, PluginInfo } from '@systemcontrol/core/Registry.ts';
import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { LiveFace, LivePanel, Snapshot } from '../deck/DeckBackend.ts';
import { TextLine } from '../ui/Text.ts';
import { Knob } from '../deck/DeckState.ts';
import { Profile } from '../deck/Profile.ts';

export class SaveFailed extends Schema.TaggedError<SaveFailed>()('SaveFailed', {
  message: Schema.String,
}) {}

/**
 * The Studio's link to the engine, over one websocket. The deck preview
 * uses Snapshot, Face and Invoke, exactly what the device's view uses on the
 * server; the editor adds the catalogue, saving and the activity log.
 */
export class StudioRpcs extends RpcGroup.make(
  Rpc.make('Snapshot', { success: Snapshot, stream: true }),
  Rpc.make('Knobs', { success: Schema.Array(Knob), stream: true }),
  Rpc.make('Face', {
    payload: { operation: Schema.String, input: Schema.Json },
    success: LiveFace,
    stream: true,
  }),
  Rpc.make('TextWidths', {
    payload: { lines: Schema.Array(TextLine) },
    success: Schema.Array(Schema.Number),
  }),
  Rpc.make('Panel', {
    payload: { operation: Schema.String, input: Schema.Json },
    success: LivePanel,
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
