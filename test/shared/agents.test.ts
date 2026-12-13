import { describe, expect, it } from 'vitest';
import { AGENTS, DEFAULT_AGENT, agentInfo, isAgentId, startableAgent } from '../../src/shared/agents.js';

describe('agents', () => {
  it('lists Claude Code as startable and Codex as coming', () => {
    expect(AGENTS.map((a) => [a.id, a.available])).toEqual([['claude', true], ['codex', false]]);
    expect(DEFAULT_AGENT).toBe('claude');
  });

  it('startableAgent accepts only a known, available agent', () => {
    expect(startableAgent('claude')).toBe('claude');
    expect(() => startableAgent('codex')).toThrow('Codex sessions are not available yet');
    expect(() => startableAgent('gpt')).toThrow('Unknown agent');
    expect(() => startableAgent(undefined)).toThrow('Unknown agent');
  });

  it('isAgentId and agentInfo, which reads an unknown id as the default agent', () => {
    expect(isAgentId('codex')).toBe(true);
    expect(isAgentId('Claude')).toBe(false);
    expect(agentInfo('codex').short).toBe('Codex');
    expect(agentInfo('nope' as never).id).toBe('claude');
  });
});
