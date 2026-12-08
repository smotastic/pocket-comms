import type { IssueSource } from '@pocket-comms/comms-domain';
import type { AttachedPullRequestDto } from './pull-request.dto.js';

/**
 * An agent's issue (spec 068): its number, its page, where it came from and its title; no title
 * when the forge cannot read it now.
 */
export interface CurrentWorkIssueDto {
  readonly number: number;
  readonly url: string;
  readonly source: IssueSource;
  readonly title?: string;
}

/** An agent's current work: its issue, when it has one, and its attached pull requests. */
export interface CurrentWorkDto {
  readonly issue?: CurrentWorkIssueDto;
  readonly pullRequests: ReadonlyArray<AttachedPullRequestDto>;
}
