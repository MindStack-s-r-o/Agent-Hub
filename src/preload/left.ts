import { contextBridge, ipcRenderer } from 'electron';
import type { Filter } from '../shared/listModel.js';
import type { ActionId } from '../shared/menus.js';
import type { Box } from '../shared/overlay.js';
import type { PerformanceSample, WindowsPerformanceSample } from '../shared/performance.js';
import type { ThemePref } from '../shared/theme.js';
import type { HubSnapshot, OpenOutcome } from '../shared/types.js';

export interface MenuRequest {
  kind: 'session' | 'archived' | 'pending' | 'folder' | 'sidebar' | 'filter' | 'more' | 'file' | 'view' | 'help';
  sessionId?: string; pendingId?: string; folder?: string; filter?: Filter; anchor: { x: number; y: number };
  /** With a File / View / Help menu: where the three names are, so the overlay can switch menus when the pointer moves over another name. */
  bar?: Record<'file' | 'view' | 'help', Box>;
}
export type UiEvent = 'collapseAll' | 'expandAll' | Filter | 'openMenu:file' | 'openMenu:view' | 'openMenu:help' | 'updateReady';

// The only surface the chrome page gets; main validates every argument again.
const api = {
  snapshot: (): Promise<HubSnapshot> => ipcRenderer.invoke('hub:list'),
  performanceSample: (): Promise<PerformanceSample | null> => ipcRenderer.invoke('hub:performanceSample'),
  windowsPerformance: (): Promise<WindowsPerformanceSample | null> => ipcRenderer.invoke('hub:windowsPerformance'),
  select: (sessionId: string): Promise<OpenOutcome | 'failed'> => ipcRenderer.invoke('hub:select', sessionId),
  /** Row buttons, Enter and Delete (confirm: true asks first). */
  act: (id: ActionId, target: { sessionId?: string; pendingId?: string; folder?: string; confirm?: boolean }): Promise<void> => ipcRenderer.invoke('hub:act', id, target),
  openMenu: (req: MenuRequest): Promise<void> => ipcRenderer.invoke('hub:openMenu', req),
  setCollapsed: (keys: string[]): Promise<void> => ipcRenderer.invoke('hub:setCollapsed', keys),
  prefs: (): Promise<{ collapsed: string[]; theme: ThemePref }> => ipcRenderer.invoke('hub:prefs'),
  /** Sash drag: the sidebar width wanted, in CSS px. Main clamps it and answers through onSide. */
  setSide: (width: number): void => ipcRenderer.send('hub:setSide', width),
  /** The sidebar width main laid the editor out for, in CSS px. */
  onSide: (cb: (width: number) => void): void => { ipcRenderer.on('hub:side', (_e, w: unknown) => { if (typeof w === 'number') cb(w); }); },
  onChanged: (cb: () => void): void => { ipcRenderer.on('hub:changed', () => cb()); },
  /** The editor start's progress line; null when it is done. */
  onProgress: (cb: (text: string | null) => void): void => { ipcRenderer.on('hub:progress', (_e, text: unknown) => cb(typeof text === 'string' ? text : null)); },
  onUi: (cb: (a: UiEvent) => void): void => { ipcRenderer.on('hub:ui', (_e, a: UiEvent) => cb(a)); },
  /** Alt pressed or released while the editor view has the keyboard. */
  onAlt: (cb: (down: boolean) => void): void => { ipcRenderer.on('hub:alt', (_e, down: unknown) => cb(down === true)); },
};

export type HubApi = typeof api;
contextBridge.exposeInMainWorld('hub', api);
