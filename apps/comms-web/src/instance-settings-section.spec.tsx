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

    const forge = await screen.findByRole('form', { name: 'The forge settings' });
    expect(within(forge).getByLabelText('Gitea URL')).toHaveProperty(
      'value',
      'http://localhost:3000',
    );
    const access = screen.getByRole('form', { name: 'Access settings' });
    expect(within(access).getByLabelText(/^Port/u)).toHaveProperty('placeholder', '4410');
    expect(screen.getByText('Gitea token: Set')).toBeDefined();
    expect(screen.queryByText('Restart')).toBeNull();
  });

  it('sends only the changed settings, an emptied one as removed', async () => {
    const fake = open();
    const user = userEvent.setup();
    const forge = await screen.findByRole('form', { name: 'The forge settings' });

    await user.clear(within(forge).getByLabelText('Gitea URL'));
    await user.click(within(forge).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.calls.changedInstanceSettings).toEqual([{ values: { giteaUrl: null } }]),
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

    await user.click(await screen.findByRole('button', { name: 'Replace the Gitea token' }));
    await user.type(screen.getByLabelText('New Gitea token'), 'new-token');
    await user.click(
      within(screen.getByRole('form', { name: 'Replace the Gitea token' })).getByRole('button', {
        name: 'Save',
      }),
    );

    expect(await screen.findByText('Saved')).toBeDefined();
  });

  it('replaces and removes a secret without ever showing it', async () => {
    const fake = open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Replace the Gitea token' }));
    await user.type(screen.getByLabelText('New Gitea token'), 'new-token');
    await user.click(
      within(screen.getByRole('form', { name: 'Replace the Gitea token' })).getByRole('button', {
        name: 'Save',
      }),
    );
    await waitFor(() =>
      expect(fake.calls.changedInstanceSettings).toEqual([
        { secrets: { giteaToken: 'new-token' } },
      ]),
    );
    expect(screen.queryByText('new-token')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove the Gitea token' }));
    await screen.findByText('Gitea token: Not set');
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
});
