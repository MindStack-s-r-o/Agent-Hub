import type { AgentView } from './agents.js';
import type { MenuEntry } from './menus.js';

export type BarName = 'file' | 'view' | 'help';
export const BAR_NAMES: readonly BarName[] = ['file', 'view', 'help'];
export type Box = { x: number; y: number; width: number; height: number };
/** Where the top bar's menu names are (CSS px, shared by the chrome and the overlay page); `open` is the one whose menu shows. */
export type BarZones = { open: BarName; zones: Record<BarName, Box> };

/** The three names' boxes as the chrome page sent them; undefined unless every one is a sane box (the page is not trusted). */
export function toBarBoxes(v: unknown): Record<BarName, Box> | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const out = {} as Record<BarName, Box>;
  for (const n of BAR_NAMES) {
    const b = (v as Record<string, unknown>)[n] as Record<string, unknown> | undefined;
    if (typeof b !== 'object' || b === null) return undefined;
    const x = Number(b.x), y = Number(b.y), width = Number(b.width), height = Number(b.height);
    if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0 || [x, y, width, height].some((d) => Math.abs(d) > 100_000)) return undefined;
    out[n] = { x, y, width, height };
  }
  return out;
}

/** What the overlay page shows besides the message; main sends it with `overlay:show`. Send 'none' when closing. */
export type OverlayContent =
  | { kind: 'menu'; menuId: number; anchor: { x: number; y: number }; entries: MenuEntry[]; bar?: BarZones }
  | NewSessionContent
  | { kind: 'picker-attach' }
  | { kind: 'none' };

/**
 * The New Session dialog. folders: the workspaces offered, most recent first; folder: the one selected when it opens (the
 * folder whose "+" was clicked, else the chat on screen's), null for none; fromFolder: opened from a folder's "+", so the
 * workspace is decided and Start takes the keyboard (else the filter does); agents: every agent with its status, startable or not.
 */
export type NewSessionContent = { kind: 'new-session'; folders: { cwd: string; lastActivity: number }[]; folder: string | null; fromFolder: boolean; agents: AgentView[] };

/** Top-left of a box of `size`, moved so it stays inside `win` (never above/left of the margin, even if too big). */
export function clampToWindow(at: { x: number; y: number }, size: { w: number; h: number }, win: { w: number; h: number }, margin = 4): { x: number; y: number } {
  const fit = (p: number, s: number, w: number) => Math.max(margin, Math.min(p, w - s - margin));
  return { x: fit(at.x, size.w, win.w), y: fit(at.y, size.h, win.h) };
}

/** Type-to-filter: every word of `query` must appear (case-insensitive) in some field. */
export function matches(query: string, ...fields: (string | null | undefined)[]): boolean {
  const hay = fields.join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** Highlight movement in a menu: `ok[i]` is true for rows that can be selected. Wraps; returns `cur` if nothing is selectable. */
export function nextSelectable(ok: boolean[], cur: number, move: 'next' | 'prev' | 'first' | 'last'): number {
  const n = ok.length;
  const from = move === 'first' ? -1 : move === 'last' ? n : cur;
  const d = move === 'prev' || move === 'last' ? -1 : 1;
  for (let k = 1; k <= n; k++) {
    const i = (((from + d * k) % n) + n) % n;
    if (ok[i]) return i;
  }
  return cur;
}
