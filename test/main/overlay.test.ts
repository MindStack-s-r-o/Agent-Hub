import { describe, expect, it } from 'vitest';
import { OverlayManager } from '../../src/main/overlay.js';
import { Messages } from '../../src/main/messages.js';
import { AGENTS } from '../../src/shared/agents.js';
import type { NewSessionContent } from '../../src/shared/overlay.js';
import type { Rect } from '../../src/main/layout.js';

const fake = () => {
  const v = {
    bounds: [] as Rect[], visible: [] as boolean[], sent: [] as { content: { kind: string; menuId?: number }; message: unknown }[], raised: 0, focused: 0,
    setBounds: (r: Rect) => v.bounds.push(r), setVisible: (x: boolean) => v.visible.push(x), raise: () => { v.raised++; },
    send: (content: { kind: string; menuId?: number }, message: unknown) => v.sent.push({ content, message }), focus: () => { v.focused++; },
    hasFocus: () => v.focusedNow && v.visible.at(-1) !== false, // like Electron: a hidden view reports no focus
    focusedNow: false,
  };
  return v;
};
const make = (size = { width: 1000, height: 700 }, refocus = () => {}) => {
  const view = fake(); const messages = new Messages();
  return { view, messages, o: new OverlayManager({ view, content: () => size, messages, refocus }) };
};
const menuIdOf = (v: ReturnType<typeof fake>) => v.sent.at(-1)!.content.menuId!;

