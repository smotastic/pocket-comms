import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError, type MemoryCoreSettingsView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const GITHUB: MemoryCoreSettingsView = {
  setting: {
    host: 'github',
    url: 'https://github.com/smotastic/memory-core.git',
    access: 'token',
    tokenSet: true,
  },
  missionBotAvailable: true,
  author: { name: 'smotastic', email: '1+smotastic@users.noreply.github.com' },
  status: { state: 'connected', user: 'smotastic', at: '2026-12-07T10:00:00.000Z' },
};

const LOCAL: MemoryCoreSettingsView = {
  setting: { access: 'local' },
  missionBotAvailable: true,
  author: { name: 'Pocket Comms', email: 'pocket-comms@localhost' },
  status: { state: 'local', at: '2026-12-08T10:00:00.000Z' },
};

const open = (settings?: MemoryCoreSettingsView) => {
  const fake = fakeClient();
  if (settings !== undefined) fake.state.memoryCoreSettings = settings;
  renderApp({ client: fake.client, path: '/settings' });
  return fake;
};

const summary = () => screen.findByRole('group', { name: 'Memory core' });
const form = () => screen.findByRole('form', { name: 'Change the memory core' });
const termsOf = async () =>
  Object.fromEntries(
    within(await summary())
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
  );

describe("Settings' memory core (spec 056)", () => {
  it('shows what is set, with the status, and keeps the form closed', async () => {
    open(GITHUB);

    expect(await termsOf()).toEqual({
      'Git host': 'GitHub',
      Repository: 'https://github.com/smotastic/memory-core.git',
      Access: 'Token (set)',
      'Commits by': 'smotastic <1+smotastic@users.noreply.github.com>',
      Status: 'Connected',
    });
    expect(screen.getByText('Connected as smotastic.')).toBeDefined();
    expect(screen.queryByRole('form', { name: 'Change the memory core' })).toBeNull();
  });

  it('says Not set and opens the form when no memory core is set', async () => {
    open();

    expect((await termsOf()).Status).toBe('Not set');
    expect(await form()).toBeDefined();
  });

  it('shows why the memory core is not reachable', async () => {
    open({
      ...GITHUB,
      status: { state: 'failing', reason: 'GitHub refused the token.', at: '2026-12-07T10:00:00Z' },
    });

    expect((await termsOf()).Status).toBe('Not reachable');
    expect(screen.getByText('GitHub refused the token.')).toBeDefined();
  });

  it('saves a GitHub repository with a token, then closes the form', async () => {
    const fake = open();
    const change = await form();

    await userEvent.click(within(change).getByRole('radio', { name: 'GitHub' }));
    await userEvent.type(
      within(change).getByRole('textbox', { name: 'Repository URL' }),
      'https://github.com/smotastic/memory-core.git',
    );
    expect(within(change).queryByRole('switch', { name: 'Use the mission bot' })).toBeNull();
    await userEvent.type(within(change).getByLabelText('Token'), 'ghp_secret');
    await userEvent.click(within(change).getByRole('button', { name: 'Check and save' }));

    await waitFor(() =>
      expect(fake.calls.savedMemoryCoreSettings).toEqual([
        {
          host: 'github',
          url: 'https://github.com/smotastic/memory-core.git',
          access: 'token',
          token: 'ghp_secret',
        },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Change the memory core' })).toBeNull(),
    );
    expect((await termsOf()).Access).toBe('Token (set)');
    expect(screen.queryByDisplayValue('ghp_secret')).toBeNull();
  });

  it('offers the mission bot only for Gitea, and sends no token with it', async () => {
    const fake = open();
    const change = await form();

    await userEvent.click(within(change).getByRole('radio', { name: 'Gitea' }));
    await userEvent.type(
      within(change).getByRole('textbox', { name: 'Repository URL' }),
      'http://localhost:3000/smotastic/memory-core.git',
    );
    // A new setting starts on the mission bot when the instance has one.
    expect(
      (within(change).getByRole('switch', { name: 'Use the mission bot' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(within(change).queryByLabelText('Token')).toBeNull();
    await userEvent.click(within(change).getByRole('button', { name: 'Check and save' }));

    await waitFor(() =>
      expect(fake.calls.savedMemoryCoreSettings).toEqual([
        {
          host: 'gitea',
          url: 'http://localhost:3000/smotastic/memory-core.git',
          access: 'mission-bot',
        },
      ]),
    );
  });

  it('has no mission bot switch when the instance has no mission bot', async () => {
    open({ ...GITHUB, setting: undefined, missionBotAvailable: false, status: { state: 'none' } });
    const change = await form();

    await userEvent.click(within(change).getByRole('radio', { name: 'Gitea' }));

    expect(within(change).queryByRole('switch', { name: 'Use the mission bot' })).toBeNull();
  });

  it('keeps the saved token when the field stays empty, and says it is set', async () => {
    const fake = open(GITHUB);

    await userEvent.click(await screen.findByRole('button', { name: /Change the memory core/u }));
    const change = await form();
    expect(within(change).getByLabelText('Token').getAttribute('placeholder')).toBe(
      'Set (type to replace)',
    );
    await userEvent.click(within(change).getByRole('button', { name: 'Check and save' }));

    await waitFor(() =>
      expect(fake.calls.savedMemoryCoreSettings).toEqual([
        { host: 'github', url: 'https://github.com/smotastic/memory-core.git', access: 'token' },
      ]),
    );
  });

  it('says Not set when the token would not be kept on another host or server', async () => {
    open(GITHUB);

    await userEvent.click(await screen.findByRole('button', { name: /Change the memory core/u }));
    const change = await form();
    const url = within(change).getByRole('textbox', { name: 'Repository URL' });
    await userEvent.clear(url);
    await userEvent.type(url, 'https://git.example.com/smotastic/memory-core.git');

    expect(within(change).getByLabelText('Token').getAttribute('placeholder')).toBe('Not set');
    await userEvent.click(within(change).getByRole('radio', { name: 'GitLab' }));
    expect(within(change).getByLabelText('Token').getAttribute('placeholder')).toBe('Not set');
  });

  it('shows why a save failed and keeps the summary as it was', async () => {
    const fake = open(GITHUB);
    fake.state.saveMemoryCoreSettingsFailure = new RequestError(
      'GitHub refused the token: it has no write access to smotastic/other.',
      422,
      [
        {
          field: 'url',
          message: 'GitHub refused the token: it has no write access to smotastic/other.',
        },
      ],
      'memory-core-setting-refused',
    );

    await userEvent.click(await screen.findByRole('button', { name: /Change the memory core/u }));
    const change = await form();
    const url = within(change).getByRole('textbox', { name: 'Repository URL' });
    await userEvent.clear(url);
    await userEvent.type(url, 'https://github.com/smotastic/other.git');
    await userEvent.click(within(change).getByRole('button', { name: 'Check and save' }));

    expect(
      await screen.findByText(
        'GitHub refused the token: it has no write access to smotastic/other.',
      ),
    ).toBeDefined();
    expect((await termsOf()).Repository).toBe('https://github.com/smotastic/memory-core.git');
  });

  it('shows a local memory core as Local only, with its author', async () => {
    open(LOCAL);

    expect(await termsOf()).toEqual({
      Where: 'Local only',
      'Commits by': 'Pocket Comms <pocket-comms@localhost>',
      Status: 'Local only',
    });
  });

  it('saves Local only without a URL or a token, and says it is never pushed', async () => {
    const fake = open(GITHUB);
    await userEvent.click(await screen.findByRole('button', { name: 'Change the memory core' }));
    const change = await form();

    await userEvent.click(within(change).getByRole('radio', { name: 'Local only' }));

    expect(within(change).queryByLabelText('Repository URL')).toBeNull();
    expect(within(change).queryByLabelText('Token')).toBeNull();
    expect(
      within(change).getByText(
        'The memory core stays on this machine and is never pushed. Its entries and history stay.',
      ),
    ).toBeDefined();
    await userEvent.click(within(change).getByRole('button', { name: 'Check and save' }));

    await waitFor(() => expect(fake.calls.savedMemoryCoreSettings).toEqual([{ access: 'local' }]));
    expect((await termsOf()).Where).toBe('Local only');
  });

  it('says what adding a remote does to a local memory core', async () => {
    open(LOCAL);
    await userEvent.click(await screen.findByRole('button', { name: 'Change the memory core' }));
    const change = await form();

    await userEvent.click(within(change).getByRole('radio', { name: 'GitHub' }));

    expect(
      within(change).getByText(
        'An empty repository gets the local history. A repository with commits is taken only while the local memory core has no entries.',
      ),
    ).toBeDefined();
  });
});
