/**
 * The agents a session can run on. Every hub chat today is a Claude Code chat; Codex is listed so the New Session dialog
 * and the session markers already have a place for it, but nothing can start, attach or open one yet (`available: false`).
 * A saved chat's `agent` is kept as written, also when it is none of these (see UNKNOWN_AGENT).
 */
export type AgentId = 'claude' | 'codex';
/** A saved chat's agent: an AgentId, or an id this version does not know (kept as is, see UNKNOWN_AGENT). */
export type SavedAgent = AgentId | (string & {});

export interface AgentInfo {
  id: AgentId;
  /** The name in the New Session dialog. */
  label: string;
  /** Whether a session can be started on it now. */
  available: boolean;
  /** One line under the name in the dialog. */
  note: string;
}

export const AGENTS: readonly AgentInfo[] = [
  { id: 'claude', label: 'Claude Code', available: true, note: 'Anthropic' },
  { id: 'codex', label: 'Codex', available: false, note: 'Coming soon' },
];

/** What every session saved before agents existed ran on. */
export const DEFAULT_AGENT: AgentId = 'claude';

export const isAgentId = (v: unknown): v is AgentId => AGENTS.some((a) => a.id === v);

/**
 * How a saved chat whose agent this version does not know shows (a newer hub's agent, or a state.json edited by hand). Its
 * id is kept as saved and never read as Claude's: the row shows, and the hub refuses to open it (`openableAgent`).
 */
export const UNKNOWN_AGENT = { id: null, label: 'Unknown agent', available: false, note: 'Not supported by this version' } as const;
export type UnknownAgentInfo = typeof UNKNOWN_AGENT;

/** The agent's name and note; for an id this version does not know (see UNKNOWN_AGENT), the "Unknown agent" view. */
export function agentInfo(id: AgentId): AgentInfo;
export function agentInfo(id: string): AgentInfo | UnknownAgentInfo;
export function agentInfo(id: string): AgentInfo | UnknownAgentInfo { return AGENTS.find((a) => a.id === id) ?? UNKNOWN_AGENT; }

/** What the hub says when asked to open a saved chat of an agent it does not know. */
export const UNSUPPORTED_AGENT = "This chat's agent is not supported by this version of the hub.";

/** The agent of a saved chat the hub can open; throws, saying why, for one it cannot (unknown, or not available yet). */
export function openableAgent(agent: string): AgentId {
  if (!isAgentId(agent)) throw new Error(UNSUPPORTED_AGENT);
  if (!agentInfo(agent).available) throw new Error(`${agentInfo(agent).label} sessions are not available yet`);
  return agent;
}

/** An agent the renderer asked to start a session on: known and available, else it throws. */
export function startableAgent(v: unknown): AgentId {
  if (!isAgentId(v)) throw new Error('Unknown agent');
  if (!agentInfo(v).available) throw new Error(`${agentInfo(v).label} sessions are not available yet`);
  return v;
}
