import { describe, expect, it } from 'vitest';
import { AGENTS, DEFAULT_AGENT, UNKNOWN_AGENT, agentInfo, isAgentId, openableAgent, startableAgent } from '../../src/shared/agents.js';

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

  it('isAgentId and agentInfo, which shows an unknown id as "Unknown agent", never as Claude', () => {
    expect(isAgentId('codex')).toBe(true);
    expect(isAgentId('Claude')).toBe(false);
    expect(agentInfo('codex').label).toBe('Codex');
    expect(agentInfo('nope')).toBe(UNKNOWN_AGENT);
    expect(agentInfo('nope')).toMatchObject({ id: null, label: 'Unknown agent', available: false });
  });

  it('openableAgent opens a saved chat of a known, available agent only, saying why not', () => {
    expect(openableAgent('claude')).toBe('claude');
    expect(() => openableAgent('codex')).toThrow('Codex sessions are not available yet');
    expect(() => openableAgent('gemini')).toThrow("This chat's agent is not supported by this version of the hub.");
    expect(() => openableAgent('')).toThrow('not supported');
  });
});
