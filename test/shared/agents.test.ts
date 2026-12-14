import { describe, expect, it } from 'vitest';
import { AGENTS, DEFAULT_AGENT, UNKNOWN_AGENT, agentInfo, canStart, cardNote, isAgentId, noAgentReason, openableAgent, startableAgent, type AgentView } from '../../src/shared/agents.js';
import type { AgentId } from '../../src/shared/agents.js';
import type { AgentState, AgentStatus } from '../../src/shared/protocol.js';

const st = (id: AgentId, state: AgentState, error?: string): AgentStatus => ({ id, version: state === 'ready' ? '1.0.0' : null, state, ...(error ? { error } : {}) });
const statuses = (codex: AgentStatus, claude = st('claude', 'ready')) => (a: AgentId) => (a === 'claude' ? claude : codex);
const view = (id: AgentId, status: AgentStatus): AgentView => ({ ...agentInfo(id), status });

describe('agents', () => {
  it('lists Claude Code and Codex with their vendors, and Claude as the default', () => {
    expect(AGENTS.map((a) => [a.id, a.note])).toEqual([['claude', 'Anthropic'], ['codex', 'OpenAI']]);
    expect(DEFAULT_AGENT).toBe('claude');
  });

  it('startableAgent accepts ready and starting, refuses missing and failed with the reason, and an unknown id', () => {
    expect(startableAgent('codex', statuses(st('codex', 'ready')))).toBe('codex');
    expect(startableAgent('codex', statuses(st('codex', 'starting')))).toBe('codex');
    expect(() => startableAgent('codex', statuses(st('codex', 'missing')))).toThrow('Codex is not part of this build');
    expect(() => startableAgent('codex', statuses(st('codex', 'failed', 'spawn EPERM')))).toThrow('Codex could not start: spawn EPERM');
    expect(() => startableAgent('claude', statuses(st('codex', 'ready'), st('claude', 'failed', 'boom')))).toThrow('Claude Code could not start: boom');
    expect(() => startableAgent('gpt', statuses(st('codex', 'ready')))).toThrow('Unknown agent');
    expect(() => startableAgent(undefined, statuses(st('codex', 'ready')))).toThrow('Unknown agent');
  });

  it('isAgentId and agentInfo, which shows an unknown id as "Unknown agent", never as Claude', () => {
    expect(isAgentId('codex')).toBe(true);
    expect(isAgentId('Claude')).toBe(false);
    expect(agentInfo('codex').label).toBe('Codex');
    expect(agentInfo('nope')).toBe(UNKNOWN_AGENT);
    expect(agentInfo('nope')).toMatchObject({ id: null, label: 'Unknown agent' });
  });

  it('openableAgent refuses an unknown agent and a failed one, saying why', () => {
    expect(openableAgent('claude', statuses(st('codex', 'failed', 'x')))).toBe('claude');
    expect(openableAgent('codex', statuses(st('codex', 'starting')))).toBe('codex');
    expect(() => openableAgent('codex', statuses(st('codex', 'failed', 'spawn EPERM')))).toThrow('Codex could not start: spawn EPERM');
    expect(() => openableAgent('codex', statuses(st('codex', 'missing')))).toThrow('Codex is not part of this build');
    expect(() => openableAgent('gemini', statuses(st('codex', 'ready')))).toThrow("This chat's agent is not supported by this version of the hub.");
    expect(() => openableAgent('', statuses(st('codex', 'ready')))).toThrow('not supported');
  });

  it('canStart is true for ready and starting only', () => {
    expect((['missing', 'starting', 'ready', 'failed'] as const).map((s) => canStart(st('codex', s)))).toEqual([false, true, true, false]);
  });

  it('cardNote shows Starting…, Could not start with the reason, Not in this build, else the vendor', () => {
    expect(cardNote(view('codex', st('codex', 'ready')))).toEqual({ text: 'OpenAI' });
    expect(cardNote(view('codex', st('codex', 'starting')))).toEqual({ text: 'Starting…' });
    expect(cardNote(view('codex', st('codex', 'failed', 'spawn EPERM')))).toEqual({ text: 'Could not start', tooltip: 'spawn EPERM' });
    expect(cardNote(view('codex', st('codex', 'missing')))).toEqual({ text: 'Not in this build' });
  });

  it('noAgentReason is null while an agent can start, else says why none can', () => {
    const claude = (s: AgentStatus) => view('claude', s);
    expect(noAgentReason([claude(st('claude', 'starting')), view('codex', st('codex', 'failed', 'x'))])).toBeNull();
    expect(noAgentReason([claude(st('claude', 'missing')), view('codex', st('codex', 'failed', 'spawn EPERM'))])).toBe('No agent is ready: spawn EPERM');
    expect(noAgentReason([claude(st('claude', 'missing')), view('codex', st('codex', 'missing'))])).toBe('No agent is ready: Not in this build');
    expect(noAgentReason([claude(st('claude', 'failed')), view('codex', st('codex', 'missing'))])).toBe('No agent is ready: Could not start');
    expect(noAgentReason([])).toBe('No agent is ready');
  });
});
