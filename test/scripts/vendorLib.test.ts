import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { patcher as claudePatcher } from '../../scripts/patches.mjs';
import { patcher as codexPatcher } from '../../scripts/patchesCodex.mjs';
import {
  BUILD_FILES, BUNDLED_AGENTS, codeFiles, computeStamp, isStale, missingAgents, missingVendorFiles, patchedFileHashes, PATCHERS, readPins,
  requiredVendorFiles, sha256File, verifyHash, type Patcher,
} from '../../scripts/vendorLib.mjs';

const dirs: string[] = [];
const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vendorlib-'));
  dirs.push(d);
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const inputs = { pins: { a: 1 }, helperVsixHash: 'h1', patchCodeHash: 'p1', patchedFiles: { claude: { 'extension.js': 'e1' }, codex: { 'package.json': 'c1' } } };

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
  it('changes when the helper vsix, the patch code, the pins or any patched file of any extension changes', () => {
    const base = computeStamp(inputs);
    expect(computeStamp({ ...inputs })).toBe(base);
    expect(computeStamp({ ...inputs, helperVsixHash: 'h2' })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchCodeHash: 'p2' })).not.toBe(base);
    expect(computeStamp({ ...inputs, pins: { a: 2 } })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchedFiles: { ...inputs.patchedFiles, claude: { 'extension.js': 'e2' } } })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchedFiles: { ...inputs.patchedFiles, codex: { 'package.json': 'c2' } } })).not.toBe(base);
    expect(computeStamp({ ...inputs, patchedFiles: { ...inputs.patchedFiles, codex: { 'package.json': '' } } })).not.toBe(base);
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

const SHA = (c: string) => c.repeat(64);
const pin = (key: string, extra: Record<string, unknown> = {}) => ({ key, version: '1.0.0', dir: `pub.${key}-1.0.0-win32-x64`, url: `https://x/${key}.vsix`, sha256: SHA('a'), patcher: key, ...extra });
const server = { url: 'https://x/server.tgz', sha256: SHA('b') };
const raw = () => ({ server, extensions: [pin('claude'), pin('codex')] });

describe('readPins', () => {
  it('reads the extension list, keeping only the pin fields', () => {
    const r = raw();
    (r.extensions[0] as Record<string, unknown>).note = 'x';
    expect(readPins(r)).toEqual({ server, extensions: [pin('claude'), pin('codex')] });
  });

  it('reads the older shape with one claude pin as a list holding it', () => {
    const { key: _k, patcher: _p, ...claude } = pin('claude');
    expect(readPins({ server, claude })).toEqual({ server, extensions: [pin('claude')] });
  });

  it('throws on a malformed pin', () => {
    const bad = (extensions: unknown[], msg: RegExp) => expect(() => readPins({ server, extensions })).toThrow(msg);
    bad([], /no extensions/);
    bad([pin('claude', { sha256: 'abc' })], /claude has a malformed sha256/);
    bad([pin('claude', { url: undefined })], /claude has no url/);
    bad([pin('claude', { version: '' })], /claude has no version/);
    for (const dir of ['../x', 'a\\b', 'a/b', '..', '']) bad([pin('claude', { dir })], /claude has (a malformed|no) dir/);
    bad([pin('claude', { patcher: 'other' })], /unknown patcher other/);
    bad([pin('claude', { patcher: 'toString' })], /unknown patcher toString/);
    bad([pin('claude'), pin('codex', { key: 'Claude' })], /share the key claude/);
    bad([pin('claude'), pin('codex', { dir: 'PUB.claude-1.0.0-win32-x64' })], /share the dir/);
    expect(() => readPins({ extensions: [pin('claude')] })).toThrow(/server/);
    expect(() => readPins(null)).toThrow(/server/);
  });

  it("vendor.json pins both agents' extensions, each in the folder its VSIX's manifest names", () => {
    const pins = readPins(JSON.parse(fs.readFileSync('vendor.json', 'utf8')));
    expect(missingAgents(pins)).toEqual([]);
    expect(BUNDLED_AGENTS).toEqual(['claude', 'codex']);
    for (const e of pins.extensions) {
      expect(e.patcher).toBe(e.key);
      expect(e.dir.endsWith(`-${e.version}-win32-x64`)).toBe(true);
      expect(new URL(e.url).pathname).toContain(`/win32-x64/${e.version}/`);
    }
  });
});

