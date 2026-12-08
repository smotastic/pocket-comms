import { InstanceSettingsOutbound } from '@pocket-comms/comms-application';
import { InstanceSettings as Store } from '@pocket-comms/comms-infrastructure';
import type { InstanceSettings } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';

// The settings as the adapters read them while the server runs (ADR 0028): `LiveSettings` for a
// value read at each call, and `reloading` for an adapter that is built from its settings and is
// built again when they change.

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
        let latest = Store.typedSettings(yield* settings.current, home);
        yield* settings.changes.pipe(
          Stream.runForEach((stored) =>
            Effect.sync(() => {
              latest = Store.typedSettings(stored, home);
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
 * through; spreading or listing the members sees the first build. An effect is suspended, a
 * function is called on the current service, and a value is read again. A stream runs on the
 * current build and moves onto each new one (`builds` emits the current build's number, then each
 * new one's), so a stream that runs for the server's life, such as the multiplexer's changes,
 * follows.
 */
const delegate = <S extends object>(
  first: S,
  current: () => S,
  builds: Stream.Stream<number>,
  latest: () => number,
): S =>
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
        // The end of the current build's stream ends the whole stream. An old build's stream
        // may end or fail as its build closes, before the switch interrupts it: then it ends
        // quietly, and the new build's stream follows.
        const end = { ended: true } as const;
        return builds.pipe(
          Stream.switchMap((build) => {
            const now: unknown = Reflect.get(current(), property);
            if (!Stream.isStream(now)) return Stream.die(`${String(property)} is no stream`);
            const stale = () => build !== latest();
            return Stream.concat(
              now,
              Stream.suspend(() => (stale() ? Stream.empty : Stream.succeed(end))),
            ).pipe(
              Stream.catchCause((cause) => (stale() ? Stream.empty : Stream.failCause(cause))),
            );
          }),
          Stream.takeWhile((element: unknown) => element !== end),
        );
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

      let selected = select(Store.typedSettings(yield* settings.current, home));
      const first = yield* buildIn(selected);
      if (Exit.isFailure(first.exit)) return yield* Effect.failCause(first.exit.cause);
      const firstContext = first.exit.value;
      let current = { context: firstContext, scope: first.scope };
      // Counts the builds, so the streams of the delegates move onto a new one.
      const generation = yield* SubscriptionRef.make(0);
      let latestBuild = 0;
      yield* Effect.addFinalizer(() => Scope.close(current.scope, Exit.void));

      yield* settings.changes.pipe(
        Stream.map((stored) => select(Store.typedSettings(stored, home))),
        Stream.filter((next) => JSON.stringify(next) !== JSON.stringify(selected)),
        Stream.runForEach((next) =>
          Effect.gen(function* () {
            const rebuilt = yield* buildIn(next);
            if (Exit.isFailure(rebuilt.exit)) {
              return yield* Effect.logError(
                `The ${name} could not be built with the new settings`,
              ).pipe(Effect.annotateLogs({ cause: String(rebuilt.exit.cause) }));
            }
            // Kept only after a build works, so the same settings saved again try once more.
            selected = next;
            const old = current;
            current = { context: rebuilt.exit.value, scope: rebuilt.scope };
            latestBuild += 1;
            yield* SubscriptionRef.set(generation, latestBuild);
            yield* Scope.close(old.scope, Exit.void);
            yield* Effect.logInfo(`The ${name} use the new settings.`);
            yield* liveSettings.announce(name);
          }),
        ),
        Effect.forkScoped,
      );

      const entries = Array.from(firstContext.mapUnsafe.keys()).map((key): [string, unknown] => [
        key,
        delegate<object>(
          Object(firstContext.mapUnsafe.get(key)),
          () => Object(current.context.mapUnsafe.get(key)),
          SubscriptionRef.changes(generation),
          () => latestBuild,
        ),
      ]);
      return Context.makeUnsafe<ROut>(new Map(entries));
    }),
  );
