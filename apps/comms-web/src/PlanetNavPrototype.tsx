/**
 * PROTOTYPE (issue #181), throwaway: three ways to reach a planet's page from the overview,
 * switchable with `?variant=A|B|C` on `/` and the floating bar at the bottom.
 *
 * A: a row of planet pills under the heading.
 * B: a grid of planet tiles, with counts, above Needs you.
 * C: a Planets list section, one full-width row per planet, below Needs you.
 */
import {
  List,
  Grid,
  ListLinkItem,
  PillLink,
  PillRow,
  SectionHeader,
  Stack,
  Text,
  TileLink,
} from '@smotastic/pocket-design';
import { useEffect, useState } from 'react';
import type { OverviewView } from './comms-client.js';

export const VARIANTS = ['A', 'B', 'C'] as const;
export type Variant = (typeof VARIANTS)[number];
const NAMES: Record<Variant, string> = {
  A: 'Planet pills',
  B: 'Planet tiles',
  C: 'Planets list',
};

const read = (): Variant | undefined => {
  const value = new URLSearchParams(window.location.search).get('variant');
  return VARIANTS.find((variant) => variant === value);
};

/** The variant in the address; none shows the overview as it is now. */
export const useVariant = () => {
  const [variant, setVariant] = useState<Variant | undefined>(read);
  const go = (next: Variant) => {
    const url = new URL(window.location.href);
    url.searchParams.set('variant', next);
    window.history.replaceState(window.history.state, '', url);
    setVariant(next);
  };
  return [variant, go] as const;
};

const href = (planet: string) => `/planets/${encodeURIComponent(planet)}`;

interface Counts {
  readonly name: string;
  readonly agents: number;
  readonly waiting: number;
}

const countsOf = (planets: ReadonlyArray<string>, overview: OverviewView | undefined) =>
  planets.map((name): Counts => {
    const waiting = (overview?.needsYou ?? []).filter((agent) => agent.planet === name).length;
    const others = (overview?.groups ?? [])
      .flatMap((group) => group.agents)
      .filter((agent) => agent.planet === name).length;
    return { name, agents: waiting + others, waiting };
  });

const summary = ({ agents, waiting }: Counts) =>
  [
    agents === 0 ? 'No agents' : `${agents} ${agents === 1 ? 'agent' : 'agents'}`,
    ...(waiting === 0 ? [] : [`${waiting} ${waiting === 1 ? 'needs' : 'need'} you`]),
  ].join(' · ');

interface Props {
  readonly planets: ReadonlyArray<string>;
  readonly overview: OverviewView | undefined;
}

/** A: every planet as a pill under the heading; one tap opens its page. */
export const PlanetPills = ({ planets, overview }: Props) => (
  <PillRow label="Planets">
    {countsOf(planets, overview).map((planet) => (
      <PillLink
        key={planet.name}
        href={href(planet.name)}
        lead={planet.waiting > 0 ? `${planet.waiting} ●` : undefined}
      >
        {planet.name}
      </PillLink>
    ))}
  </PillRow>
);

/** B: every planet as a tile with its counts, two to a row on a phone. */
export const PlanetTiles = ({ planets, overview }: Props) => (
  <section aria-label="Planets">
    <Stack gap="xs">
      <SectionHeader title="Planets" count={planets.length} />
      <Grid columns={{ phone: 2, tablet: 3, desktop: 4 }} gap="sm">
        {countsOf(planets, overview).map((planet) => (
          <TileLink
            key={planet.name}
            href={href(planet.name)}
            title={planet.name}
            figure={planet.agents}
            note={summary(planet)}
            tone={planet.waiting > 0 ? 'primary' : 'default'}
          />
        ))}
      </Grid>
    </Stack>
  </section>
);

/** C: a Planets section with one full-width row per planet. */
export const PlanetRows = ({ planets, overview }: Props) => (
  <section aria-label="Planets">
    <Stack gap="xs">
      <SectionHeader title="Planets" count={planets.length} />
      <List>
        {countsOf(planets, overview).map((planet) => (
          <ListLinkItem key={planet.name} href={href(planet.name)}>
            <Stack gap="xs">
              <Text>{planet.name}</Text>
              <Text size="sm" tone="muted">
                {summary(planet)}
              </Text>
            </Stack>
          </ListLinkItem>
        ))}
      </List>
    </Stack>
  </section>
);

/** The floating bar that cycles the variants; arrow keys cycle too. Prototype only. */
export const PrototypeSwitcher = ({
  variant,
  onChange,
}: {
  readonly variant: Variant | undefined;
  readonly onChange: (variant: Variant) => void;
}) => {
  const index = variant === undefined ? -1 : VARIANTS.indexOf(variant);
  const step = (by: number) =>
    onChange(VARIANTS[(index + by + VARIANTS.length) % VARIANTS.length] ?? 'A');
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable]') != null) return;
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const button = {
    background: 'transparent',
    border: 0,
    color: 'inherit',
    font: 'inherit',
    fontSize: 20,
    padding: '4px 12px',
    cursor: 'pointer',
  } as const;
  return (
    <div
      role="toolbar"
      aria-label="Prototype variants"
      style={{
        position: 'fixed',
        bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '6px 8px',
        borderRadius: 999,
        background: '#111',
        color: '#ff0',
        boxShadow: '0 4px 16px rgba(0,0,0,.5)',
        font: '600 14px system-ui',
      }}
    >
      <button type="button" style={button} aria-label="Previous variant" onClick={() => step(-1)}>
        ‹
      </button>
      <span>{variant === undefined ? 'Now (no variant)' : `${variant} (${NAMES[variant]})`}</span>
      <button type="button" style={button} aria-label="Next variant" onClick={() => step(1)}>
        ›
      </button>
    </div>
  );
};
