import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const open = () => {
  const fake = fakeClient();
  renderApp({ client: fake.client, path: '/settings' });
  return fake;
};

describe("Settings' instance settings", () => {
  it('shows each group with its values and defaults, and a secret only by its status', async () => {
    open();

    const voice = await screen.findByRole('form', { name: 'Voice settings' });
    expect(within(voice).getByLabelText('Speech URL')).toHaveProperty(
      'value',
      'http://localhost:3000',
    );
    const access = screen.getByRole('form', { name: 'Access settings' });
    expect(within(access).getByLabelText(/^Port/u)).toHaveProperty('placeholder', '4410');
    expect(screen.getByText('API key: Set')).toBeDefined();
    expect(screen.queryByText('Restart')).toBeNull();
  });

  it('sends only the changed settings, an emptied one as removed', async () => {
    const fake = open();
    const user = userEvent.setup();
    const voice = await screen.findByRole('form', { name: 'Voice settings' });

    await user.clear(within(voice).getByLabelText('Speech URL'));
    await user.click(within(voice).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.calls.changedInstanceSettings).toEqual([{ values: { speechUrl: null } }]),
    );
  });

  it('says that a save worked, and the form keeps the saved value', async () => {
    const fake = open();
    const user = userEvent.setup();
    const machine = await screen.findByRole('form', { name: 'The machine settings' });

    await user.click(within(machine).getByRole('radio', { name: 'hc' }));
    await user.click(within(machine).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.calls.changedInstanceSettings).toEqual([{ values: { multiplexer: 'hc' } }]),
    );
    expect(await screen.findByText('Saved')).toBeDefined();
    const saved = screen.getByRole('form', { name: 'The machine settings' });
    expect(within(saved).getByRole('radio', { name: 'hc' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.queryByText('Restart')).toBeNull();
  });

  it('says beside the form when a saved setting needs a restart', async () => {
    open();
    const user = userEvent.setup();
    const access = await screen.findByRole('form', { name: 'Access settings' });

    await user.type(within(access).getByLabelText(/^Port/u), '4500');
    await user.click(within(access).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved. Takes effect after a restart.')).toBeDefined();
  });

  it('says that a replaced secret was saved', async () => {
    open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Replace the API key' }));
    await user.type(screen.getByLabelText('New API key'), 'new-token');
    await user.click(
      within(screen.getByRole('form', { name: 'Replace the API key' })).getByRole('button', {
        name: 'Save',
      }),
    );

    expect(await screen.findByText('Saved')).toBeDefined();
  });

  it('replaces and removes a secret without ever showing it', async () => {
    const fake = open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Replace the API key' }));
    await user.type(screen.getByLabelText('New API key'), 'new-token');
    await user.click(
      within(screen.getByRole('form', { name: 'Replace the API key' })).getByRole('button', {
        name: 'Save',
      }),
    );
    await waitFor(() =>
      expect(fake.calls.changedInstanceSettings).toEqual([
        { secrets: { brainstormApiKey: 'new-token' } },
      ]),
    );
    expect(screen.queryByText('new-token')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove the API key' }));
    await screen.findByText('API key: Not set');
  });

  it('asks for a restart after a setting that needs one, and restarts', async () => {
    const fake = open();
    const user = userEvent.setup();
    const access = await screen.findByRole('form', { name: 'Access settings' });

    await user.type(within(access).getByLabelText(/^Port/u), '4500');
    await user.click(within(access).getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Restart' }));

    await waitFor(() => expect(fake.calls.restarts).toBe(1));
    expect(await screen.findByText('Restarting… the app reconnects by itself.')).toBeDefined();
  });

  it('shows why a change was refused, with the setting it names', async () => {
    const fake = open();
    fake.state.changeInstanceSettingsFailure = new RequestError('Invalid', 422, [
      { field: 'port', message: 'Give a port number from 1 to 65535.' },
    ]);
    const user = userEvent.setup();
    const access = await screen.findByRole('form', { name: 'Access settings' });

    await user.type(within(access).getByLabelText(/^Port/u), 'abc');
    await user.click(within(access).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Port: Give a port number from 1 to 65535.')).toBeDefined();
  });

  it("lists the mission bot's token per forge host, and replaces and removes one", async () => {
    const fake = open();
    const user = userEvent.setup();

    expect(await screen.findByText('Mission bot token for localhost: Set')).toBeDefined();
    expect(screen.getByText('Mission bot token for github.com: Not set')).toBeDefined();

    await user.click(
      screen.getByRole('button', { name: 'Replace the mission bot token for github.com' }),
    );
    await user.type(screen.getByLabelText('New mission bot token for github.com'), 'gh-bot');
    await user.click(
      within(
        screen.getByRole('form', { name: 'Replace the mission bot token for github.com' }),
      ).getByRole('button', { name: 'Save' }),
    );
    await waitFor(() => expect(fake.calls.replacedBotTokens).toEqual([['github.com', 'gh-bot']]));
    expect(await screen.findByText('Mission bot token for github.com: Set')).toBeDefined();
    expect(screen.queryByText('gh-bot')).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Remove the mission bot token for localhost' }),
    );
    await waitFor(() => expect(fake.calls.removedBotTokens).toEqual(['localhost']));
  });

  it('shows the home listener and makes a buddy token shown once, then revokes one (spec 070)', async () => {
    const fake = open();
    const user = userEvent.setup();

    expect(
      await screen.findByText('Home listener: port 4431 on every address of this machine'),
    ).toBeDefined();
    expect(screen.getByText('Certificate fingerprint: AB:CD:EF')).toBeDefined();
    expect(screen.getByText('Buddy token m5-stopwatch: Set')).toBeDefined();

    await user.type(screen.getByLabelText('Name of the new buddy token'), 'm5-desk');
    await user.click(screen.getByRole('button', { name: 'Make a buddy token' }));
    await waitFor(() => expect(fake.calls.madeBuddyTokens).toEqual(['m5-desk']));
    expect(
      ((await screen.findByLabelText('Buddy token m5-desk, shown once')) as HTMLInputElement).value,
    ).toBe('new-buddy-secret');
    expect(await screen.findByText('Buddy token m5-desk: Set')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Revoke the buddy token m5-stopwatch' }));
    await waitFor(() => expect(fake.calls.revokedBuddyTokens).toEqual(['m5-stopwatch']));
    await waitFor(() => expect(screen.queryByText('Buddy token m5-stopwatch: Set')).toBeNull());
  });

  it('makes a tool token shown once, then revokes one', async () => {
    const fake = open();
    const user = userEvent.setup();

    expect(await screen.findByText('Tool token pocket-bridge: Set')).toBeDefined();

    await user.type(screen.getByLabelText('Name of the new tool token'), 'other-agent');
    await user.click(screen.getByRole('button', { name: 'Make a tool token' }));
    await waitFor(() => expect(fake.calls.madeToolTokens).toEqual(['other-agent']));
    expect(
      ((await screen.findByLabelText('Tool token other-agent, shown once')) as HTMLInputElement)
        .value,
    ).toBe('new-tool-secret');
    expect(
      screen.getByText(
        'Copy this token to the server that calls Pocket Comms now. It is not shown again.',
      ),
    ).toBeDefined();
    expect(await screen.findByText('Tool token other-agent: Set')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Revoke the tool token pocket-bridge' }));
    await waitFor(() => expect(fake.calls.revokedToolTokens).toEqual(['pocket-bridge']));
    await waitFor(() => expect(screen.queryByText('Tool token pocket-bridge: Set')).toBeNull());
  });

  it('lists an unreadable tool token', async () => {
    const fake = fakeClient();
    fake.state.toolTokens = { names: [{ name: 'old', status: 'unreadable' }] };
    renderApp({ client: fake.client, path: '/settings' });
    expect(await screen.findByText(/^Tool token old: /u)).toBeDefined();
    expect(screen.queryByText('Tool token old: Set')).toBeNull();
  });

  it('says the home listener is off without its port', async () => {
    const fake = fakeClient();
    fake.state.homeListener = { on: false };
    renderApp({ client: fake.client, path: '/settings' });
    expect(
      await screen.findByText('Home listener: off. Set its port to let pocket buddies deliver.'),
    ).toBeDefined();
  });
});
