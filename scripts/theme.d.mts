export const THEME_TOKENS: string[];
export const FALLBACKS: { dark: Record<string, string>; light: Record<string, string> };
export function resolveTheme(file: string): Record<string, string>;
export function themeCss(dark: Record<string, string>, light: Record<string, string>): string;
export type WindowColors = { background: string; titleBar: string; titleBarFg: string };
export function windowColors(dark: Record<string, string>, light: Record<string, string>): { dark: WindowColors; light: WindowColors };
export function titleBarColors(colors: { dark: WindowColors; light: WindowColors }, dark: boolean): { color: string; symbolColor: string };
