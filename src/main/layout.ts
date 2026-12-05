export const TOP = 36, SIDEBAR = 300, GAP = 4, RADIUS = 8;
const SIDE_MIN = 180, SIDE_MAX = 600, EDITOR_MIN = 320;
export interface Rect { x: number; y: number; width: number; height: number }

/** The sidebar's width in CSS px: the saved one (SIDEBAR if none) within its limits, narrowed so the editor keeps EDITOR_MIN while the window allows it. */
export function sideWidth(pref: unknown, contentWidth: number, zoom: number): number {
  const want = typeof pref === 'number' && Number.isFinite(pref) ? pref : SIDEBAR;
  const room = contentWidth / zoom - 2 * GAP - EDITOR_MIN;
  return Math.round(Math.max(SIDE_MIN, Math.min(want, SIDE_MAX, room)));
}

/** The editor panel's rectangle in window content pixels; each edge is rounded on its own so neighbours never overlap or gap. */
export function panelBounds(content: { width: number; height: number }, zoom: number, side = SIDEBAR): Rect {
  const x = Math.round((side + GAP) * zoom), y = Math.round(TOP * zoom);
  const right = Math.round(content.width - GAP * zoom), bottom = Math.round(content.height - GAP * zoom);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}
export const zoomFactor = (level: number): number => 1.2 ** level; // VS Code's step
export const clampZoom = (level: number): number => Math.max(-3, Math.min(5, Math.round(level)));
