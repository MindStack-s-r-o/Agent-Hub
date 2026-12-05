export const THEME_TOKENS: string[];
export const FALLBACKS: { dark: Record<string, string>; light: Record<string, string> };
export function resolveTheme(file: string): Record<string, string>;
export function themeCss(dark: Record<string, string>, light: Record<string, string>): string;
export function windowBackgrounds(dark: Record<string, string>, light: Record<string, string>): { dark: string; light: string };
