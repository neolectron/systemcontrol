import { Context, Effect, Layer, Schema } from 'effect';
import { Command, type CommandError } from '../process/command.ts';

/** A mounted disk and how full it is. */
export const Disk = Schema.Struct({
  mount: Schema.String,
  device: Schema.String,
  fstype: Schema.String,
  totalBytes: Schema.Number,
  usedBytes: Schema.Number,
});
export type Disk = typeof Disk.Type;

/** Filesystems that hold no files of their own to fill. */
const virtual = new Set(['squashfs', 'iso9660', 'overlay', 'tmpfs', 'devtmpfs']);

/**
 * The disks in `df -B1 --output=source,fstype,size,used,target`: real
 * devices only, each once (a bind mount, such as /nix/store, is the same
 * disk as its source), under the shortest path it is mounted at.
 */
export const parseDf = (text: string): ReadonlyArray<Disk> => {
  const disks = text
    .split('\n')
    .slice(1)
    .flatMap((line): ReadonlyArray<Disk> => {
      const match = /^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line.trim());
      if (match === null) return [];
      const [, device = '', fstype = '', size = '0', used = '0', mount = ''] = match;
      return device.startsWith('/dev/') && !virtual.has(fstype) && Number(size) > 0
        ? [{ device, fstype, mount, totalBytes: Number(size), usedBytes: Number(used) }]
        : [];
    })
    .toSorted((a, b) => a.mount.length - b.mount.length);
  return disks.filter(
    (disk, index) => disks.findIndex((other) => other.device === disk.device) === index,
  );
};

/** The disks mounted now, through `df`. */
export class Disks extends Context.Service<
  Disks,
  { readonly list: Effect.Effect<ReadonlyArray<Disk>, CommandError> }
>()('@systemcontrol/linux/monitor/Disks') {
  static readonly layerWithoutCommand = Layer.effect(
    Disks,
    Effect.gen(function* () {
      const command = yield* Command;
      return Disks.of({
        list: command
          .run('df', ['-B1', '--output=source,fstype,size,used,target'])
          .pipe(Effect.map(parseDf)),
      });
    }),
  );
  static readonly layer = Disks.layerWithoutCommand.pipe(Layer.provide(Command.layer));
}
