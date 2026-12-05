import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { missingFiles } from '../../scripts/checkPackage.mjs';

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
