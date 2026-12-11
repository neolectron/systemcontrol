import { Context, Effect, Layer, PubSub, Schema, Stream } from 'effect';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { same, SurfaceNode, type SurfaceChange } from '../surfaces/Surface.ts';

interface Element {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: Array<Node>;
  parent: Element | undefined;
  events:
    | { readonly handlers: Record<string, unknown>; readonly dispatch: Renderer.Dispatch }
    | undefined;
}
// oxlint-disable-next-line systemcontrol/schema-data -- a mutable node of the in-memory tree, not data that crosses a boundary.
interface Text {
  text: string;
  parent: Element | undefined;
}
type Node = Element | Text;

const isElement = (node: Node): node is Element => 'tag' in node;

/** The attribute that marks an element as a drawable surface: `key:<index>` or `lcd:<x>:<width>`. */
export const surface = 'data-surface';

/** A surface drawn anew: the element tree the painter rasterises and the Studio rebuilds. */
export const Frame = Schema.Struct({
  surface: Schema.String,
  node: SurfaceNode,
});
export type Frame = typeof Frame.Type;

const toSurface = (node: Node): SurfaceNode =>
  isElement(node)
    ? { tag: node.tag, attrs: { ...node.attrs }, children: node.children.map(toSurface) }
    : node.text;

const detach = (node: Node) => {
  const parent = node.parent;
  if (!parent) return;
  parent.children.splice(parent.children.indexOf(node), 1);
  node.parent = undefined;
};

/** The surface a node draws on: itself or its nearest ancestor marked as one. */
const surfaceOf = (node: Node): Element | undefined => {
  for (let at = isElement(node) ? node : node.parent; at; at = at.parent)
    if (at.attrs[surface] !== undefined) return at;
  return undefined;
};

/**
 * An effect/ui host without a screen of its own. It keeps the tree in memory.
 * The renderer tells it exactly which nodes it changes, so each change marks
 * the surface it lands on, and after every flush the host publishes just the
 * surfaces that changed, as one batch, for a painter to rasterise. Hardware
 * input is fired at a surface element like a click in a browser: the
 * innermost handler wins.
 */
export class DeckHost extends Context.Service<
  DeckHost,
  {
    readonly root: unknown;
    /** The surfaces that changed in each flush, together. */
    readonly frames: Stream.Stream<ReadonlyArray<Frame>>;
    /** Every surface as drawn now, for a full redraw after a replug. */
    readonly current: Effect.Effect<ReadonlyArray<Frame>>;
    /** Every surface now, then each one drawn or removed: what a mirror of the deck needs. */
    readonly watch: Stream.Stream<SurfaceChange>;
    /** The surfaces drawn now, such as `key:3`, `knob:1` or `screen:0:4` (a screen region from segment 0, 4 wide). */
    readonly names: () => ReadonlyArray<string>;
    /** Fires `event` at a surface; false when nothing handles it. */
    readonly fire: (surface: string, event: string, payload?: unknown) => boolean;
  }
