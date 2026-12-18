import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { profileOf } from './profile.js';

const agentsMd = (block: string) =>
  `# AGENTS.md\n\nText.\n\n\`\`\`json mission-control\n${block}\n\`\`\`\n\nMore.\n`;

describe("pocket-comms' own profile", () => {
  it('names its verify command, its conventions check and the pocket-cloud recipe', () => {
    const text = readFileSync(new URL('../../../../AGENTS.md', import.meta.url), 'utf-8');
    const result = profileOf(text);
    expect(result._tag === 'Profile' ? result.profile : result).toMatchObject({
      verify: 'pnpm verify:local',
      conventions: 'pnpm validate:conventions',
      deploy: 'pocket-cloud',
      releases: [{ tag: 'comms-v', app: 'pocket-comms' }],
    });
  });
});

describe('profileOf', () => {
  it('reads the verify command, the conventions check, the deploy recipe and the releases', () => {
    expect(
      profileOf(
        agentsMd(
          '{"verify":"pnpm verify:local","conventions":"pnpm validate:conventions","deploy":"pocket-cloud","releases":[{"tag":"comms-v","paths":["apps/"],"app":"pocket-comms"}],"migrations":[]}',
        ),
      ),
    ).toEqual({
      _tag: 'Profile',
      profile: {
        verify: 'pnpm verify:local',
        conventions: 'pnpm validate:conventions',
        deploy: 'pocket-cloud',
        releases: [{ tag: 'comms-v', paths: ['apps/'], workflow: undefined, app: 'pocket-comms' }],
        migrations: [],
      },
    });
  });

  it('reads a profile without releases, conventions or deploy', () => {
    expect(profileOf(agentsMd('{"verify":"make check"}'))).toEqual({
      _tag: 'Profile',
      profile: {
        verify: 'make check',
        conventions: undefined,
        deploy: undefined,
        releases: [],
        migrations: [],
      },
    });
  });

  it('reads a planet without CI, and refuses any other `ci` (spec 072)', () => {
    const none = profileOf(agentsMd('{"verify":"make check","ci":"none"}'));
    expect(none._tag === 'Profile' ? none.profile.ci : 'invalid').toBe('none');
    const plain = profileOf(agentsMd('{"verify":"make check"}'));
    expect(plain._tag === 'Profile' ? plain.profile.ci : 'invalid').toBeUndefined();
    expect(profileOf(agentsMd('{"verify":"make check","ci":"some"}'))).toEqual({
      _tag: 'Invalid',
      reason: 'The `ci` of the `json mission-control` block is not `none`.',
    });
  });

  it('reads a profile that names no verify command', () => {
    const result = profileOf(agentsMd('{"releases":[{"tag":"a-v"}]}'));
    expect(result._tag === 'Profile' ? result.profile.verify : 'invalid').toBeUndefined();
  });

  it.each([
    [undefined, 'no AGENTS.md'],
    ['# AGENTS.md\n', 'no `json mission-control` block'],
    [agentsMd('{nope'), 'not valid JSON'],
    [agentsMd('[]'), 'not an object'],
    [agentsMd('{"verify":3}'), '`verify`'],
    [agentsMd('{"verify":" "}'), '`verify`'],
    [agentsMd('{"conventions":false}'), '`conventions`'],
    [agentsMd('{"deploy":""}'), '`deploy`'],
    [agentsMd('{"releases":"x"}'), '`releases`'],
    [agentsMd('{"releases":[{"tag":""}]}'), 'no valid `tag`'],
    [agentsMd('{"releases":[{"tag":"a-v","app":3}]}'), 'a-v'],
    [agentsMd('{"releases":[{"tag":"a-v"},{"tag":"a-v"}]}'), 'share a tag'],
    [agentsMd('{"migrations":"x"}'), 'not path patterns'],
  ])('says why %#', (text, reason) => {
    const result = profileOf(text);
    expect(result._tag).toBe('Invalid');
    expect(result._tag === 'Invalid' ? result.reason : '').toContain(reason);
  });
});
