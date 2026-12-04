import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomicWrite.js';

const DICTATION = /isSpeechToTextEnabled\(\)\{if\((\w+)\.env\.remoteName\|\|this\.isConfined\(\)\)return!1;/;
const DICTATION_DONE = 'isSpeechToTextEnabled(){if(this.isConfined())return!1;';
const STREAMING = /includePartialMessages:!(\w+)\.env\.remoteName/;
const STREAMING_DONE = 'includePartialMessages:!0';

export type PatchResult = { ok: true; out: string } | { ok: false; missing: string[] };

export function patchSource(src: string): PatchResult {
  const missing: string[] = [];
  let out = src;
  // Function replacers: a '$' in the replacement must not be interpreted.
  if (DICTATION.test(out)) out = out.replace(DICTATION, () => DICTATION_DONE);
  else if (!out.includes(DICTATION_DONE)) missing.push('dictation');
  if (STREAMING.test(out)) out = out.replace(STREAMING, () => STREAMING_DONE);
  else if (!out.includes(STREAMING_DONE)) missing.push('streaming');
  return missing.length ? { ok: false, missing } : { ok: true, out };
}

export async function patchExtensionDir(dir: string): Promise<{ ok: boolean; missing: string[] }> {
  const file = path.join(dir, 'extension.js');
  const src = await fs.readFile(file, 'utf8');
  const r = patchSource(src);
  if (!r.ok) return { ok: false, missing: r.missing };
  if (r.out !== src) {
    // .orig is only ever the pristine source: written once, never from an already-patched file.
    await fs.writeFile(`${file}.orig`, src, { flag: 'wx' }).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    await writeFileAtomic(file, r.out);
  }
  return { ok: true, missing: [] };
}
