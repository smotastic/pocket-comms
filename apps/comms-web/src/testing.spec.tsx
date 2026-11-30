import { notifyManager } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { endTest, fakeClient, renderApp } from './testing.js';

describe('the end of a test', () => {
  // A notification delivered after the test file's page is gone throws "window is not defined"
  // and fails the run, though every test passed.
  it('delivers the query notifications still to come while the page is there', async () => {
    renderApp({ client: fakeClient().client });
    const delivered = vi.fn();
    notifyManager.schedule(delivered);

    await endTest();

    expect(delivered).toHaveBeenCalled();
  });
});
