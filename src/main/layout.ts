export const TOP = 36, SIDEBAR = 300, GAP = 8, RADIUS = 8;
export interface Rect { x: number; y: number; width: number; height: number }

/** The editor panel's rectangle in window content pixels; each edge is rounded on its own so neighbours never overlap or gap. */
export function panelBounds(content: { width: number; height: number }, zoom: number): Rect {
  const x = Math.round((SIDEBAR + GAP) * zoom), y = Math.round(TOP * zoom);
  const right = Math.round(content.width - GAP * zoom), bottom = Math.round(content.height - GAP * zoom);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}
export const zoomFactor = (level: number): number => 1.2 ** level; // VS Code's step
export const clampZoom = (level: number): number => Math.max(-3, Math.min(5, Math.round(level)));
