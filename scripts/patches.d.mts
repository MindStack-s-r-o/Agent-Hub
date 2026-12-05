export const PATCH_FILES: string[];
export function patchExtensionJs(src: string): { ok: true; out: string } | { ok: false; missing: string[] };
