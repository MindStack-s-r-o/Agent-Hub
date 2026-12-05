import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEME_TOKENS, resolveTheme, themeCss } from '../../scripts/theme.mjs';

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
});
