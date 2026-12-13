import { describe, expect, it } from 'vitest';
import { buildTree, counts, relTime, stateWords, type TreeNode } from '../../src/shared/listModel.js';
import { folderKey } from '../../src/shared/paths.js';
import type { HubListItem } from '../../src/shared/types.js';

const item = (o: Partial<HubListItem>): HubListItem => ({ sessionId: 'id', pendingId: null, agent: 'claude', cwd: 'C:\\R\\A', workspaceName: 'A', title: 't', lastActivity: 0, addedAt: 0, archived: false, state: 'stopped', live: false, ...o });
const show = (t: TreeNode[]) => t.map((n) => n.kind === 'row' ? n.item.sessionId : n.kind === 'folder' ? `f:${n.name}:${n.archived}` : `archived:${n.count}`);
const open = { filter: 'all', collapsed: new Set<string>(), archivedOpen: true } as const;

describe('buildTree', () => {
  it('groups live rows by folder, folders alphabetically, then one Archived node grouped by folder', () => {
    const t = buildTree([item({ sessionId: '1', cwd: 'C:\\R\\A', addedAt: 1 }), item({ sessionId: '2', cwd: 'C:\\R\\B', workspaceName: 'B', addedAt: 5 }),
      item({ sessionId: '3', archived: true })], open);
    expect(show(t)).toEqual(['f:A:false', '1', 'f:B:false', '2', 'archived:1', 'f:A:true', '3']);
  });

  it('puts the most recently added row first within a folder and matches folders case-insensitively', () => {
    const t = buildTree([item({ sessionId: '1', addedAt: 1 }), item({ sessionId: '2', cwd: 'c:/r/a/', addedAt: 9 })], open);
    expect(show(t)).toEqual(['f:A:false', '2', '1']);
  });

  it('activity does not move folders or rows: rows go by the order they were added in', () => {
    const t = buildTree([item({ sessionId: '1', addedAt: 1, lastActivity: 99 }), item({ sessionId: '2', addedAt: 2 }),
      item({ sessionId: '3', cwd: 'C:\R\B', workspaceName: 'B', addedAt: 3, lastActivity: 50 }), item({ sessionId: '4', cwd: 'C:\R\C', workspaceName: 'C', addedAt: 0, lastActivity: 100 })], open);
    expect(show(t)).toEqual(['f:A:false', '2', '1', 'f:B:false', '3', 'f:C:false', '4']);
  });

  it('sorts folders by name ignoring case, live and archived alike; same names by path', () => {
    const w = (id: string, cwd: string, archived = false) => item({ sessionId: id, cwd, workspaceName: cwd.split('\\').pop()!, archived, addedAt: Number(id) });
    const t = buildTree([w('1', 'C:\\R\\beta'), w('2', 'C:\\R\\Alpha'), w('3', 'D:\\X\\App'), w('4', 'C:\\Y\\App'),
      w('5', 'C:\\R\\gamma', true), w('6', 'C:\\R\\Delta', true)], open);
    expect(show(t)).toEqual(['f:Alpha:false', '2', 'f:App:false', '4', 'f:App:false', '3', 'f:beta:false', '1', 'archived:2', 'f:Delta:true', '6', 'f:gamma:true', '5']);
  });

  it('a collapsed folder keeps its node and hides its rows; a closed Archived hides everything under it', () => {
    const items = [item({ sessionId: '1', cwd: 'C:\\R\\A', addedAt: 1 }), item({ sessionId: '2', cwd: 'C:\\R\\B', workspaceName: 'B', addedAt: 5 }), item({ sessionId: '3', archived: true })];
    const t = buildTree(items, { filter: 'all', collapsed: new Set([folderKey('C:\\R\\A')]), archivedOpen: false });
    expect(show(t)).toEqual(['f:A:false', 'f:B:false', '2', 'archived:1']);
    expect(t.find((n) => n.kind === 'folder' && n.name === 'A')).toMatchObject({ collapsed: true });
    expect(t.find((n) => n.kind === 'archived')).toMatchObject({ collapsed: true });
  });

  it('collapsing a live folder does not collapse the same folder under Archived', () => {
    const t = buildTree([item({ sessionId: '1' }), item({ sessionId: '3', archived: true })], { ...open, collapsed: new Set([folderKey('C:\\R\\A')]) });
    expect(show(t)).toEqual(['f:A:false', 'archived:1', 'f:A:true', '3']);
  });

  it('a filter keeps only matching live rows and drops the Archived node', () => {
    const t = buildTree([item({ sessionId: '1', state: 'working' }), item({ sessionId: '2', state: 'idle' }), item({ sessionId: '3', archived: true, state: 'working' })], { ...open, filter: 'working' });
    expect(t.filter((n) => n.kind === 'row').map((n) => (n as { item: HubListItem }).item.sessionId)).toEqual(['1']);
    expect(t.some((n) => n.kind === 'archived')).toBe(false);
  });

  it('the needs filter keeps interaction rows and drops folders left empty', () => {
    const t = buildTree([item({ sessionId: '1', state: 'interaction' }), item({ sessionId: '2', cwd: 'C:\\R\\B', workspaceName: 'B', state: 'idle' })], { ...open, filter: 'needs' });
    expect(show(t)).toEqual(['f:A:false', '1']);
  });

  it('no Archived node when nothing is archived', () => {
    expect(show(buildTree([item({ sessionId: '1' })], open))).toEqual(['f:A:false', '1']);
  });
});

describe('stateWords', () => {
  it('names every state', () => {
    expect(['working', 'interaction', 'error', 'idle', 'stopped'].map((s) => stateWords(s as HubListItem['state']))).toEqual(['Working', 'Needs you', 'Error', 'Idle', 'Stopped']);
  });
});

describe('counts', () => {
  it('counts live rows only', () => {
    expect(counts([item({ state: 'interaction' }), item({ state: 'working' }), item({ state: 'working' }), item({ state: 'working', archived: true }), item({ state: 'error' })])).toEqual({ needs: 1, working: 2 });
  });
});

describe('relTime', () => {
  it('says now, minutes, hours and days', () => {
    expect(relTime(0, 30_000)).toBe('now');
    expect(relTime(0, 60_000)).toBe('1 min');
    expect(relTime(0, 5 * 60_000)).toBe('5 min');
    expect(relTime(0, 3_600_000)).toBe('1 hr');
    expect(relTime(0, 3 * 3_600_000)).toBe('3 hrs');
    expect(relTime(0, 86_400_000)).toBe('1 day');
    expect(relTime(0, 2 * 86_400_000)).toBe('2 days');
  });
  it('switches to the locale date from 7 days', () => {
    expect(relTime(0, 6 * 86_400_000)).toBe('6 days');
    expect(relTime(0, 7 * 86_400_000)).toBe(new Date(0).toLocaleDateString());
  });
  it('treats a timestamp in the future as now', () => {
    expect(relTime(10_000, 0)).toBe('now');
  });
});