describe('OverlayManager', () => {
  it('a menu is shown only after the page says it drew, and raises the view first; the view is already window-sized while hidden', () => {
    const { view: v, o } = make();
    o.showMenu({ x: 10, y: 10 }, [{ id: 'open', label: 'Open' }], () => {});
    // The page measures the menu against its own size when the content arrives, so the size must be right by then.
    expect(v.raised).toBe(1); expect(v.bounds).toEqual([{ x: 0, y: 0, width: 1000, height: 700 }]); expect(v.visible).toEqual([]);
    o.drawn({ width: 0, height: 0 });
    expect(v.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 1000, height: 700 }); expect(v.visible.at(-1)).toBe(true); expect(v.focused).toBe(1);
  });

  it('a menu opened over a message that shows in its corner box takes the window size at once', () => {
    const { view: v, messages: m, o } = make();
    m.show('error', 'boom'); o.drawn({ width: 440, height: 80 });
    expect(v.bounds.at(-1)).toEqual({ x: 544, y: 604, width: 440, height: 80 });
    o.showMenu({ x: 10, y: 600 }, [{ id: 'open', label: 'Open' }], () => {});
    expect(v.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
  });

  it('the New Session dialog also waits for drawn, then takes focus once', () => {
    const { view: v, o } = make();
    const dialog: NewSessionContent = { kind: 'new-session', folders: [{ cwd: 'C:\\a', lastActivity: 1 }], folder: 'C:\\a', fromFolder: true, agents: AGENTS.map((a) => ({ ...a, status: { id: a.id, version: null, state: 'ready' as const } })) };
    o.showPicker(dialog);
    expect(v.raised).toBe(1); expect(v.visible).toEqual([]); expect(v.sent.at(-1)!.content).toEqual(dialog);
    o.drawn({ width: 5, height: 5 }); o.drawn({ width: 5, height: 5 });
    expect(v.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 1000, height: 700 }); expect(v.focused).toBe(1); expect(o.isOpen()).toBe(true);
  });

  it('pick runs only an action entry of the open menu, then closes and refocuses', () => {
    const ran: string[] = []; let refocused = 0;
    const { view: v, o } = make({ width: 1, height: 1 }, () => { refocused++; });
    o.showMenu({ x: 0, y: 0 }, [{ header: 'Theme' }, { id: 'copyId', label: 'Copy' }, { separator: true }], (id) => ran.push(id));
    const menuId = menuIdOf(v);
    o.pick(menuId, 0); o.pick(menuId + 1, 1); o.pick(menuId, 2); o.pick(menuId, 3); o.pick(menuId, -1); o.pick(menuId, 1.5);
    expect(ran).toEqual([]); expect(o.isOpen()).toBe(true);
    o.pick(menuId, 1);
    expect(ran).toEqual(['copyId']); expect(o.isOpen()).toBe(false); expect(refocused).toBe(1);
    expect(v.sent.at(-1)!.content).toEqual({ kind: 'none' });
    o.pick(menuId, 1); expect(ran).toEqual(['copyId']);
  });

  it('pick does nothing while a picker is open', () => {
    const ran: string[] = [];
    const { view: v, o } = make();
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], (id) => ran.push(id));
    const menuId = menuIdOf(v);
    o.showPicker({ kind: 'picker-attach' });
    o.pick(menuId, 0); expect(ran).toEqual([]);
  });

  it('opening a menu over another menu gives a new id, drops the old callback, and resets the page first', () => {
    const ran: string[] = [];
    const { view: v, o } = make();
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], () => ran.push('old'));
    const first = menuIdOf(v);
    o.showMenu({ x: 0, y: 0 }, [{ id: 'stop', label: 'Stop' }], (id) => ran.push(id));
    expect(v.sent.at(-2)!.content).toEqual({ kind: 'none' });
    o.pick(first, 0); expect(ran).toEqual([]);
    o.pick(menuIdOf(v), 0); expect(ran).toEqual(['stop']);
  });

  it('with only a message, bounds are its box bottom-right, and it never takes focus', () => {
    const { view: v, messages: m, o } = make();
    m.show('error', 'boom'); expect(v.visible.at(-1)).toBe(false); o.drawn({ width: 440, height: 90 });
    expect(v.bounds.at(-1)).toEqual({ x: 1000 - 440 - 16, y: 700 - 90 - 16, width: 440, height: 90 }); expect(v.visible.at(-1)).toBe(true); expect(v.focused).toBe(0);
    expect(o.isOpen()).toBe(false);
  });

  it('re-sends the content with the message on every change, even under the same id', () => {
    const { view: v, messages: m } = make();
    m.show('error', 'boom'); m.show('warning', 'boom');
    expect(v.sent.map((s) => s.message)).toEqual([
      expect.objectContaining({ level: 'error', text: 'boom' }), expect.objectContaining({ level: 'warning', text: 'boom' }),
    ]);
    expect(v.sent.every((s) => s.content.kind === 'none')).toBe(true);
  });

  it('a menu with a message stays full-window; closing it keeps the message at its own box', () => {
    const { view: v, messages: m, o } = make();
    m.show('error', 'boom');
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], () => {});
    o.drawn({ width: 440, height: 90 });
    expect(v.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
    o.close(); expect(v.visible.at(-1)).toBe(false); // waits for the page to report the message box again
    o.drawn({ width: 440, height: 90 });
    expect(v.bounds.at(-1)).toEqual({ x: 544, y: 594, width: 440, height: 90 }); expect(v.visible.at(-1)).toBe(true);
  });

  it('when the message goes away with nothing open, the view hides', () => {
    const { view: v, messages: m, o } = make();
    m.show('error', 'boom'); o.drawn({ width: 440, height: 90 });
    m.close(m.current()!.id);
    expect(v.visible.at(-1)).toBe(false);
    o.drawn({ width: 440, height: 90 }); expect(v.visible.at(-1)).toBe(false);
  });

  it('nothing open and no message: hidden', () => {
    const { view: v, o } = make();
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], () => {}); o.drawn({ width: 1, height: 1 });
    expect(v.visible.at(-1)).toBe(true);
    o.close(); expect(v.visible.at(-1)).toBe(false); expect(o.isOpen()).toBe(false);
  });

  it('close with nothing open does not refocus', () => {
    let refocused = 0;
    const { o } = make(undefined, () => { refocused++; });
    o.close(); expect(refocused).toBe(0);
  });

  it('a message box bigger than the window is clamped to it, and a resize moves it', () => {
    let size = { width: 300, height: 200 };
    const view = fake(); const messages = new Messages();
    const o = new OverlayManager({ view, content: () => size, messages, refocus: () => {} });
    messages.show('error', 'boom'); o.drawn({ width: 440, height: 500 });
    expect(view.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
    size = { width: 1000, height: 700 }; o.relayout();
    expect(view.bounds.at(-1)).toEqual({ x: 1000 - 440 - 16, y: 700 - 500 - 16, width: 440, height: 500 });
  });

  it('closing a message hands the keyboard back when the hidden view would keep it; not otherwise', () => {
    let refocused = 0;
    const { view: v, messages: m, o } = make(undefined, () => { refocused++; });
    m.show('error', 'boom'); o.drawn({ width: 440, height: 90 });
    m.close(m.current()!.id); expect(refocused).toBe(0); // the view never had the focus
    m.show('error', 'again'); o.drawn({ width: 440, height: 90 });
    v.focusedNow = true; // the user clicked OK in it
    m.close(m.current()!.id); expect(refocused).toBe(1);
    // A menu open meanwhile owns the focus handling: closing the message under it must not steal it.
    m.show('error', 'third'); o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], () => {}); o.drawn({ width: 440, height: 90 });
    m.close(m.current()!.id); expect(refocused).toBe(1);
  });

  it('a crash with a menu open hands focus back; with nothing open it does not', () => {
    let refocused = 0;
    const { o } = make(undefined, () => { refocused++; });
    o.crashed(); expect(refocused).toBe(0);
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], () => {}); o.crashed(); expect(refocused).toBe(1);
  });

  it('a crash hides it and a later pick does nothing', () => {
    const ran: string[] = [];
    const { view: v, o } = make();
    o.showMenu({ x: 0, y: 0 }, [{ id: 'open', label: 'Open' }], (id) => ran.push(id)); o.drawn({ width: 1, height: 1 });
    const menuId = menuIdOf(v);
    o.crashed();
    expect(v.visible.at(-1)).toBe(false); expect(o.isOpen()).toBe(false);
    o.pick(menuId, 0); expect(ran).toEqual([]);
    o.drawn({ width: 1, height: 1 }); expect(v.visible.at(-1)).toBe(false);
  });

  describe('barSwitch (pointer moves over another menu-bar name)', () => {
    const b = (x: number) => ({ x, y: 5, width: 30, height: 26 });
    const zones = { file: b(40), view: b(80), help: b(120) };
    it('answers the other name with its anchor under the name; the open name, unknown names and other content give null', () => {
      const { o } = make();
      expect(o.barSwitch('view')).toBeNull(); // nothing open
      o.showMenu({ x: 40, y: 31 }, [{ id: 'new', label: 'New' }], () => {}, { open: 'file', zones });
      expect(o.barSwitch('file')).toBeNull();
      expect(o.barSwitch('edit')).toBeNull(); expect(o.barSwitch(undefined)).toBeNull(); expect(o.barSwitch({})).toBeNull();
      expect(o.barSwitch('view')).toEqual({ name: 'view', anchor: { x: 80, y: 31 }, zones });
      o.showMenu({ x: 5, y: 5 }, [{ id: 'new', label: 'New' }], () => {}); // a row menu: no bar
      expect(o.barSwitch('view')).toBeNull();
      o.showMenu({ x: 40, y: 31 }, [{ id: 'new', label: 'New' }], () => {}, { open: 'help', zones });
      o.showPicker({ kind: 'picker-attach' });
      expect(o.barSwitch('file')).toBeNull();
    });
    it('sends the zones with the menu', () => {
      const { view: v, o } = make();
      o.showMenu({ x: 40, y: 31 }, [{ id: 'new', label: 'New' }], () => {}, { open: 'file', zones });
      expect((v.sent.at(-1)!.content as { bar?: unknown }).bar).toEqual({ open: 'file', zones });
    });
  });
});
