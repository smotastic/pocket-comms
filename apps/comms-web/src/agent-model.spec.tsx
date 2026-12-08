import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError, type AgentUsageView, type ConversationView } from './comms-client.js';
import { fakeAgent, fakeClient, renderApp } from './testing.js';

const usage: AgentUsageView = {
  model: 'claude-opus-5-5',
  inputTokens: 1_250_000,
  outputTokens: 3_400,
  cost: { usd: 5.2, estimated: true },
};

const conversation: ConversationView = { entries: [], currentStep: '' };

const open = (status: 'idle' | 'working' = 'idle', agentUsage = usage) => {
  const agent = fakeAgent({ status });
  const fake = fakeClient({
    agents: new Map([[agent.ref, agent]]),
    conversations: new Map([[agent.ref, conversation]]),
    agentUsage: new Map([[agent.ref, agentUsage]]),
  });
  return { ...fake, ...renderApp({ client: fake.client, path: `/agents/${agent.ref}` }) };
};

const openMore = async () => {
  const banner = await screen.findByRole('banner');
  await userEvent.click(await within(banner).findByRole('button', { name: 'More' }));
  return screen.findByRole('dialog', { name: 'More' });
};

describe("an agent's model and usage (spec 048)", () => {
  it('shows the model, the tokens and the estimated cost in More', async () => {
    open();
    const more = await openMore();

    expect(await within(more).findByText('claude-opus-5-5')).toBeDefined();
    expect(within(more).getByText('1.3M in · 3.4k out')).toBeDefined();
    expect(within(more).getByText('$5.20 · estimated')).toBeDefined();
  });

  it("shows Pi's own cost without estimated, and no cost without a price", async () => {
    open('idle', { ...usage, cost: { usd: 0.5, estimated: false } });
    expect(await within(await openMore()).findByText('$0.50')).toBeDefined();
  });

  it('says when a model has no price', async () => {
    open('idle', { ...usage, cost: undefined });
    expect(await within(await openMore()).findByText('No price for this model')).toBeDefined();
  });

  it('changes the model of an idle agent', async () => {
    const fake = open();
    const more = await openMore();
    const picker = within(more).getByRole('combobox', { name: 'Change model' });
    await within(picker).findByRole('option', { name: 'Haiku' });

    await userEvent.selectOptions(picker, 'haiku');
    await userEvent.click(within(more).getByRole('button', { name: 'Change model' }));

    await waitFor(() => expect(fake.calls.changedModels).toEqual([['kirk', 'haiku']]));
    expect(await within(more).findByText('Sent /model haiku.')).toBeDefined();
  });

  it('offers no change while the agent works', async () => {
    open('working');
    const more = await openMore();

    expect(within(more).getByRole('combobox', { name: 'Change model' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      within(more).getByText('The model changes once the agent is idle or done.'),
    ).toBeDefined();
  });

  it('says why the server refused the change', async () => {
    const fake = open();
    fake.state.changeModelFailure = new RequestError('The agent is working.', 409);
    const more = await openMore();
    const picker = within(more).getByRole('combobox', { name: 'Change model' });
    await within(picker).findByRole('option', { name: 'Haiku' });

    await userEvent.selectOptions(picker, 'haiku');
    await userEvent.click(within(more).getByRole('button', { name: 'Change model' }));

    expect(await within(more).findByText('The agent is working.')).toBeDefined();
  });
});
