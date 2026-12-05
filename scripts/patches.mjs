import { fileURLToPath } from 'node:url';

// D7 patches applied to the Claude extension's extension.js at build time (`npm run vendor`).
const DICTATION = /isSpeechToTextEnabled\(\)\{if\((\w+)\.env\.remoteName\|\|this\.isConfined\(\)\)return!1;/;
const DICTATION_DONE = 'isSpeechToTextEnabled(){if(this.isConfined())return!1;';
const STREAMING = /includePartialMessages:!(\w+)\.env\.remoteName/;
const STREAMING_DONE = 'includePartialMessages:!0';

/** Files whose content is hashed into the vendor stamp: a change here re-runs the build. */
export const PATCH_FILES = [fileURLToPath(import.meta.url)];

/** @param {string} src @returns {{ ok: true, out: string } | { ok: false, missing: string[] }} */
export function patchExtensionJs(src) {
  const missing = [];
  let out = src;
  // Function replacers: a '$' in the replacement must not be interpreted.
  if (DICTATION.test(out)) out = out.replace(DICTATION, () => DICTATION_DONE);
  else if (!out.includes(DICTATION_DONE)) missing.push('dictation');
  if (STREAMING.test(out)) out = out.replace(STREAMING, () => STREAMING_DONE);
  else if (!out.includes(STREAMING_DONE)) missing.push('streaming');
  return missing.length ? { ok: false, missing } : { ok: true, out };
}
