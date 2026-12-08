import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const form = () => screen.findByRole('form', { name: 'Model defaults' });

describe("Settings' models (spec 048)", () => {
  it('shows the saved defaults and saves new ones', async () => {
    const fake = fakeClient();
    fake.state.modelSettings = {
      ...fake.state.modelSettings,
      claude: { ...fake.state.modelSettings.claude, default: 'opus' },
    };
    renderApp({ client: fake.client, path: '/settings' });
    const defaults = await form();

    const claude = within(defaults).getByRole('combobox', { name: 'Claude' }) as HTMLSelectElement;
    expect(claude.value).toBe('opus');
    await userEvent.selectOptions(
      within(defaults).getByRole('combobox', { name: 'Missions' }),
      'sonnet',
    );
    await userEvent.selectOptions(
      within(defaults).getByRole('combobox', { name: 'Pi' }),
      'openai/gpt-6-luna',
    );
    await userEvent.selectOptions(
      within(defaults).getByRole('combobox', { name: 'Brainstorm' }),
      'openai/gpt-6-luna',
    );
    await userEvent.click(within(defaults).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fake.calls.savedModelDefaults).toEqual([
        {
          claude: 'opus',
          pi: 'openai/gpt-6-luna',
          missions: 'sonnet',
          brainstorm: 'openai/gpt-6-luna',
        },
      ]),
    );
    expect(await within(defaults).findByText('Saved.')).toBeDefined();
  });

  it('says why a save was refused', async () => {
    const fake = fakeClient({
      saveModelDefaultsFailure: new RequestError('Invalid input', 422, [
        { field: 'pi', message: 'openai/gone is not one of the models offered.' },
      ]),
    });
    renderApp({ client: fake.client, path: '/settings' });
    const defaults = await form();

    await userEvent.click(within(defaults).getByRole('button', { name: 'Save' }));

    expect(
      await within(defaults).findByText('openai/gone is not one of the models offered.'),
    ).toBeDefined();
  });

  it('says when the brainstorm is not set up', async () => {
    const fake = fakeClient();
    fake.state.modelSettings = {
      ...fake.state.modelSettings,
      brainstorm: { choices: [], default: undefined, setUp: false },
    };
    renderApp({ client: fake.client, path: '/settings' });

    expect(
      await within(await form()).findByText('The brainstorm is not set up, so it offers no model.'),
    ).toBeDefined();
  });
});
