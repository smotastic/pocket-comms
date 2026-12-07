import { describe, expect, it } from '@effect/vitest';
import { InstanceSettingsOutbound } from '@pocket-comms/comms-application';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstanceSettings } from '@pocket-comms/comms-infrastructure';
import { LiveSettings, reloading } from './live-settings.js';

class Greeter extends Context.Service<
  Greeter,
  {
    readonly name: Effect.Effect<string>;
    readonly greet: (who: string) => Effect.Effect<string>;
    readonly names: Stream.Stream<string>;
    readonly label: string;
  }
>()('test/Greeter') {}

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-live-')), 'settings');

const greeterLayer = (builds: Array<string>, closed: Array<string>) =>
  reloading({
    name: 'greeter',
    select: (settings) => settings.speechModel ?? 'none',
    build: (model) =>
      model === 'broken'
        ? Layer.effect(Greeter, Effect.die('cannot build'))
        : Layer.effect(
            Greeter,
            Effect.acquireRelease(
              Effect.sync(() => {
                builds.push(model);
                return Greeter.of({
                  name: Effect.succeed(model),
                  greet: (who) => Effect.succeed(`${model} greets ${who}`),
                  names: Stream.make(model),
                  label: model,
                });
              }),
              () => Effect.sync(() => closed.push(model)),
            ),
          ),
  });

const setup = (builds: Array<string>, closed: Array<string>) =>
  greeterLayer(builds, closed).pipe(
    Layer.provideMerge(LiveSettings.layer('/home/me')),
    Layer.provideMerge(InstanceSettings.layerFile({ folder: folder() })),
  );

/** Waits until the change stream has rebuilt the group. */
const settle = Effect.repeat(Effect.yieldNow, { times: 20 });

describe('reloading', () => {
  it.effect('rebuilds the group when its settings change, and every kind of member follows', () => {
    const builds: Array<string> = [];
    const closed: Array<string> = [];
    return Effect.gen(function* () {
      const greeter = yield* Greeter;
      const settings = yield* InstanceSettingsOutbound;
      expect(yield* greeter.name).toBe('none');

      const rebuilt = yield* (yield* LiveSettings).rebuilt.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      yield* settings.save({ values: { speechModel: 'whisper' } });
      yield* settle;
      expect(yield* Fiber.join(rebuilt)).toEqual(['greeter']);
      expect(yield* greeter.name).toBe('whisper');
      expect(yield* greeter.greet('you')).toBe('whisper greets you');
      expect(yield* Stream.runCollect(greeter.names)).toEqual(['whisper']);
      expect(greeter.label).toBe('whisper');
      expect(closed).toEqual(['none']);

      yield* settings.save({ values: { port: '4500' } });
      yield* settle;
      expect(builds).toEqual(['none', 'whisper']);
      expect((yield* LiveSettings).current().port).toBe(4500);
    }).pipe(Effect.provide(setup(builds, closed)));
  });

  it.effect('keeps the old group when a new build fails', () => {
    const builds: Array<string> = [];
    const closed: Array<string> = [];
    return Effect.gen(function* () {
      const greeter = yield* Greeter;
      const settings = yield* InstanceSettingsOutbound;
      yield* settings.save({ values: { speechModel: 'broken' } });
      yield* settle;
      expect(yield* greeter.name).toBe('none');
      expect(closed).toEqual([]);
    }).pipe(Effect.provide(setup(builds, closed)));
  });
});
