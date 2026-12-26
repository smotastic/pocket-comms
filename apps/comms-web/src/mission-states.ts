import type { MissionView } from './comms-client.js';

/** What each state is called on the screen (spec 035). */
export const STATE_NAMES: Readonly<Record<MissionView['state'], string>> = {
  queued: 'Queued',
  working: 'Working',
  waiting: 'Waiting on you',
  'pull-request': 'Pull request',
  lost: 'Lost',
  // A merge from before deploys existed (spec 035).
  merged: 'Merged, not deployed',
  failed: 'Failed',
  aborted: 'Aborted',
  held: 'Held',
  // Spec 036.
  releasing: 'Releasing',
  deploying: 'Deploying',
  deployed: 'Deployed',
  'rolled-back': 'Rolled back',
  'not-deployed': 'Merged, not deployed',
  'nothing-to-release': 'Merged, nothing to release',
  'awaiting-deploy': 'Merged, waiting for you to deploy',
  // Spec 037.
  'deploy-lost': 'Deploy lost',
  down: 'Down',
  // Spec 046.
  released: 'Merged, released elsewhere',
};

/** Whether a merged mission ships with the Deploy of another one, so its own waits for nothing. */
export const shipsWithAnother = (mission: MissionView): boolean =>
  mission.state === 'awaiting-deploy' && mission.deployWith !== undefined;

/** What a mission's state is called on the screen. */
export const stateName = (mission: MissionView): string =>
  shipsWithAnother(mission) ? 'Merged, ships with another Deploy' : STATE_NAMES[mission.state];
