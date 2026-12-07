import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '@pocket-comms/comms-application';
import { instanceSettingsOf, type InstanceSettings } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Redacted from 'effect/Redacted';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';

// The settings as the adapters read them while the server runs (ADR 0028): `LiveSettings` for a
// value read at each call, and `reloading` for an adapter that is built from its settings and is
// built again when they change.

/** The typed settings of the kept ones, with the defaults below `home`. */
export const typedSettings = (stored: StoredInstanceSettings, home: string): InstanceSettings =>
  instanceSettingsOf(
    stored.values,
    Object.fromEntries(
      Object.entries(stored.secrets).map(([name, value]) => [name, Redacted.value(value)]),
    ),
    home,
  );

/**
 * The current settings, read without an effect, such as a folder at each call; and the names of
 * the adapter groups `reloading` has built again, so a use case can follow them.
 */
export class LiveSettings extends Context.Service<
  LiveSettings,
  {
    readonly current: () => InstanceSettings;
    readonly rebuilt: Stream.Stream<string>;
    readonly announce: (name: string) => Effect.Effect<void>;
  }
>()('comms/infrastructure/LiveSettings') {
  static readonly layer = (home: string) =>
    Layer.effect(
      LiveSettings,
      Effect.gen(function* () {
        const settings = yield* InstanceSettingsOutbound;
        const rebuilds = yield* PubSub.unbounded<string>();
        let latest = typedSettings(yield* settings.current, home);
        yield* settings.changes.pipe(
          Stream.runForEach((stored) =>
            Effect.sync(() => {
              latest = typedSettings(stored, home);
            }),
          ),
          Effect.forkScoped,
        );
        return LiveSettings.of({
          current: () => latest,
          rebuilt: Stream.fromPubSub(rebuilds),
          announce: (name) => PubSub.publish(rebuilds, name).pipe(Effect.asVoid),
        });
      }),
    );
}

/**
 * Each member of `service` read from the current one at the time of use. A consumer must read a
 * member at each use: a member it keeps from the layer's build keeps that build. Only reads go
 * through; spreading or listing the members sees the first build. an effect or a stream
 * is suspended, a function is called on the current service, and a value is read again.
 */
const delegate = <S extends object>(first: S, current: () => S): S =>
  new Proxy(first, {
    get: (_target, property) => {
      const member: unknown = Reflect.get(current(), property);
      if (Effect.isEffect(member)) {
        return Effect.suspend(() => {
          const now: unknown = Reflect.get(current(), property);
          return Effect.isEffect(now) ? now : Effect.die(`${String(property)} is no effect`);
        });
      }
      if (Stream.isStream(member)) {
        return Stream.suspend(() => {
          const now: unknown = Reflect.get(current(), property);
          return Stream.isStream(now) ? now : Stream.die(`${String(property)} is no stream`);
        });
      }
      if (typeof member === 'function') {
        return (...args: ReadonlyArray<unknown>): unknown => {
          const now: unknown = Reflect.get(current(), property);
          return typeof now === 'function' ? Reflect.apply(now, current(), args) : undefined;
        };
      }
      return member;
    },
  });

export interface ReloadingOptions<A, ROut, E, RIn> {
  /** For the log: which adapters these are. */
  readonly name: string;
  /** The settings the adapters are built from; a change of them builds the adapters again. */
  readonly select: (settings: InstanceSettings) => A;
  readonly build: (selected: A) => Layer.Layer<ROut, E, RIn>;
  /** The home folder for the settings' defaults. */
  readonly home?: string;
}

/**
 * The adapters of `build`, built from the current settings and built again when the selected
 * settings change. Callers keep the same services: each member reads the newest build. A new
 * build that fails keeps the old one and logs why; the old build is closed after a new one is up.
 */
export const reloading = <A, ROut, E, RIn>({
  name,
  select,
  build,
  home = '',
}: ReloadingOptions<A, ROut, E, RIn>): Layer.Layer<
  ROut,
  E,
  RIn | InstanceSettingsOutbound | LiveSettings
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const settings = yield* InstanceSettingsOutbound;
      const liveSettings = yield* LiveSettings;
      const outer = yield* Effect.context<RIn>();
      const buildIn = (selected: A) =>
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const exit = yield* Layer.buildWithScope(build(selected), scope).pipe(
            Effect.provideContext(outer),
            Effect.exit,
          );
          if (Exit.isFailure(exit)) yield* Scope.close(scope, exit);
          return { exit, scope };
        });

      let selected = select(typedSettings(yield* settings.current, home));
      const first = yield* buildIn(selected);
      if (Exit.isFailure(first.exit)) return yield* Effect.failCause(first.exit.cause);
      const firstContext = first.exit.value;
      let current = { context: firstContext, scope: first.scope };
      yield* Effect.addFinalizer(() => Scope.close(current.scope, Exit.void));

      yield* settings.changes.pipe(
        Stream.map((stored) => select(typedSettings(stored, home))),
        Stream.filter((next) => JSON.stringify(next) !== JSON.stringify(selected)),
        Stream.runForEach((next) =>
          Effect.gen(function* () {
            selected = next;
            const rebuilt = yield* buildIn(next);
            if (Exit.isFailure(rebuilt.exit)) {
              return yield* Effect.logError(
                `The ${name} could not be built with the new settings`,
              ).pipe(Effect.annotateLogs({ cause: String(rebuilt.exit.cause) }));
            }
            const old = current;
            current = { context: rebuilt.exit.value, scope: rebuilt.scope };
            yield* Scope.close(old.scope, Exit.void);
            yield* Effect.logInfo(`The ${name} use the new settings.`);
            yield* liveSettings.announce(name);
          }),
        ),
        Effect.forkScoped,
      );

      const entries = Array.from(firstContext.mapUnsafe.keys()).map((key): [string, unknown] => [
        key,
        delegate<object>(Object(firstContext.mapUnsafe.get(key)), () =>
          Object(current.context.mapUnsafe.get(key)),
        ),
      ]);
      return Context.makeUnsafe<ROut>(new Map(entries));
    }),
  );
