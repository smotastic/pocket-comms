import { NotificationsSwitch } from '@smotastic/pocket-design';
import { changeSubscription, type DevicePushState } from '@smotastic/pocket-push/browser';
import { useCallback, useContext, useEffect, useState } from 'react';
import type { CommsClient } from './comms-client.js';
import { DevicePushContext } from './notifications.js';

const DESCRIPTION = 'On this device, when an agent needs you or is done.';

/**
 * Turns push notifications on or off for this device. The switch reads the browser's state again
 * each time comms comes to the front, so a permission given in the system settings shows at once.
 */
export const NotificationsRow = ({ client }: { readonly client: CommsClient }) => {
  const devicePush = useContext(DevicePushContext);
  const [state, setState] = useState<DevicePushState | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  const read = useCallback(() => {
    void devicePush.state().then(setState, () => setState({ _tag: 'Unsupported' }));
  }, [devicePush]);

  useEffect(read, [read]);

  const change = async (on: boolean) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await changeSubscription(on, devicePush, {
        key: client.pushKey,
        subscribe: client.subscribePush,
        unsubscribe: client.unsubscribePush,
      });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Notifications could not be changed.');
    } finally {
      setBusy(false);
      read();
    }
  };

  return (
    <NotificationsSwitch
      appName="Comms"
      description={DESCRIPTION}
      state={state}
      isBusy={busy}
      {...(failure === undefined ? {} : { error: failure })}
      onChange={(on) => void change(on)}
      onForeground={read}
    />
  );
};
