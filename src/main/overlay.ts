import type { ActionId, MenuEntry } from '../shared/menus.js';
import { BAR_NAMES, type BarName, type BarZones, type Box, type OverlayContent } from '../shared/overlay.js';
import type { MessageView } from '../shared/types.js';
import type { Rect } from './layout.js';
import type { Messages } from './messages.js';

/** The slice of WebContentsView this class uses; raise = window.contentView.addChildView(view). */
export interface OverlayView {
  setBounds(r: Rect): void; setVisible(v: boolean): void; raise(): void;
  send(content: OverlayContent, message: MessageView | null): void; focus(): void;
  /** Whether the overlay page holds the keyboard (a click on a message button gives it that). */
  hasFocus(): boolean;
}

const MARGIN = 16;

/**
 * Decides where the overlay view is, whether it shows, and who has focus. The page only answers with indexes,
 * which are checked against the menu main sent. Sizes are window DIPs; the zoom conversion of the page's CSS px is the caller's.
 */
export class OverlayManager {
  private content: OverlayContent = { kind: 'none' };
  private entries: MenuEntry[] = [];
  private run: ((id: ActionId) => void) | undefined;
  private lastMenuId = 0;
  private box: { width: number; height: number } | null = null;
  private needsFocus = false;

  constructor(private readonly o: { view: OverlayView; content: () => { width: number; height: number }; messages: Messages; refocus: () => void }) {
    o.messages.on('changed', (m: MessageView | null) => {
      // Asked before the view hides (a hidden view no longer reports focus): a message closed from its own button leaves the keyboard in it.
      const keyboardLost = !m && !this.isOpen() && o.view.hasFocus();
      if (m) o.view.raise();
      this.send(); this.apply();
      if (keyboardLost) o.refocus();
    });
  }

  showMenu(anchor: { x: number; y: number }, entries: MenuEntry[], run: (id: ActionId) => void, bar?: BarZones): void {
    this.open({ kind: 'menu', menuId: ++this.lastMenuId, anchor, entries, ...(bar ? { bar } : {}) });
    this.entries = entries; this.run = run;
  }

  showPicker(kind: 'picker-new' | 'picker-attach', folders: { cwd: string; lastActivity: number }[] = []): void {
    this.open(kind === 'picker-new' ? { kind, folders } : { kind });
  }

  close(): void {
    const wasOpen = this.isOpen();
    this.reset();
    this.send(); this.apply();
    if (wasOpen) this.o.refocus();
  }

  pick(menuId: number, index: number): void {
    if (this.content.kind !== 'menu' || this.content.menuId !== menuId) return;
    const entry = Number.isInteger(index) ? this.entries[index] : undefined;
    if (!entry || !('id' in entry)) return;
    const run = this.run;
    this.close();
    run?.(entry.id);
  }

  /**
   * The pointer entered another menu-bar name while a menu-bar menu is open: what to open instead (the new name, its anchor
   * under the name, the same boxes), or null when the name is unknown, is the open one, or no menu-bar menu is open.
   */
  barSwitch(name: unknown): { name: BarName; anchor: { x: number; y: number }; zones: Record<BarName, Box> } | null {
    const c = this.content;
    if (c.kind !== 'menu' || !c.bar) return null;
    const n = BAR_NAMES.find((x) => x === name);
    if (!n || n === c.bar.open) return null;
    const b = c.bar.zones[n];
    return { name: n, anchor: { x: b.x, y: b.y + b.height }, zones: c.bar.zones };
  }

  drawn(box: { width: number; height: number }): void { this.box = box; this.apply(); }

  /** render-process-gone / unresponsive: hide and forget everything the dead page showed. */
  crashed(): void {
    const wasOpen = this.isOpen();
    this.reset(); this.o.view.setVisible(false);
    if (wasOpen) this.o.refocus();
  }

  /** The window changed size: a whole-window view or a corner message follows. */
  relayout(): void { this.apply(); }

  isOpen(): boolean { return this.content.kind !== 'none'; }

  private open(content: OverlayContent): void {
    if (this.isOpen()) this.o.view.send({ kind: 'none' }, this.o.messages.current()); // resets a same-kind picker's filter
    this.content = content; this.entries = []; this.run = undefined;
    this.box = null; this.needsFocus = true; // wait for the page to draw the new content
    // Window-sized before the page gets the content: it places a menu by its own size, which a hidden or corner-sized view gets wrong.
    this.o.view.setBounds({ x: 0, y: 0, ...this.o.content() });
    this.o.view.raise();
    this.send();
  }

  private reset(): void {
    this.content = { kind: 'none' }; this.entries = []; this.run = undefined;
    this.box = null; this.needsFocus = false;
  }

  private send(): void { this.o.view.send(this.content, this.o.messages.current()); }

  private apply(): void {
    const { view, content, messages } = this.o;
    if (this.isOpen()) {
      if (!this.box) return; // not drawn yet: stay as is, so nothing flashes unpainted
      view.setBounds({ x: 0, y: 0, ...content() });
      view.setVisible(true);
      if (this.needsFocus) { this.needsFocus = false; view.focus(); }
    } else if (messages.current() && this.box) {
      const win = content();
      const width = Math.min(this.box.width, win.width), height = Math.min(this.box.height, win.height);
      view.setBounds({ x: Math.max(0, win.width - width - MARGIN), y: Math.max(0, win.height - height - MARGIN), width, height });
      view.setVisible(true);
    } else {
      this.box = null;
      view.setVisible(false);
    }
  }
}
