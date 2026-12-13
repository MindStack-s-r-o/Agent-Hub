import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { patcher as claude } from './patches.mjs';
import { patcher as codex } from './patchesCodex.mjs';

/** The patcher of each vendored extension, by the `patcher` name in vendor.json. */
export const PATCHERS = { claude, codex };

/** Every build bundles each agent's extension; there is no switch to leave one out (D42, owner). */
export const BUNDLED_AGENTS = ['claude', 'codex'];

/** The build glue hashed into the stamp beside each patcher's own code: a change here re-runs the build. */
export const BUILD_FILES = ['vendor.mjs', 'vendorLib.mjs', '../assets/mark.svg'].map((f) => fileURLToPath(new URL(f, import.meta.url)));

/** Every file whose content goes into the stamp's code hash: the build glue, then each patcher's code. */
export function codeFiles(patchers = PATCHERS) {
  return [...new Set([...BUILD_FILES, ...Object.values(patchers).flatMap((p) => p.code)])];
}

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

const PIN_FIELDS = ['key', 'version', 'dir', 'url', 'sha256', 'patcher'];

/**
 * vendor.json as `{ server, extensions: [{ key, version, dir, url, sha256, patcher }] }`. The older shape with one
 * `claude` pin is read as a list holding that extension. Throws on a malformed pin.
 */
export function readPins(raw, patchers = PATCHERS) {
  if (!raw?.server?.url || !/^[0-9a-f]{64}$/.test(raw.server.sha256 ?? '')) throw new Error('vendor.json: server needs url and sha256');
  const extensions = Array.isArray(raw.extensions) ? raw.extensions : raw.claude ? [{ key: 'claude', ...raw.claude, patcher: 'claude' }] : null;
  if (!extensions?.length) throw new Error('vendor.json: no extensions');
  for (const e of extensions) {
    const name = e?.key ?? '?';
    for (const f of PIN_FIELDS) if (typeof e?.[f] !== 'string' || !e[f]) throw new Error(`vendor.json: extension ${name} has no ${f}`);
    if (!/^[0-9a-f]{64}$/.test(e.sha256)) throw new Error(`vendor.json: extension ${name} has a malformed sha256`);
    // The folder name under vendor/extensions: a plain name, never a path.
    if (!/^[\w.@-]+$/.test(e.dir) || e.dir.startsWith('.')) throw new Error(`vendor.json: extension ${name} has a malformed dir`);
    if (!Object.hasOwn(patchers, e.patcher)) throw new Error(`vendor.json: extension ${name} names an unknown patcher ${e.patcher}`);
  }
  for (const f of ['key', 'dir']) {
    const seen = extensions.map((e) => e[f].toLowerCase()); // Windows folder names ignore case
    const twice = seen.find((v, i) => seen.indexOf(v) !== i);
    if (twice) throw new Error(`vendor.json: two extensions share the ${f} ${twice}`);
  }
  return { server: raw.server, extensions: extensions.map((e) => Object.fromEntries(PIN_FIELDS.map((f) => [f, e[f]]))) };
}

/** The agents of BUNDLED_AGENTS that `pins` does not vendor. */
export const missingAgents = (pins) => BUNDLED_AGENTS.filter((a) => !pins.extensions.some((e) => e.key === a));

/** Files a complete vendor/ holds, relative to it with forward slashes: the server's node.exe, and each extension's patched and required files. */
export function requiredVendorFiles(pins, patchers = PATCHERS) {
  return ['server/node.exe', ...pins.extensions.flatMap((e) => {
    const p = patchers[e.patcher];
    return [...p.patched, ...p.required].map((f) => `extensions/${e.dir}/${f}`);
  })];
}

/** The files of `requiredVendorFiles` that are not under `vendorDir`. */
export const missingVendorFiles = (vendorDir, pins, patchers = PATCHERS) => requiredVendorFiles(pins, patchers).filter((f) => !existsSync(path.join(vendorDir, f)));

/**
 * The hash of every patched file of every extension as it is on disk (empty when absent), by extension key and file,
 * so a damaged or hand-edited vendor/ counts as stale.
 */
export async function patchedFileHashes(extensionsDir, pins, patchers = PATCHERS) {
  const out = {};
  for (const e of pins.extensions) {
    out[e.key] = {};
    for (const f of patchers[e.patcher].patched) {
      const file = path.join(extensionsDir, e.dir, f);
      out[e.key][f] = existsSync(file) ? await sha256File(file) : '';
    }
  }
  return out;
}

export function computeStamp({ pins, helperVsixHash, patchCodeHash, patchedFiles }) {
  return createHash('sha256').update(JSON.stringify({ pins, helperVsixHash, patchCodeHash, patchedFiles })).digest('hex');
}

export function isStale(vendorDir, wanted) {
  try {
    return JSON.parse(readFileSync(path.join(vendorDir, 'stamp.json'), 'utf8')).stamp !== wanted;
  } catch {
    return true;
  }
}
