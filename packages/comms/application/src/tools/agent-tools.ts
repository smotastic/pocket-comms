import { defineMcpTool, ToolRefusal, type McpToolDefinition } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { makeIssuePlanet } from '../use-cases/issue-planet.js';
import { makePlanetRegistry } from '../use-cases/planet-registry.js';

// The tools Pocket Comms offers an outside agent's server, such as pocket-bridge, over its MCP
// server (spec 073). One lists the planets that can take an issue; one creates an issue at once,
// without the brainstorm and without approval, as the owner decided. They answer only planet
// names, descriptions and issue links (ADR 0030).

/** How many forges are asked for descriptions at the same time. */
const DESCRIPTION_READS = 4;

const refuse = (message: string) => Effect.fail(new ToolRefusal({ message }));

const Title = Schema.String.check(
  Schema.makeFilter((title: string) => title.trim() !== '' || 'Give the issue a title.'),
).annotate({ description: "The issue's title: one short line." });

export const makeAgentTools = Effect.gen(function* () {
  const forgeOutbound = yield* ForgeOutbound;
  const issuePlanet = yield* makeIssuePlanet;
  const registry = yield* makePlanetRegistry;

  /** The planet's forge repository; a refusal says why there is none. */
  const repositoryOf = (planet: string) =>
    Effect.gen(function* () {
      const { repository, noForge } = yield* issuePlanet(planet).pipe(
        Effect.catchTag('PlanetNotFoundError', () =>
          refuse(`There is no planet ${planet}. Call list_planets for their names.`),
        ),
      );
      if (Option.isNone(repository)) {
        return yield* refuse(
          `${planet} has no forge Pocket Comms can reach. ${noForge ?? ''}`.trim(),
        );
      }
      return repository.value;
    });

  const tools: ReadonlyArray<McpToolDefinition> = [
    defineMcpTool({
      name: 'list_planets',
      description:
        "The owner's planets that can take an issue, each with the short description of its repository. Find the planet an idea belongs to here; when none fits clearly, ask the owner.",
      parameters: Schema.Struct({}),
      readOnly: true,
      run: () =>
        Effect.gen(function* () {
          const planets = yield* registry.planets;
          const listed = yield* Effect.forEach(
            planets,
            (planet) =>
              Effect.gen(function* () {
                const { repository } = yield* issuePlanet(planet.name);
                if (Option.isNone(repository)) return [];
                const description = yield* forgeOutbound
                  .repositoryDescription(repository.value)
                  .pipe(
                    Effect.map(Option.getOrElse(() => '')),
                    Effect.orElseSucceed(() => ''),
                  );
                return [{ name: planet.name, description }];
              }).pipe(Effect.catchTag('PlanetNotFoundError', () => Effect.succeed([]))),
            { concurrency: DESCRIPTION_READS },
          );
          return { output: { planets: listed.flat() } };
        }),
    }),
    defineMcpTool({
      name: 'create_issue',
      description:
        "Creates an issue on a planet's forge at once and answers its number and link. Call list_planets first for the planet's name.",
      parameters: Schema.Struct({
        planet: Schema.String.annotate({
          description: 'The name of a planet, as list_planets names it.',
        }),
        title: Title,
        body: Schema.String.annotate({
          description: "The issue's text in Markdown: the idea, why it matters, what done means.",
        }),
      }),
      run: ({ planet, title, body }) =>
        Effect.gen(function* () {
          const repository = yield* repositoryOf(planet);
          const created = yield* forgeOutbound
            .createIssue(repository, { title: title.trim(), body })
            .pipe(
              Effect.catchTags({
                ForgeNotReachableError: (error) =>
                  refuse(error.reason ?? "The planet's forge cannot be used."),
                ForgeUnavailableError: (error) =>
                  refuse(`The forge cannot be reached: ${error.reason}`),
              }),
            );
          yield* Effect.logInfo('An outside agent created an issue').pipe(
            Effect.annotateLogs({ planet, issue: created.number }),
          );
          return { output: { number: created.number, url: created.url } };
        }),
    }),
  ];
  return tools;
});
