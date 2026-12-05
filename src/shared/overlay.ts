import type { MenuEntry } from './menus.js';

/** What the overlay page shows besides the message; main sends it with `overlay:show`. Send 'none' when closing. */
export type OverlayContent =
  | { kind: 'menu'; menuId: number; anchor: { x: number; y: number }; entries: MenuEntry[] }
  | { kind: 'picker-new'; folders: { cwd: string; lastActivity: number }[] }
  | { kind: 'picker-attach' }
  | { kind: 'none' };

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
