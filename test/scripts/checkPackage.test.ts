import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { missingFiles, missingPackageParts } from '../../scripts/checkPackage.mjs';
import { readPins, requiredVendorFiles } from '../../scripts/vendorLib.mjs';

const dirs: string[] = [];
function tree(files: string[]): string {
  fs.mkdirSync('.temp', { recursive: true });
  const dir = fs.mkdtempSync(path.join('.temp', 'checkpkg-'));
  dirs.push(dir);
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), ''); }
  return dir;
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('missingFiles', () => {
  it('is empty when the package holds every source file', () => {
    expect(missingFiles(tree(['a.js', 'node_modules/x/test/t.js']), tree(['a.js', 'node_modules/x/test/t.js', 'extra.js']))).toEqual([]);
  });
  it('lists files the package lacks, as forward-slash relative paths', () => {
    expect(missingFiles(tree(['a.js', 'node_modules/x/test/t.js', 'node_modules/y/README.md']), tree(['a.js']))).toEqual(['node_modules/x/test/t.js', 'node_modules/y/README.md']);
  });
  it('a missing package folder means every file is missing', () => {
    expect(missingFiles(tree(['a.js']), path.join('.temp', 'no-such-package'))).toEqual(['a.js']);
  });
});

describe('missingPackageParts', () => {
  const pins = () => JSON.parse(fs.readFileSync('vendor.json', 'utf8'));
  const CODEX_EXE = 'extensions/openai.chatgpt-26.51209.41427-win32-x64/bin/windows-x86_64/codex.exe';
  const full = () => requiredVendorFiles(readPins(pins()));

  it("is empty when the package holds the server, both agents' patched files and Codex's codex.exe", () => {
    expect(full()).toContain(CODEX_EXE);
    expect(missingPackageParts(tree(full()), pins())).toEqual([]);
  });

  it("names codex.exe, or a whole extension, that the package lacks", () => {
    expect(missingPackageParts(tree(full().filter((f) => f !== CODEX_EXE)), pins())).toEqual([`vendor/${CODEX_EXE}`]);
    const noClaude = full().filter((f) => !f.startsWith('extensions/anthropic.claude-code-'));
    expect(missingPackageParts(tree(noClaude), pins())).toEqual(full().filter((f) => !noClaude.includes(f)).map((f) => `vendor/${f}`));
  });

  it('names an agent that vendor.json does not pin', () => {
    const onlyClaude = { ...pins(), extensions: pins().extensions.filter((e: { key: string }) => e.key === 'claude') };
    expect(missingPackageParts(tree(full()), onlyClaude)).toEqual(['the codex extension (not in vendor.json)']);
  });
});
