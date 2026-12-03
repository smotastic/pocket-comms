/**
 * PROTOTYPE (issue #181), throwaway: three ways to reach a planet's page without changing the
 * overview, switchable with `?variant=D|E|F` and the floating bar at the bottom. A–C (on the
 * overview) were rejected; they are in the first commit of this branch.
 *
 * D: in the Planets sheet, an arrow link beside every planet opens its page in one tap.
 * E: the app bar's Planets action opens a Planets page; every planet is a row that opens its page.
 * F: in the Planets sheet, an opened planet starts with a large "Open the planet page" button.
 */
import {
  AppBar,
  IconButton,
  IconLinkButton,
  Link,
  List,
  ListLinkItem,
  Page,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import type { CommsClient, OverviewView } from './comms-client.js';
import { overviewQuery, planetsQuery } from './comms-queries.js';

export const VARIANTS = ['D', 'E', 'F'] as const;
export type Variant = (typeof VARIANTS)[number];
const NAMES: Record<Variant, string> = {
  D: 'Sheet: arrow link per planet',
  E: 'Planets page',
  F: 'Sheet: big page button',
};

const read = (): Variant | undefined => {
  const value = new URLSearchParams(window.location.search).get('variant');
  return VARIANTS.find((variant) => variant === value);
};

/** The variant in the address; none shows the app as it is now. */
export const useVariant = () => {
  const [variant, setVariant] = useState<Variant | undefined>(read);
  const go = (next: Variant) => {
    const path = next === 'E' ? '/planets' : '/';
    if (window.location.pathname !== path) {
      window.location.assign(`${path}?variant=${next}`);
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('variant', next);
    window.history.replaceState(window.history.state, '', url);
    setVariant(next);
  };
  return [variant, go] as const;
};

/** Whether the prototype runs this variant now. */
export const isVariant = (variant: Variant) => read() === variant;

export const planetHref = (planet: string) => `/planets/${encodeURIComponent(planet)}`;

const summary = (planet: string, overview: OverviewView | undefined) => {
  const waiting = (overview?.needsYou ?? []).filter((agent) => agent.planet === planet).length;
  const agents =
    waiting +
    (overview?.groups ?? [])
      .flatMap((group) => group.agents)
      .filter((agent) => agent.planet === planet).length;
  return [
    agents === 0 ? 'No agents' : `${agents} ${agents === 1 ? 'agent' : 'agents'}`,
    ...(waiting === 0 ? [] : [`${waiting} ${waiting === 1 ? 'needs' : 'need'} you`]),
  ].join(' · ');
};

/** D: a planet's entry in the sheet with an arrow link to its page beside it. */
export const WithPageLink = ({
  planet,
  children,
}: {
  readonly planet: string;
  readonly children: ReactNode;
}) => (
  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
    <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    <div style={{ paddingTop: 6 }}>
      <IconLinkButton
        icon="arrow-right"
        label={`Open the page of ${planet}`}
        href={planetHref(planet)}
      />
    </div>
  </div>
);

/** E: `/planets?variant=E`, every planet as a row that opens its page. */
export const PlanetsPagePrototype = ({ client }: { readonly client: CommsClient }) => {
  const planets = useQuery(planetsQuery(client));
  const overview = useQuery(overviewQuery(client));
  const [variant, setVariant] = useVariant();
  return (
    <>
      <AppBar
        title="Planets"
        start={
          <IconButton
            icon="back"
            label="Back"
            onClick={() => window.location.assign('/?variant=E')}
          />
        }
      />
      <Page>
        <Stack gap="md">
          <Link href="/activity">Activity</Link>
          {planets.data === undefined ? (
            <Text tone="muted">Loading the planets…</Text>
          ) : (
            <List aria-label="Planets">
              {planets.data.map(({ name }) => (
                <ListLinkItem key={name} href={planetHref(name)}>
                  <Stack gap="xs">
                    <Text>{name}</Text>
                    <Text size="sm" tone="muted">
                      {summary(name, overview.data)}
                    </Text>
                  </Stack>
                </ListLinkItem>
              ))}
            </List>
          )}
          <Text size="sm" tone="muted">
            Other repositories and notifications would sit here too, as in the sheet today.
          </Text>
        </Stack>
      </Page>
      <PrototypeSwitcher variant={variant} onChange={setVariant} />
    </>
  );
};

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
    onChange(VARIANTS[(index + by + VARIANTS.length) % VARIANTS.length] ?? 'D');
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
        zIndex: 10000,
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '6px 8px',
        borderRadius: 999,
        background: '#111',
        color: '#ff0',
        boxShadow: '0 4px 16px rgba(0,0,0,.5)',
        font: '600 14px system-ui',
        whiteSpace: 'nowrap',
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
