import { folderKey } from './paths.js';
import type { ChatState, HubListItem } from './types.js';

export type Filter = 'all' | 'needs' | 'working';
export type TreeNode =
  | { kind: 'folder'; key: string; name: string; cwd: string; archived: boolean; collapsed: boolean }
  | { kind: 'row'; item: HubListItem }
  | { kind: 'archived'; count: number; collapsed: boolean };

/** Folder nodes under Archived get an `archived\` key prefix so collapsing a live folder leaves its archived twin open. */
function folders(items: HubListItem[], archived: boolean, collapsed: Set<string>): TreeNode[] {
  const by = new Map<string, HubListItem[]>();
  for (const i of items) by.set(folderKey(i.cwd), [...(by.get(folderKey(i.cwd)) ?? []), i]);
  // Folders by name (same name: by path), so they never move; rows inside them newest-added first.
  const byName = ([ka, a]: [string, HubListItem[]], [kb, b]: [string, HubListItem[]]) =>
    a[0]!.workspaceName.localeCompare(b[0]!.workspaceName, undefined, { sensitivity: 'base' }) || ka.localeCompare(kb);
  return [...by.entries()].sort(byName).flatMap(([k, g]) => {
    const key = archived ? `archived\\${k}` : k;
    const isCollapsed = collapsed.has(key);
    const rows = [...g].sort((a, b) => b.addedAt - a.addedAt);
    return [{ kind: 'folder', key, name: rows[0]!.workspaceName, cwd: rows[0]!.cwd, archived, collapsed: isCollapsed } as TreeNode,
      ...(isCollapsed ? [] : rows.map((item): TreeNode => ({ kind: 'row', item })))];
  });
}

const WANTED: Record<Filter, (s: ChatState) => boolean> = { all: () => true, needs: (s) => s === 'interaction', working: (s) => s === 'working' };

export function buildTree(items: HubListItem[], o: { filter: Filter; collapsed: Set<string>; archivedOpen: boolean }): TreeNode[] {
  const live = folders(items.filter((i) => !i.archived && WANTED[o.filter](i.state)), false, o.collapsed);
  const archived = items.filter((i) => i.archived);
  if (o.filter !== 'all' || !archived.length) return live;
  return [...live, { kind: 'archived', count: archived.length, collapsed: !o.archivedOpen }, ...(o.archivedOpen ? folders(archived, true, o.collapsed) : [])];
}

const WORDS: Record<ChatState, string> = { working: 'Working', interaction: 'Needs you', error: 'Error', idle: 'Idle', stopped: 'Stopped' };
export const stateWords = (s: ChatState): string => WORDS[s];

export function relTime(ts: number, now: number): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'}`;
  const days = Math.floor(hrs / 24);
  return days < 7 ? `${days} ${days === 1 ? 'day' : 'days'}` : new Date(ts).toLocaleDateString();
}

export function counts(items: HubListItem[]): { needs: number; working: number } {
  const live = items.filter((i) => !i.archived);
  return { needs: live.filter((i) => i.state === 'interaction').length, working: live.filter((i) => i.state === 'working').length };
}
