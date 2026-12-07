import type { Missions } from '@pocket-comms/comms-contract';
import type { Mission } from './comms.js';

// The MISSIONS tab (spec 061, requirements 3 and 4): Mission Control and the actions the web app
// offers (apps/comms-web/src/MissionControl.tsx).

/** How many missions of the log the tab shows: the newest ones. */
export const LOG_SHOWN = 10;

export type MissionAction = 'remove' | 'resume' | 'abort' | 'deploy' | 'resume-planet';

export interface Control {
  readonly running: Mission | undefined;
  readonly queue: ReadonlyArray<Mission>;
  readonly log: ReadonlyArray<Mission>;
}

export const controlOf = (missions: typeof Missions.Type): Control => ({
  running: missions.running ?? undefined,
  queue: missions.queue,
  log: [...missions.log].sort((a, b) => b.sentAt - a.sentAt).slice(0, LOG_SHOWN),
});

/** The actions a mission offers; `running` says it is the running mission. */
export const actionsOf = (mission: Mission, running: boolean): ReadonlyArray<MissionAction> => {
  const actions: Array<MissionAction> = [];
  if (mission.state === 'queued') actions.push('remove');
  if (mission.state === 'lost') actions.push('resume');
  if (running && mission.state !== 'releasing' && mission.state !== 'deploying')
    actions.push('abort');
  if (mission.state === 'awaiting-deploy' && mission.deployWith === undefined)
    actions.push('deploy');
  if (mission.pausing === true) actions.push('resume-planet');
  return actions;
};

/** An action in words, as its button and its confirmation say it. */
export const actionLabel: Record<MissionAction, string> = {
  remove: 'Remove',
  resume: 'Resume',
  abort: 'Abort',
  deploy: 'Deploy',
  'resume-planet': 'Resume planet',
};
