/**
 * The agents a session can run on. Every hub chat today is a Claude Code chat; Codex is listed so the New Session dialog
 * and the session markers already have a place for it, but nothing can start or attach one yet (`available: false`).
 */
export type AgentId = 'claude' | 'codex';

export interface AgentInfo {
  id: AgentId;
  /** The name in the New Session dialog. */
  label: string;
  /** The short name: a term the Attach filter matches, so typing "codex" lists the Codex chats. */
  short: string;
  /** Whether a session can be started on it now. */
  available: boolean;
  /** One line under the name in the dialog. */
  note: string;
}

export const AGENTS: readonly AgentInfo[] = [
  { id: 'claude', label: 'Claude Code', short: 'Claude', available: true, note: 'Anthropic' },
  { id: 'codex', label: 'Codex', short: 'Codex', available: false, note: 'Coming soon' },
];

/** What every session saved before agents existed ran on, and what the dialog selects first. */
export const DEFAULT_AGENT: AgentId = 'claude';

export const isAgentId = (v: unknown): v is AgentId => AGENTS.some((a) => a.id === v);

/** An unknown id (a state.json edited by hand) reads as the default agent rather than breaking the list. */
export const agentInfo = (id: AgentId): AgentInfo => AGENTS.find((a) => a.id === id) ?? AGENTS.find((a) => a.id === DEFAULT_AGENT)!;

/** An agent the renderer asked to start a session on: known and available, else it throws. */
export function startableAgent(v: unknown): AgentId {
  if (!isAgentId(v)) throw new Error('Unknown agent');
  if (!agentInfo(v).available) throw new Error(`${agentInfo(v).label} sessions are not available yet`);
  return v;
}
