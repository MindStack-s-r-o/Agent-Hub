import { readFileSync } from 'node:fs';
import path from 'node:path';

// The panel's colors come from the bundled Dark+ and Light+ themes at build time; this list is what left.css reads.
export const THEME_TOKENS = [
  'sideBar.background', 'sideBar.foreground', 'descriptionForeground', 'sideBar.border', 'list.hoverBackground',
  'button.secondaryBackground', 'button.secondaryForeground', 'button.secondaryHoverBackground', 'button.border',
  'button.background', 'button.foreground', 'button.hoverBackground',
  'charts.green', 'charts.blue', 'charts.orange', 'charts.red', 'quickInput.background', 'widget.border', 'widget.shadow', 'focusBorder', 'editor.background',
];

// Dark+/Light+ leave most of these to VS Code's color registry; these are its defaults, read from vendor/server/out/vs/code/browser/workbench/workbench.js
// (le("<token>",{dark,light})); derived ones follow the registry's rule (lighten l+l*f, darken l-l*f), a null default is transparent (spec section 7).
// Light button.secondaryBackground and secondaryHoverBackground are not registry literals: the registry derives them from Light+'s own
// list.hoverBackground (#E8E8E8), and the lightened hover color clamps to white.
export const FALLBACKS = {
  dark: {
    'sideBar.background': '#252526', 'sideBar.foreground': '#CCCCCC', 'descriptionForeground': '#CCCCCCB3', 'sideBar.border': 'transparent',
    'list.hoverBackground': '#2A2D2E', 'button.secondaryBackground': '#2A2D2E', 'button.secondaryForeground': '#CCCCCC',
    'button.secondaryHoverBackground': '#323637', 'button.border': 'transparent', 'button.background': '#0E639C',
    'button.foreground': '#FFFFFF', 'button.hoverBackground': '#1177BB', 'charts.green': '#89D185', 'quickInput.background': '#252526',
    'charts.blue': '#59A4F9', 'charts.orange': '#D18616', 'charts.red': '#F14C4C',
    'widget.shadow': '#0000005C', 'focusBorder': '#007FD4',
  },
  light: {
    'sideBar.background': '#F3F3F3', 'sideBar.foreground': '#616161', 'descriptionForeground': '#686868', 'sideBar.border': 'transparent', // #686868: deliberate AA deviation from the registry's #717171 (4.4:1 on #F3F3F3)
    'button.secondaryBackground': '#E8E8E8', 'button.secondaryForeground': '#616161', 'button.secondaryHoverBackground': '#FFFFFF',
    'button.border': 'transparent', 'button.background': '#007ACC', 'button.foreground': '#FFFFFF', 'button.hoverBackground': '#0062A3',
    'charts.green': '#388A34', 'quickInput.background': '#F3F3F3', 'widget.shadow': '#00000029', 'focusBorder': '#0090F1',
    'charts.blue': '#0063D3', 'charts.orange': '#D18616', 'charts.red': '#E51400',
  },
};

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
