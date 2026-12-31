import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { fakeUpdateController } from '@smotastic/pocket-design/testing';
import { describe, expect, it } from 'vitest';
import type { ConversationView, TaskStartView } from './comms-client.js';
import { fakeAgent, fakeClient, renderApp } from './testing.js';

// The installed app reloads onto a new version by itself (pocket-factory ADR 0017), but never
// while the owner has typed text the reload would lose.

const conversation: ConversationView = { entries: [], currentStep: '' };

const withAgent = () => {
  const agent = fakeAgent({ status: 'working' });
  return fakeClient({
    agents: new Map([[agent.ref, agent]]),
    conversations: new Map([[agent.ref, conversation]]),
  });
};

describe('a reload onto a new version', () => {
  it('waits while the message to an agent holds text', async () => {
    const updates = fakeUpdateController();
    const fake = withAgent();
    renderApp({ client: fake.client, path: '/agents/kirk', updates: updates.controller });
    const box = await screen.findByRole('textbox', { name: 'Message' });
    expect(updates.holds()).toBe(0);

    await userEvent.type(box, 'Run the tests');
    expect(updates.holds()).toBe(1);

    await userEvent.clear(box);
    expect(updates.holds()).toBe(0);
  });

  it('waits while a brainstorm message holds text', async () => {
    const updates = fakeUpdateController();
    renderApp({ client: fakeClient().client, updates: updates.controller });
    await userEvent.click(await screen.findByRole('button', { name: 'Brainstorm' }));
    const sheet = await screen.findByRole('dialog', { name: 'Brainstorm' });

    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Message' }), 'Idea');

    expect(updates.holds()).toBe(1);
  });

  it('waits while a new task holds text', async () => {
    const updates = fakeUpdateController();
    renderApp({
      client: fakeClient().client,
      path: '/planets/pocket-home',
      updates: updates.controller,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'New task' }));

    await userEvent.type(await screen.findByRole('textbox', { name: 'Task' }), 'Fix it');

    expect(updates.holds()).toBe(1);
  });

  it('waits while a task that was not sent holds an edit', async () => {
    const updates = fakeUpdateController();
    const fake = withAgent();
    const kept: TaskStartView = {
      source: 'kept',
      delivery: 'not-sent',
      reason: 'The agent waits for an answer, so the task was not sent.',
      prompt: 'Fix the login',
      branch: 'fix/12-login',
      issue: 12,
      agent: { status: 'idle', ready: true },
    };
    fake.state.taskStarts.set('kirk', kept);
    renderApp({ client: fake.client, path: '/agents/kirk', updates: updates.controller });
    const region = await screen.findByRole('region', { name: 'The task was not sent' });
    expect(updates.holds()).toBe(0);

    await userEvent.type(within(region).getByRole('textbox', { name: 'Task' }), ' now');

    await waitFor(() => expect(updates.holds()).toBe(1));
  });

  it('waits while a new token is shown, since it is shown only once', async () => {
    const updates = fakeUpdateController();
    renderApp({ client: fakeClient().client, path: '/settings', updates: updates.controller });
    await userEvent.type(await screen.findByLabelText('Name of the new buddy token'), 'm5-desk');
    await userEvent.click(screen.getByRole('button', { name: 'Make a buddy token' }));

    const dialog = await screen.findByRole('dialog', { name: 'Buddy token m5-desk' });
    expect(updates.holds()).toBe(1);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(updates.holds()).toBe(0));
  });
});
