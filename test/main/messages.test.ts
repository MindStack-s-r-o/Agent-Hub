import { afterEach, describe, expect, it, vi } from 'vitest';
import { Messages } from '../../src/main/messages.js';

afterEach(() => { vi.useRealTimers(); });

describe('Messages', () => {
  it('replaces the same text instead of stacking, keeps the id', () => {
    const m = new Messages(); m.show('error', 'x'); const a = m.current()!;
    m.show('error', 'x');
    expect(m.current()!.id).toBe(a.id);
  });

  it('a different text replaces the message with a new id', () => {
    const m = new Messages(); m.show('error', 'x'); const a = m.current()!;
    m.show('error', 'y');
    expect(m.current()!.text).toBe('y');
    expect(m.current()!.id).not.toBe(a.id);
  });

  it('info closes after 10 s, warning and error stay', () => {
    vi.useFakeTimers(); const m = new Messages();
    m.show('info', 'i'); vi.advanceTimersByTime(10_000);
    expect(m.current()).toBeNull();
    m.show('error', 'e'); vi.advanceTimersByTime(60_000);
    expect(m.current()?.text).toBe('e');
  });

  it('act runs the action and closes; a stale id does nothing', () => {
    const m = new Messages(); const run = vi.fn();
    m.show('warning', 'w', [{ label: 'Go', run }]);
    const { id, actions } = m.current()!;
    expect(actions).toEqual(['Go']);
    m.act(id + 1, 0);
    expect(run).not.toHaveBeenCalled();
    m.act(id, 0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(m.current()).toBeNull();
    m.act(id, 0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('emits changed on show and close; close with a stale id is ignored', () => {
    const m = new Messages(); const seen: unknown[] = []; m.on('changed', (v) => seen.push(v));
    m.show('error', 'x'); const { id } = m.current()!;
    m.close(id + 1);
    m.close(id);
    expect(seen).toEqual([{ id, level: 'error', text: 'x', actions: [] }, null]);
  });

  it('same text restarts the info timer and takes the new level', () => {
    vi.useFakeTimers(); const m = new Messages();
    m.show('info', 'i'); vi.advanceTimersByTime(6_000);
    m.show('info', 'i'); vi.advanceTimersByTime(6_000);
    expect(m.current()).not.toBeNull();
    m.show('error', 'i'); vi.advanceTimersByTime(60_000);
    expect(m.current()).toMatchObject({ text: 'i', level: 'error' });
  });
});
