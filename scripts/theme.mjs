import { readFileSync } from 'node:fs';
import path from 'node:path';

// The panel's colors come from the bundled Dark+ and Light+ themes at build time; this list is what left.css reads.
export const THEME_TOKENS = [
  'sideBar.background', 'sideBar.foreground', 'descriptionForeground', 'sideBar.border', 'list.hoverBackground',
  'button.secondaryBackground', 'button.secondaryForeground', 'button.secondaryHoverBackground', 'button.border',
  'button.background', 'button.foreground', 'button.hoverBackground',
  'charts.green', 'charts.blue', 'charts.orange', 'charts.red', 'quickInput.background', 'widget.border', 'widget.shadow', 'focusBorder', 'editor.background',
  'titleBar.activeBackground', 'titleBar.activeForeground', 'list.activeSelectionBackground', 'list.inactiveSelectionBackground',
  'progressBar.background', 'list.warningForeground', 'list.errorForeground',
  'menu.background', 'menu.foreground', 'menu.selectionBackground', 'menu.selectionForeground', 'menu.separatorBackground', 'menu.border',
  'quickInputList.focusBackground', 'input.background', 'input.border', 'input.foreground',
  'notifications.background', 'notifications.foreground', 'notifications.border',
  'scrollbarSlider.background', 'scrollbarSlider.hoverBackground', 'scrollbarSlider.activeBackground',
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
    'titleBar.activeBackground': '#3C3C3C', 'titleBar.activeForeground': '#CCCCCC', 'list.activeSelectionBackground': '#04395E',
    'list.inactiveSelectionBackground': '#37373D', 'progressBar.background': '#0E70C0', 'list.warningForeground': '#CCA700',
    'list.errorForeground': '#F88070',
    // menu.* follow dropdown.* / list.activeSelection*; the separator is foreground at 20% alpha
    'menu.background': '#3C3C3C', 'menu.foreground': '#F0F0F0', 'menu.selectionBackground': '#04395E', 'menu.selectionForeground': '#FFFFFF',
    'menu.separatorBackground': '#CCCCCC33', 'menu.border': 'transparent',
    'quickInputList.focusBackground': '#04395E', 'input.background': '#3C3C3C', 'input.border': 'transparent', 'input.foreground': '#CCCCCC',
    // notifications.* follow editorWidget.*; the border is editorWidget.background lightened by 0.3
    'notifications.background': '#252526', 'notifications.foreground': '#CCCCCC', 'notifications.border': '#303031',
    'scrollbarSlider.background': '#79797966', 'scrollbarSlider.hoverBackground': '#646464B3', 'scrollbarSlider.activeBackground': '#BFBFBF66',
  },
  light: {
    'sideBar.background': '#F3F3F3', 'sideBar.foreground': '#616161', 'descriptionForeground': '#686868', 'sideBar.border': 'transparent', // #686868: deliberate AA deviation from the registry's #717171 (4.4:1 on #F3F3F3)
    'button.secondaryBackground': '#E8E8E8', 'button.secondaryForeground': '#616161', 'button.secondaryHoverBackground': '#FFFFFF',
    'button.border': 'transparent', 'button.background': '#007ACC', 'button.foreground': '#FFFFFF', 'button.hoverBackground': '#0062A3',
    'charts.green': '#388A34', 'quickInput.background': '#F3F3F3', 'widget.shadow': '#00000029', 'focusBorder': '#0090F1',
    'charts.blue': '#0063D3', 'charts.orange': '#D18616', 'charts.red': '#E51400',
    'titleBar.activeBackground': '#DDDDDD', 'titleBar.activeForeground': '#333333', 'list.activeSelectionBackground': '#0060C0',
    'list.inactiveSelectionBackground': '#E4E6F1', 'progressBar.background': '#0E70C0', 'list.warningForeground': '#855F00',
    'list.errorForeground': '#B01011',
    'menu.background': '#FFFFFF', 'menu.foreground': '#616161', 'menu.selectionBackground': '#0060C0', 'menu.selectionForeground': '#FFFFFF',
    'menu.separatorBackground': '#61616133', 'menu.border': 'transparent',
    'quickInputList.focusBackground': '#0060C0', 'input.background': '#FFFFFF', 'input.border': 'transparent', 'input.foreground': '#616161',
    // the border is editorWidget.background darkened by 0.05
    'notifications.background': '#F3F3F3', 'notifications.foreground': '#616161', 'notifications.border': '#E7E7E7',
    'scrollbarSlider.background': '#64646466', 'scrollbarSlider.hoverBackground': '#646464B3', 'scrollbarSlider.activeBackground': '#00000099',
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

const windowMode = (c) => ({ background: c['editor.background'], titleBar: c['titleBar.activeBackground'], titleBarFg: c['titleBar.activeForeground'] });

// What the main process needs before any page loads: window background and native title-bar overlay colors, per mode (written to dist/theme.json).
export const windowColors = (dark, light) => ({
  dark: windowMode({ ...FALLBACKS.dark, ...dark }),
  light: windowMode({ ...FALLBACKS.light, ...light }),
});

export const titleBarColors = (colors, dark) => {
  const c = dark ? colors.dark : colors.light;
  return { color: c.titleBar, symbolColor: c.titleBarFg };
};
