import { contextBridge, ipcRenderer } from 'electron';
import type { ThemePref } from '../shared/theme.js';
import type { HubListItem, SessionMeta } from '../shared/types.js';

// The only surface the left panel gets; main validates every argument again.
const api = {
  list: (): Promise<HubListItem[]> => ipcRenderer.invoke('hub:list'),
  select: (sessionId: string): Promise<void> => ipcRenderer.invoke('hub:select', sessionId),
  new: (folder: string): Promise<void> => ipcRenderer.invoke('hub:new', folder),
  workspaces: (): Promise<{ cwd: string; lastActivity: number }[]> => ipcRenderer.invoke('hub:workspaces'),
  browseFolder: (): Promise<string | null> => ipcRenderer.invoke('hub:browseFolder'),
  attachCandidates: (): Promise<SessionMeta[]> => ipcRenderer.invoke('hub:attachCandidates'),
  attach: (ids: { sessionId: string; cwd: string }[]): Promise<void> => ipcRenderer.invoke('hub:attach', ids),
  contextMenu: (sessionId: string): Promise<void> => ipcRenderer.invoke('hub:contextMenu', sessionId),
  getTheme: (): Promise<ThemePref> => ipcRenderer.invoke('hub:getTheme'),
  setTheme: (p: ThemePref): Promise<ThemePref> => ipcRenderer.invoke('hub:setTheme', p),
  onChanged: (cb: () => void): void => { ipcRenderer.on('hub:changed', () => cb()); },
  onStatus: (cb: (text: string) => void): void => { ipcRenderer.on('hub:status', (_e, text: unknown) => cb(String(text))); },
};

export type HubApi = typeof api;
contextBridge.exposeInMainWorld('hub', api);
