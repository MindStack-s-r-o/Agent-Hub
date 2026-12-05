// Titles and paths come from session files: always text nodes, never markup.
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
export const icon = (name: string, extra = ''): HTMLElement => {
  const i = el('i', `codicon codicon-${name} ${extra}`.trim());
  i.setAttribute('aria-hidden', 'true');
  return i;
};
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
/** The corner under which a menu opens (CSS px, the same pixels the overlay uses). */
export const below = (e: Element): { x: number; y: number } => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.bottom) }; };
