import {
  IconButton,
  List,
  ListLinkItem,
  Sheet,
  SheetHeader,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CommsClient } from './comms-client.js';
import { missionsQuery, todosQuery } from './comms-queries.js';

// The overview's menu (spec 053): one button at the start of its app bar that opens a drawer
// with the places one tap further away than Brainstorm and Planets.

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** The Menu button's name, with the new missions it counts. */
export const menuLabel = (newMissions: number) =>
  newMissions === 0
    ? 'Menu'
    : `Menu, ${String(newMissions)} new ${plural(newMissions, 'mission', 'missions')}`;

const missionsWords = (count: number) => (count === 0 ? 'No new missions' : `${String(count)} new`);

const todosWords = (count: number) =>
  count === 0 ? 'No open to-dos' : `${String(count)} ${plural(count, 'open to-do', 'open to-dos')}`;

/**
 * One place of the drawer: its name, and a muted line under it when there is one. Opening it
 * leaves the overview, which closes the drawer with it.
 */
const Place = ({
  href,
  name,
  detail,
}: {
  readonly href: string;
  readonly name: string;
  readonly detail?: string | undefined;
}) => (
  <ListLinkItem href={href}>
    <Stack gap="xs">
      <Text>{name}</Text>
      {detail === undefined ? null : (
        <Text size="sm" tone="muted">
          {detail}
        </Text>
      )}
    </Stack>
  </ListLinkItem>
);

/** The Menu button and its drawer: Mission Control, Memory core, Logbook and Settings. */
export const MenuDrawer = ({ client }: { readonly client: CommsClient }) => {
  const [open, setOpen] = useState(false);
  const newMissions = useQuery(missionsQuery(client)).data?.newCount ?? 0;
  const todos = useQuery(todosQuery(client)).data;
  const close = () => setOpen(false);
  return (
    <>
      <IconButton
        icon="menu"
        label={menuLabel(newMissions)}
        count={newMissions}
        onClick={() => setOpen(true)}
      />
      <Sheet
        open={open}
        side="start"
        label="Menu"
        bodyLabel="Places"
        onClose={close}
        header={
          <SheetHeader title="pocket-comms">
            <IconButton icon="close" label="Close the menu" onClick={close} />
          </SheetHeader>
        }
      >
        {open ? (
          <List aria-label="Places">
            <Place href="/missions" name="Mission Control" detail={missionsWords(newMissions)} />
            <Place
              href="/memory"
              name="Memory core"
              detail={todos?.configured === true ? todosWords(todos.todos.length) : undefined}
            />
            <Place href="/logbook" name="Logbook" />
            <Place href="/settings" name="Settings" />
          </List>
        ) : null}
      </Sheet>
    </>
  );
};
