import { describe, expect, it } from 'vitest';
import { hubShortcut } from '../../src/main/shortcuts.js';

const k = (o: Partial<Parameters<typeof hubShortcut>[0]>) => hubShortcut({ type: 'keyDown', control: false, alt: false, shift: false, meta: false, key: '', code: '', ...o });

describe('hubShortcut', () => {
  it('maps the hub keys', () => {
    expect(k({ control: true, key: 'n', code: 'KeyN' })).toBe('new');
    expect(k({ control: true, key: '=', code: 'Equal' })).toBe('zoomIn');
    expect(k({ control: true, key: '+', code: 'NumpadAdd' })).toBe('zoomIn');
    expect(k({ control: true, key: '-', code: 'Minus' })).toBe('zoomOut');
    expect(k({ control: true, key: '0', code: 'Digit0' })).toBe('zoomReset');
    expect(k({ control: true, shift: true, key: 'I', code: 'KeyI' })).toBe('devtools');
    expect(k({ alt: true, key: 'f', code: 'KeyF' })).toBe('menu:file');
    expect(k({ alt: true, key: 'v', code: 'KeyV' })).toBe('menu:view');
    expect(k({ alt: true, key: 'h', code: 'KeyH' })).toBe('menu:help');
  });
  it('judges letters by the typed Latin character, else the physical key', () => {
    expect(k({ control: true, key: 'N', code: 'KeyN' })).toBe('new');
    expect(k({ control: true, key: 'т', code: 'KeyN' })).toBe('new'); // non-Latin layout
    expect(k({ control: true, key: 'z', code: 'KeyY' })).toBeNull(); // QWERTZ: typed Z, not N
    expect(k({ control: true, key: 'Dead', code: 'Equal' })).toBe('zoomIn'); // Czech layout
  });
  it('Ctrl+backtick opens a terminal, by physical key, never zoom', () => {
    expect(k({ control: true, key: '`', code: 'Backquote' })).toBe('openTerminal');
    expect(k({ control: true, key: ';', code: 'Backquote' })).toBe('openTerminal'); // Czech layout
    expect(k({ control: true, key: '0', code: 'Backquote' })).toBe('openTerminal'); // Hungarian layout: '0' key must not be zoomReset
    expect(k({ control: true, shift: true, key: '`', code: 'Backquote' })).toBeNull();
    expect(k({ alt: true, key: '`', code: 'Backquote' })).toBeNull();
  });
  it('ignores repeats, key-up, AltGr and everything else', () => {
    expect(k({ control: true, key: 'n', code: 'KeyN', isAutoRepeat: true })).toBeNull();
    expect(k({ type: 'keyUp', control: true, key: 'n', code: 'KeyN' })).toBeNull();
    expect(k({ control: true, alt: true, key: 'f', code: 'KeyF' })).toBeNull();
    expect(k({ control: true, key: 'c', code: 'KeyC' })).toBeNull();
    expect(k({ meta: true, control: true, key: 'n', code: 'KeyN' })).toBeNull();
    expect(k({ control: true, shift: true, key: 'N', code: 'KeyN' })).toBeNull();
    expect(k({ key: 'n', code: 'KeyN' })).toBeNull();
  });
});
