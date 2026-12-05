import { readFileSync } from 'node:fs';
import path from 'node:path';

// The panel's colors come from the bundled 2026 themes at build time; this list is what left.css reads.
export const THEME_TOKENS = [
  'sideBar.background', 'sideBar.foreground', 'descriptionForeground', 'sideBar.border', 'list.hoverBackground',
  'button.secondaryBackground', 'button.secondaryForeground', 'button.secondaryHoverBackground', 'button.border',
  'button.background', 'button.foreground', 'button.hoverBackground',
  'charts.green', 'quickInput.background', 'widget.border', 'widget.shadow', 'focusBorder', 'editor.background',
];

// Tokens the theme leaves unset: VS Code's code default is black at 36 % for widget.shadow, which Dark 2026 omits.
export const FALLBACKS = { dark: { 'widget.shadow': '#0000005C' }, light: {} };

export function resolveTheme(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const parent = json.include ? resolveTheme(path.resolve(path.dirname(file), json.include)) : {};
  return { ...parent, ...json.colors };
}

const block = (mode, colors) => {
  const merged = { ...FALLBACKS[mode], ...colors };
  const missing = THEME_TOKENS.filter((t) => !merged[t]);
  if (missing.length) throw new Error(`${mode} theme is missing: ${missing.join(', ')}`);
  const vars = THEME_TOKENS.map((t) => `    --vscode-${t.replaceAll('.', '-')}: ${merged[t]};`).join('\n');
  return `@media (prefers-color-scheme: ${mode}) {\n  :root {\n${vars}\n  }\n}\n`;
};

export const themeCss = (dark, light) => `:root { color-scheme: light dark; }\n${block('dark', dark)}${block('light', light)}`;

export const windowBackgrounds = (dark, light) => ({ dark: dark['editor.background'], light: light['editor.background'] });
