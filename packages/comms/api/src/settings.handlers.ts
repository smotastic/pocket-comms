import { HomeListenerInbound, InstanceSettingsInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

// The instance's settings on the Settings screen (ADR 0028): read, change and restart.

export const settingsHandlers = HttpApiBuilder.group(
  CommsApi,
  'settings',
  Effect.fn(function* (handlers) {
    const instanceSettings = yield* InstanceSettingsInbound;
    const homeListener = yield* HomeListenerInbound;

    return handlers
      .handle('read', () => instanceSettings.read)
      .handle('change', ({ payload }) =>
        instanceSettings.change(payload).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('botTokens', () => instanceSettings.botTokens)
      .handle('replaceBotToken', ({ params, payload }) =>
        instanceSettings.replaceBotToken(params.host, payload.token).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('removeBotToken', ({ params }) =>
        instanceSettings.removeBotToken(params.host).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('homeListener', () =>
        homeListener.state.pipe(
          Effect.catchTags({ HomeCertificateError: problems.homeCertificateUnavailable }),
        ),
      )
      .handle('buddyTokens', () => instanceSettings.buddyTokens)
      .handle('makeBuddyToken', ({ payload }) =>
        instanceSettings.makeBuddyToken(payload.name).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('revokeBuddyToken', ({ params }) =>
        instanceSettings.revokeBuddyToken(params.name).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('toolTokens', () => instanceSettings.toolTokens)
      .handle('makeToolToken', ({ payload }) =>
        instanceSettings.makeToolToken(payload.name).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('revokeToolToken', ({ params }) =>
        instanceSettings.revokeToolToken(params.name).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            InstanceSettingsStoreError: problems.instanceSettingsUnavailable,
          }),
        ),
      )
      .handle('restart', () =>
        instanceSettings.restart.pipe(
          Effect.catchTags({ RestartUnavailableError: problems.restartUnavailable }),
        ),
      );
  }),
);
