export interface HubSession { sessionId: string; cwd: string; addedAt: string; archived: boolean; origin: 'created' | 'attached'; openIn: 'hub' | 'vscode' | null }
export interface HubState { port: number | null; sessions: HubSession[]; prefs: { licenseAccepted?: boolean } }
export interface SessionMeta { sessionId: string; file: string; cwd: string | null; title: string | null; entrypoint: string | null; lastActivity: number }
export interface RunningSession { pid: number; sessionId: string; cwd: string; entrypoint: string | null; status: string; updatedAt: number }
export interface HubListItem { sessionId: string | null; pendingId: string | null; cwd: string; workspaceName: string; title: string; lastActivity: number; archived: boolean; busy: boolean; openIn: 'hub' | 'vscode' | null }
export interface TabInfo { label: string; active: boolean; column: number | undefined }