describe('missingAgents', () => {
  it('names each bundled agent that has no pin', () => {
    expect(missingAgents(readPins(raw()))).toEqual([]);
    expect(missingAgents(readPins({ server, extensions: [pin('claude')] }))).toEqual(['codex']);
  });
});

const fake = (patched: string[], required: string[] = []): Patcher => ({ code: [], patched, required, patch: async () => undefined });
const fakes = { claude: fake(['extension.js', 'webview/index.js']), codex: fake(['package.json'], ['bin/codex.exe']) };

describe('requiredVendorFiles', () => {
  it("lists the server's node.exe and each extension's patched and required files", () => {
    expect(requiredVendorFiles(readPins(raw()), fakes)).toEqual([
      'server/node.exe',
      'extensions/pub.claude-1.0.0-win32-x64/extension.js', 'extensions/pub.claude-1.0.0-win32-x64/webview/index.js',
      'extensions/pub.codex-1.0.0-win32-x64/package.json', 'extensions/pub.codex-1.0.0-win32-x64/bin/codex.exe',
    ]);
  });

  it("the real patchers require Codex's codex.exe and every file they patch", () => {
    const files = requiredVendorFiles(readPins(JSON.parse(fs.readFileSync('vendor.json', 'utf8'))));
    expect(files).toContain('extensions/openai.chatgpt-26.51209.41427-win32-x64/bin/windows-x86_64/codex.exe');
    expect(files).toContain('extensions/openai.chatgpt-26.51209.41427-win32-x64/package.json');
    expect(files).toContain('extensions/anthropic.claude-code-2.1.355-win32-x64/extension.js');
    expect(PATCHERS).toEqual({ claude: claudePatcher, codex: codexPatcher });
  });

  it('missingVendorFiles names what a vendor folder lacks', () => {
    const d = mk();
    const pins = readPins(raw());
    for (const f of requiredVendorFiles(pins, fakes)) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      fs.writeFileSync(path.join(d, f), '');
    }
    expect(missingVendorFiles(d, pins, fakes)).toEqual([]);
    fs.rmSync(path.join(d, 'extensions/pub.codex-1.0.0-win32-x64/bin/codex.exe'));
    expect(missingVendorFiles(d, pins, fakes)).toEqual(['extensions/pub.codex-1.0.0-win32-x64/bin/codex.exe']);
    fs.rmSync(path.join(d, 'extensions/pub.claude-1.0.0-win32-x64'), { recursive: true });
    expect(missingVendorFiles(d, pins, fakes)).toHaveLength(3);
  });
});

describe('patchedFileHashes', () => {
  it('hashes every patched file of every extension, empty when absent', async () => {
    const d = mk();
    const pins = readPins(raw());
    const write = (f: string, c: string) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); };
    write('pub.claude-1.0.0-win32-x64/extension.js', 'abc');
    write('pub.codex-1.0.0-win32-x64/package.json', 'abc');
    const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const first = await patchedFileHashes(d, pins, fakes);
    expect(first).toEqual({ claude: { 'extension.js': abc, 'webview/index.js': '' }, codex: { 'package.json': abc } });
    write('pub.codex-1.0.0-win32-x64/package.json', 'changed');
    const second = await patchedFileHashes(d, pins, fakes);
    expect(second.codex['package.json']).not.toBe(abc);
    const stamp = (patchedFiles: unknown) => computeStamp({ ...inputs, patchedFiles });
    expect(stamp(second)).not.toBe(stamp(first));
  });
});

describe('codeFiles', () => {
  it('hashes the build glue and each patcher\'s code once, and the files exist', () => {
    const files = codeFiles();
    for (const name of ['vendor.mjs', 'vendorLib.mjs', 'patches.mjs', 'patchesCodex.mjs']) {
      expect(files.filter((f) => f.replaceAll('\\', '/').endsWith(`scripts/${name}`))).toHaveLength(1);
    }
    expect(files.filter((f) => f.replaceAll('\\', '/').endsWith('assets/mark.svg'))).toHaveLength(1);
    expect(files.slice(0, BUILD_FILES.length)).toEqual(BUILD_FILES);
    for (const f of files) expect(fs.existsSync(f)).toBe(true);
    expect(codeFiles({ a: { ...fake([]), code: ['x'] }, b: { ...fake([]), code: ['x', 'y'] } })).toEqual([...BUILD_FILES, 'x', 'y']);
  });
});