>()('@systemcontrol/streamdeck/DeckHost') {
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      const changes = yield* PubSub.unbounded<ReadonlyArray<Frame>>();
      const mirrored = yield* PubSub.unbounded<SurfaceChange>();
      const root: Element = {
        tag: 'deck',
        attrs: {},
        children: [],
        parent: undefined,
        events: undefined,
      };
      /** Each surface as last drawn, and the element that drew it. */
      const drawn = new Map<string, { readonly frame: Frame; element: Element }>();
      /** Surfaces a change landed on since the last flush. */
      const dirty = new Set<Element>();
      const touch = (node: Node) => {
        const at = surfaceOf(node);
        if (at) dirty.add(at);
      };
      const surfaces = (node: Node, found: Array<Element> = []): Array<Element> => {
        if (isElement(node)) {
          if (node.attrs[surface] !== undefined) found.push(node);
          else for (const child of node.children) surfaces(child, found);
        }
        return found;
      };
      const commit = () => {
        const present = new Set<string>();
        const batch: Array<Frame> = [];
        for (const element of surfaces(root)) {
          const name = element.attrs[surface] as string;
          present.add(name);
          const before = drawn.get(name);
          // Untouched since it was drawn: nothing to build, nothing to compare.
          if (before?.element === element && !dirty.has(element)) continue;
          const node = toSurface(element);
          // Touched, but back as it was (a value that went and came back in one flush).
          if (before && same(before.frame.node, node)) {
            before.element = element;
            continue;
          }
          const frame = { surface: name, node };
          drawn.set(name, { frame, element });
          batch.push(frame);
          PubSub.publishUnsafe(mirrored, { _tag: 'Drawn', surface: name, node });
        }
        dirty.clear();
        for (const name of drawn.keys())
          if (!present.has(name)) {
            drawn.delete(name);
            PubSub.publishUnsafe(mirrored, { _tag: 'Removed', surface: name });
          }
        if (batch.length > 0) PubSub.publishUnsafe(changes, batch);
      };
      const host: Renderer.Host<Node> = {
        createElement: (tag) => ({
          tag,
          attrs: {},
          children: [],
          parent: undefined,
          events: undefined,
        }),
        createText: (text) => ({ text, parent: undefined }),
        setText: (node, text) => {
          (node as Text).text = text;
          touch(node);
        },
        setAttr: (node, name, value) => {
          const element = node as Element;
          if (value === undefined) delete element.attrs[name];
          else element.attrs[name] = value;
          touch(element);
        },
        setProp: () => {},
        insertBefore: (parent, node, ref) => {
          const into = parent as Element;
          if (node.parent) touch(node.parent);
          detach(node);
          const index = ref === undefined ? -1 : into.children.indexOf(ref);
          into.children.splice(index < 0 ? into.children.length : index, 0, node);
          node.parent = into;
          touch(into);
        },
        remove: (node) => {
          if (node.parent) touch(node.parent);
          detach(node);
        },
        parentOf: (node) => node.parent,
        nextOf: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1],
        setEvents: (node, handlers, dispatch) => {
          (node as Element).events = { handlers, dispatch };
        },
        elements: 'any',
        controlled: new Set(),
        runsMounts: false,
        commit,
      };
      const find = (name: string) =>
        surfaces(root).find((element) => element.attrs[surface] === name);
      const service: DeckHost['Service'] = {
        root,
        frames: Stream.fromPubSub(changes),
        current: Effect.sync(() => [...drawn.values()].map(({ frame }) => frame)),
        // Subscribed before the snapshot is read, so no change falls between them.
        watch: Stream.unwrap(
          Effect.map(PubSub.subscribe(mirrored), (subscription) =>
            Stream.concat(
              Stream.fromIterable(
                [...drawn.values()].map(({ frame }): SurfaceChange => ({
                  _tag: 'Drawn',
                  surface: frame.surface,
                  node: frame.node,
                })),
              ),
              Stream.fromSubscription(subscription),
            ),
          ),
        ),
        names: () => [...drawn.keys()],
        fire: (name, event, payload = {}) => {
          for (let at: Element | undefined = find(name); at; at = at.parent) {
            const handler = at.events?.handlers[event];
            if (at.events && handler !== undefined)
              return at.events.dispatch(event, handler as never, payload);
          }
          return false;
        },
      };
      return Layer.mergeAll(
        Layer.succeed(DeckHost, service),
        Renderer.layer(host),
        // Server-side stand-ins for the browser operations `Html` components may request.
        Layer.succeed(Html.Host, {
          focus: () => {},
          blur: () => {},
          scrollIntoView: () => {},
          measure: () => ({
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
          }),
          select: () => {},
          requestSubmit: () => false,
          showPicker: () => false,
        }),
      );
    }),
  );
}
