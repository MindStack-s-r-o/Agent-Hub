import type { ThemePref } from './theme.js';
export interface HubSession { sessionId: string; cwd: string; addedAt: string; archived: boolean; origin: 'created' | 'attached' }
export interface HubState { port: number | null; sessions: HubSession[]; prefs: { licenseAccepted?: boolean; theme?: ThemePref } }
export interface SessionMeta { sessionId: string; file: string; cwd: string | null; title: string | null; entrypoint: string | null; lastActivity: number; apiError: boolean }
export interface RunningSession { pid: number; sessionId: string; cwd: string; entrypoint: string | null; status: string; updatedAt: number }
export type ChatState = 'stopped' | 'idle' | 'working' | 'interaction' | 'error';
export interface HubListItem { sessionId: string | null; pendingId: string | null; cwd: string; workspaceName: string; title: string; lastActivity: number; archived: boolean; state: ChatState }
export interface TabInfo { label: string; active: boolean; column: number | undefined }
