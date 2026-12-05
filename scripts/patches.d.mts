export const PATCH_FILES: string[];
export const CHAT_SELECTORS: string[];
export type PatchResult = { ok: true; out: string } | { ok: false; missing: string[] };
export function patchExtensionJs(src: string): PatchResult;
export function patchWebviewJs(src: string): PatchResult;
export function patchPackageJson(pkg: Record<string, any>): Record<string, any>;
export function chatCss(selectors: string[]): string;
export function checkSelectors(webviewJs: string, selectors: string[]): string[];
export const HIDDEN_COMMANDS: string[];
