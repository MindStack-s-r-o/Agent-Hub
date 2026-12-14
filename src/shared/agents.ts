import type { AgentStatus } from './protocol.js';

/**
 * The agents a session can run on. Whether one can be started is not known here: the editor's helper reports it at run
 * time (AgentStatus), and the functions below take that status. A saved chat's `agent` is kept as written, also when it
 * is none of these (see UNKNOWN_AGENT).
 */
export type AgentId = 'claude' | 'codex';
/** A saved chat's agent: an AgentId, or an id this version does not know (kept as is, see UNKNOWN_AGENT). */
export type SavedAgent = AgentId | (string & {});

export interface AgentInfo {
  id: AgentId;
  /** The name in the New Session dialog. */
  label: string;
  /** One line under the name in the dialog. */
  note: string;
}

export const AGENTS: readonly AgentInfo[] = [
  { id: 'claude', label: 'Claude Code', note: 'Anthropic' },
  { id: 'codex', label: 'Codex', note: 'OpenAI' },
];

/** An agent as the New Session dialog shows it: its info and the status the helper last reported. */
export interface AgentView extends AgentInfo { status: AgentStatus }

/** What every session saved before agents existed ran on. */
export const DEFAULT_AGENT: AgentId = 'claude';

export const isAgentId = (v: unknown): v is AgentId => AGENTS.some((a) => a.id === v);

/**
 * How a saved chat whose agent this version does not know shows (a newer hub's agent, or a state.json edited by hand). Its
 * id is kept as saved and never read as Claude's: the row shows, and the hub refuses to open it (`openableAgent`).
 */
export const UNKNOWN_AGENT = { id: null, label: 'Unknown agent', note: 'Not supported by this version' } as const;
export type UnknownAgentInfo = typeof UNKNOWN_AGENT;

/** The agent's name and note; for an id this version does not know (see UNKNOWN_AGENT), the "Unknown agent" view. */
export function agentInfo(id: AgentId): AgentInfo;
export function agentInfo(id: string): AgentInfo | UnknownAgentInfo;
export function agentInfo(id: string): AgentInfo | UnknownAgentInfo { return AGENTS.find((a) => a.id === id) ?? UNKNOWN_AGENT; }

/** What the hub says when asked to open a saved chat of an agent it does not know. */
export const UNSUPPORTED_AGENT = "This chat's agent is not supported by this version of the hub.";

/** Whether a session can be started on an agent in this state ('starting': the helper is still bringing it up, a start waits). */
export const canStart = (s: AgentStatus): boolean => s.state === 'ready' || s.state === 'starting';

/** Why an agent cannot be started, or null when it can. */
function refusal(a: AgentId, s: AgentStatus): string | null {
  if (s.state === 'missing') return `${agentInfo(a).label} is not part of this build`;
  if (s.state === 'failed') return `${agentInfo(a).label} could not start${s.error ? `: ${s.error}` : ''}`;
  return null;
}

/** The agent of a saved chat the hub can open; throws, saying why, for one it cannot (unknown, missing or failed). */
export function openableAgent(agent: string, status: (a: AgentId) => AgentStatus): AgentId {
  if (!isAgentId(agent)) throw new Error(UNSUPPORTED_AGENT);
  const why = refusal(agent, status(agent));
  if (why) throw new Error(why);
  return agent;
}

/** An agent the renderer asked to start a session on: known and startable, else it throws. */
export function startableAgent(v: unknown, status: (a: AgentId) => AgentStatus): AgentId {
  if (!isAgentId(v)) throw new Error('Unknown agent');
  const why = refusal(v, status(v));
  if (why) throw new Error(why);
  return v;
}

/** The line under an agent's name in its card, and a tooltip with the reason when it failed. */
export function cardNote(v: AgentView): { text: string; tooltip?: string } {
  switch (v.status.state) {
    case 'starting': return { text: 'Starting…' };
    case 'failed': return v.status.error ? { text: 'Could not start', tooltip: v.status.error } : { text: 'Could not start' };
    case 'missing': return { text: 'Not in this build' };
    default: return { text: v.note };
  }
}

/** The hint when no card can be picked (null when one can): the first failed agent's reason, else the first card's note. */
export function noAgentReason(views: AgentView[]): string | null {
  if (views.some((v) => canStart(v.status))) return null;
  const why = views.find((v) => v.status.state === 'failed' && v.status.error)?.status.error ?? (views[0] && cardNote(views[0]).text);
  return why ? `No agent is ready: ${why}` : 'No agent is ready';
}
