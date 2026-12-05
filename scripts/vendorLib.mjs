import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyHash(file, expected) {
  const got = await sha256File(file);
  if (got === expected) return;
  await fs.rm(file, { force: true });
  throw new Error(`Hash mismatch for ${file}: expected ${expected}, got ${got}`);
}

export function computeStamp({ pins, helperVsixHash, patchCodeHash, patchedExtensionHash }) {
  return createHash('sha256').update(JSON.stringify({ pins, helperVsixHash, patchCodeHash, patchedExtensionHash })).digest('hex');
}

export function isStale(vendorDir, wanted) {
  try {
    return JSON.parse(readFileSync(path.join(vendorDir, 'stamp.json'), 'utf8')).stamp !== wanted;
  } catch {
    return true;
  }
}
