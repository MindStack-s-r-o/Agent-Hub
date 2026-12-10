import { describe, expect, it } from 'vitest';
import { archivedMenu, filterMenu, folderMenu, menuBar, moreMenu, rowButtons, sessionMenu, sidebarMenu, type MenuEntry, type UpdateState } from '../../src/shared/menus.js';

const ctx = { live: true, ready: true, vsCode: true };
const dev = { version: '0.1.0', update: null, board: false };
const labels = (m: MenuEntry[]) => m.map((e) => 'separator' in e ? '|' : 'header' in e ? `#${e.header}` : e.label);
const entry = (m: MenuEntry[], label: string) => m.find((e) => 'label' in e && e.label === label);

describe('menus', () => {
  it('session menu lists every action, Stop only while live, destructive last', () => {
    expect(labels(sessionMenu(ctx))).toEqual(['Open', 'Open Terminal', '|', 'Stop', 'Archive', '|', 'Open Folder in VS Code', 'Copy Session ID', '|', 'Detach']);
    expect(labels(sessionMenu({ ...ctx, live: false }))).not.toContain('Stop');
  });
  it('Open Terminal only while live and ready, never in the archived menu', () => {
    expect(labels(sessionMenu({ ...ctx, live: false }))).not.toContain('Open Terminal');
    expect(labels(sessionMenu({ ...ctx, ready: false }))).not.toContain('Open Terminal');
    expect(labels(archivedMenu(ctx))).not.toContain('Open Terminal');
    expect(entry(sessionMenu(ctx), 'Open Terminal')).toMatchObject({ id: 'openTerminal', accel: 'Ctrl+`' });
  });
  it('before the hub is ready, Stop, Archive, Unarchive and Detach are left out', () => {
    expect(labels(sessionMenu({ ...ctx, ready: false }))).toEqual(['Open', '|', 'Open Folder in VS Code', 'Copy Session ID']);
    expect(labels(archivedMenu({ ...ctx, ready: false }))).toEqual(['Unarchive and Open', '|', 'Open Folder in VS Code', 'Copy Session ID']);
  });
  it('without VS Code there is no Open Folder item and no double separator', () => {
    expect(labels(sessionMenu({ ...ctx, vsCode: false }))).toEqual(['Open', 'Open Terminal', '|', 'Stop', 'Archive', '|', 'Copy Session ID', '|', 'Detach']);
  });
  it('archived menu and its button', () => {
    expect(labels(archivedMenu(ctx))).toEqual(['Unarchive and Open', 'Unarchive', '|', 'Open Folder in VS Code', 'Copy Session ID', '|', 'Detach']);
    expect(rowButtons(archivedMenu(ctx))).toEqual(['unarchive']);
    expect(rowButtons(sessionMenu(ctx))).toEqual(['stop', 'archive']);
  });
  it('File menu shows Ponytail Board only when the board exists', () => {
    const withBoard = menuBar('file', 'system', { ...dev, board: true });
    expect(labels(withBoard)).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Ponytail Board', '|', 'Exit']);
    expect(entry(withBoard, 'Ponytail Board')).toMatchObject({ id: 'ponytailBoard' });
    expect(labels(menuBar('file', 'system', dev))).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Exit']);
  });
  it('menu bar', () => {
    expect(labels(menuBar('file', 'system', dev))).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Exit']);
    expect(labels(menuBar('view', 'dark', dev))).toEqual(['#Theme', 'System', 'Light', 'Dark', '|', 'Zoom In', 'Zoom Out', 'Reset Zoom', '|', 'Close Open Files', 'Reload Editor']);
    expect(menuBar('view', 'dark', dev).find((e) => 'id' in e && e.id === 'theme:dark')).toMatchObject({ checked: true });
    expect(menuBar('view', 'dark', dev).find((e) => 'id' in e && e.id === 'theme:light')).toMatchObject({ checked: false });
    expect(labels(menuBar('help', 'system', dev))).toEqual(['#Version 0.1.0', '|', 'Toggle Developer Tools']);
  });
  it('help menu: version header, the update item follows the updater, none in the dev build', () => {
    const help = (update: UpdateState) => labels(menuBar('help', 'system', { version: '0.2.0', update, board: false }));
    expect(help('idle')).toEqual(['#Version 0.2.0', 'Check for Updates…', '|', 'Toggle Developer Tools']);
    expect(help('checking')[1]).toBe('Checking for Updates…');
    expect(help('downloading')[1]).toBe('Downloading Update…');
    expect(help('ready')[1]).toBe('Restart to Update');
    expect(entry(menuBar('help', 'system', { version: '0.2.0', update: 'ready', board: false }), 'Restart to Update')).toMatchObject({ id: 'update' });
  });
  it('folder, filter, more, sidebar menus', () => {
    expect(labels(folderMenu('Agent-Hub', ctx))).toEqual(['New Session in Agent-Hub', '|', 'Open Folder in VS Code', 'Copy Path', '|', 'Archive Stopped Sessions']);
    expect(labels(filterMenu('needs', { needs: 1, working: 2 }))).toEqual(['#Show', 'All Sessions', 'Needs You (1)', 'Working (2)']);
    expect(filterMenu('needs', { needs: 1, working: 2 }).filter((e) => 'checked' in e && e.checked).map((e) => 'id' in e && e.id)).toEqual(['filter:needs']);
    expect(labels(moreMenu())).toEqual(['Collapse All', 'Expand All']);
    expect(labels(sidebarMenu())).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Collapse All']);
  });
  it('folder menu drops Archive Stopped and its separator before the hub is ready, and Open Folder without VS Code', () => {
    expect(labels(folderMenu('X', { ...ctx, ready: false, vsCode: false }))).toEqual(['New Session in X', '|', 'Copy Path']);
  });
  it('accelerators', () => {
    expect(entry(sessionMenu(ctx), 'Open')).toMatchObject({ accel: 'Enter' });
    expect(entry(sessionMenu(ctx), 'Detach')).toMatchObject({ accel: 'Delete' });
    expect(entry(archivedMenu(ctx), 'Unarchive and Open')).toMatchObject({ accel: 'Enter' });
    expect(entry(menuBar('file', 'system', dev), 'New Session…')).toMatchObject({ accel: 'Ctrl+N' });
    expect(entry(menuBar('view', 'system', dev), 'Zoom In')).toMatchObject({ accel: 'Ctrl+=' });
    expect(entry(menuBar('view', 'system', dev), 'Zoom Out')).toMatchObject({ accel: 'Ctrl+-' });
    expect(entry(menuBar('view', 'system', dev), 'Reset Zoom')).toMatchObject({ accel: 'Ctrl+0' });
    expect(entry(menuBar('help', 'system', dev), 'Toggle Developer Tools')).toMatchObject({ accel: 'Ctrl+Shift+I' });
  });
});
