import { contextBridge, ipcRenderer } from 'electron';
import type { OverlayContent } from '../shared/overlay.js';
import type { MessageView, SessionMeta } from '../shared/types.js';

// The only surface the overlay page gets; main validates every argument again.
const api = {
  onShow: (cb: (content: OverlayContent, message: MessageView | null) => void): void => {
    ipcRenderer.on('overlay:show', (_e, content: OverlayContent, message: MessageView | null) => cb(content, message));
  },
  drawn: (box: { width: number; height: number }): void => ipcRenderer.send('overlay:drawn', box),
  /** `index` is the position in the menu's `entries` array (separators and headers count). */
  pick: (menuId: number, index: number): void => ipcRenderer.send('overlay:pick', menuId, index),
  dismiss: (): void => ipcRenderer.send('overlay:dismiss'),
  /** The pointer moved over another menu-bar name while a menu-bar menu is open. */
  switchMenu: (name: string): void => ipcRenderer.send('overlay:switchMenu', name),
  /** The New Session dialog's Start: the folder picked and the agent (an AgentId). */
  newSession: (folder: string, agent: string): void => ipcRenderer.send('overlay:newSession', folder, agent),
  browse: (): Promise<string | null> => ipcRenderer.invoke('overlay:browse'),
  attachCandidates: (): Promise<SessionMeta[]> => ipcRenderer.invoke('overlay:attachCandidates'),
  attach: (ids: string[]): void => ipcRenderer.send('overlay:attach', ids),
  messageAction: (id: number, index: number): void => ipcRenderer.send('overlay:messageAction', id, index),
  closeMessage: (id: number): void => ipcRenderer.send('overlay:closeMessage', id),
};

export type OverlayApi = typeof api;
contextBridge.exposeInMainWorld('overlay', api);
