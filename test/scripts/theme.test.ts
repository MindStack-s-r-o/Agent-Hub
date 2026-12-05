import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FALLBACKS, THEME_TOKENS, resolveTheme, themeCss, titleBarColors, windowColors } from '../../scripts/theme.mjs';

const DIR = 'vendor/server/extensions/theme-defaults/themes';
const full = () => Object.fromEntries(THEME_TOKENS.map((t) => [t, '#123456']));

describe('resolveTheme', () => {
  it('follows include chains, child over parent', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'theme-'));
    try {
      writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ colors: { x: '#111', y: '#111' } }));
      writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ include: './a.json', colors: { y: '#222' } }));
      writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ include: './b.json', colors: { z: '#333' } }));
      expect(resolveTheme(path.join(dir, 'c.json'))).toEqual({ x: '#111', y: '#222', z: '#333' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('themeCss', () => {
  it('names variables like VS Code and puts dark and light in media queries', () => {
    const css = themeCss(full(), full());
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain('@media (prefers-color-scheme: light)');
    expect(css).toContain('--vscode-sideBar-background:');
    expect(css).toContain('color-scheme: light dark');
  });

  it('throws on a missing token and names it', () => {
    const { 'editor.background': _, ...dark } = full();
    expect(() => themeCss(dark, full())).toThrow(/dark.*editor.background/);
  });

  it('uses a fallback for a missing token', () => {
    const { 'widget.shadow': _, ...dark } = full();
    expect(themeCss(dark, full())).toContain('--vscode-widget-shadow: #0000005C');
  });
});

describe.skipIf(!existsSync(`${DIR}/dark_plus.json`))('bundled Dark+ and Light+ themes', () => {
  it('resolve to every token the panel uses, registry defaults filling the gaps', () => {
    const css = themeCss(resolveTheme(`${DIR}/dark_plus.json`), resolveTheme(`${DIR}/light_plus.json`));
    expect(css).toContain('--vscode-sideBar-background: #252526');
    expect(css).toContain('--vscode-button-background: #007ACC');
  });

  it('emits every new token for both modes', () => {
    const css = themeCss(resolveTheme(`${DIR}/dark_plus.json`), resolveTheme(`${DIR}/light_plus.json`));
    for (const t of ['titleBar.activeBackground', 'titleBar.activeForeground', 'list.activeSelectionBackground',
      'list.inactiveSelectionBackground', 'progressBar.background', 'list.warningForeground', 'list.errorForeground',
      'menu.background', 'menu.foreground', 'menu.selectionBackground', 'menu.selectionForeground', 'menu.separatorBackground',
      'menu.border', 'quickInputList.focusBackground', 'input.background', 'input.border', 'input.foreground',
      'notifications.background', 'notifications.foreground', 'notifications.border',
      'scrollbarSlider.background', 'scrollbarSlider.hoverBackground', 'scrollbarSlider.activeBackground'])
      expect(css.split(`--vscode-${t.replaceAll('.', '-')}:`).length, t).toBe(3); // dark block + light block
  });

  it('windowColors carries background and title bar per mode', () => {
    const darkPlus = resolveTheme(`${DIR}/dark_plus.json`);
    const lightPlus = resolveTheme(`${DIR}/light_plus.json`);
    const c = windowColors(darkPlus, lightPlus);
    expect(Object.keys(c.dark)).toEqual(['background', 'titleBar', 'titleBarFg']);
    expect(c.light.background).toBe(lightPlus['editor.background']);
  });
});

describe('titleBarColors', () => {
  it('follows the mode', () => {
    const c = { dark: { background: '#1', titleBar: '#2', titleBarFg: '#3' }, light: { background: '#4', titleBar: '#5', titleBarFg: '#6' } };
    expect(titleBarColors(c, true)).toEqual({ color: '#2', symbolColor: '#3' });
    expect(titleBarColors(c, false)).toEqual({ color: '#5', symbolColor: '#6' });
  });
});

describe('light fallbacks', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
  it('keep the secondary text readable (WCAG AA 4.5) on the side bar and on its hover color', () => {
    for (const bg of [FALLBACKS.light['sideBar.background'], '#E8E8E8']) expect(ratio(FALLBACKS.light.descriptionForeground, bg), bg).toBeGreaterThanOrEqual(4.5);
  });
});
