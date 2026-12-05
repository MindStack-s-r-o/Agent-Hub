import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeStamp, isStale, sha256File, verifyHash } from '../../scripts/vendorLib.mjs';

const dirs: string[] = [];
const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vendorlib-'));
  dirs.push(d);
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const inputs = { pins: { a: 1 }, helperVsixHash: 'h1', patchCodeHash: 'p1', patchedExtensionHash: 'e1' };

describe('verifyHash', () => {
  it('accepts a matching file and deletes one whose hash does not match', async () => {
    const f = path.join(mk(), 'x.bin');
    fs.writeFileSync(f, 'abc');
    const good = await sha256File(f);
    expect(good).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    await verifyHash(f, good);
    expect(fs.existsSync(f)).toBe(true);
    await expect(verifyHash(f, 'deadbeef')).rejects.toThrow(`Hash mismatch for ${f}: expected deadbeef, got ${good}`);
    expect(fs.existsSync(f)).toBe(false);
  });
});

describe('computeStamp', () => {
  it('changes when the helper vsix or patch code changes', () => {
    const base = computeStamp(inputs);
    expect(computeStamp({ ...inputs })).toBe(base);
    expect(computeStamp({ ...inputs, helperVsixHash: 'h2' })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchCodeHash: 'p2' })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchedExtensionHash: 'e2' })).not.toBe(base);
    expect(computeStamp({ ...inputs, pins: { a: 2 } })).not.toBe(base);
  });
});

describe('isStale', () => {
  it('is stale when stamp.json is missing or differs', () => {
    const d = mk();
    expect(isStale(d, 'abc')).toBe(true);
    fs.writeFileSync(path.join(d, 'stamp.json'), JSON.stringify({ stamp: 'abc' }));
    expect(isStale(d, 'abc')).toBe(false);
    expect(isStale(d, 'other')).toBe(true);
  });
});
