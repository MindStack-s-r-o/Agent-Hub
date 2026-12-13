import type { AgentId, SavedAgent } from './agents.js';
import type { ThemePref } from './theme.js';
/**
 * open/working: as of the last capture (restored on start); attention: the chat needs the user's look (orange "!"). agent:
 * what the chat runs on, as saved: one this version does not know is kept, shown as "Unknown agent" and never opened.
 */
export interface HubSession {
  sessionId: string; cwd: string; addedAt: string; archived: boolean; origin: 'created' | 'attached'; agent: SavedAgent;
  open?: boolean; working?: boolean; attention?: boolean;
}
/** lastShown: the chat the editor showed last; restore opens it last so it ends up on screen. */
export interface HubState { port: number | null; sessions: HubSession[]; prefs: { licenseAccepted?: boolean; theme?: ThemePref; zoom?: number; collapsed?: string[]; sideWidth?: number }; lastShown?: string }
export interface SessionMeta { sessionId: string; agent: AgentId; file: string; cwd: string | null; title: string | null; entrypoint: string | null; lastActivity: number; apiError: boolean }
/** The Attach picker's chats, newest first, the agents whose chats could not be read (the others are still listed) and those read with some files skipped as unreadable. */
export interface AttachList { items: SessionMeta[]; failed: AgentId[]; partial: AgentId[] }
export interface RunningSession { pid: number; sessionId: string; cwd: string; entrypoint: string | null; status: string; updatedAt: number }
export type ChatState = 'stopped' | 'idle' | 'working' | 'interaction' | 'error';
export interface HubListItem { sessionId: string | null; pendingId: string | null; agent: SavedAgent; cwd: string; workspaceName: string; title: string; lastActivity: number;
  /** When the chat joined the hub: the list's order, so agents at work never move a row (lastActivity is display only). */
  addedAt: number; archived: boolean; state: ChatState;
  /** The chat runs in the hub editor (a process to Stop); `state` alone cannot say: a saved attention flag also reads 'interaction'. */
  live: boolean }
export interface TabInfo { label: string; active: boolean; column: number | undefined }
export type MessageLevel = 'info' | 'warning' | 'error';
export interface TerminalInfo { sessionId: string; busy: boolean }
export interface Showing { sessionId?: string; pendingId?: string }
/** opening: the chat of the last click, or a new chat's pending id, until that call settles. stopping: chats whose stop is running now (after any confirm). */
export interface HubSnapshot { items: HubListItem[]; showing: Showing; opening: string | null; stopping: string[]; ready: boolean; vsCode: boolean }
export type OpenOutcome = 'opened' | 'refused';
/** actions: the labels of the message's own buttons; 'OK' is drawn by the overlay. */
export interface MessageView { id: number; level: MessageLevel; text: string; actions: string[] }
