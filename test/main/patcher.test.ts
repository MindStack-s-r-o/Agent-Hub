import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { patchExtensionDir, patchSource } from '../../src/main/patcher.js';

const SRC = 'a;isSpeechToTextEnabled(){if(X.env.remoteName||this.isConfined())return!1;b;includePartialMessages:!X.env.remoteName,c';
const OUT = 'a;isSpeechToTextEnabled(){if(this.isConfined())return!1;b;includePartialMessages:!0,c';

describe('patchSource', () => {
  it('applies both replacements, is idempotent, and names what is missing', () => {
    expect(patchSource(SRC)).toEqual({ ok: true, out: OUT });
    expect(patchSource(OUT)).toEqual({ ok: true, out: OUT });
    expect(patchSource('nothing here')).toEqual({ ok: false, missing: ['dictation', 'streaming'] });
    expect(patchSource(SRC.replace('includePartialMessages:!X.env.remoteName', 'other'))).toEqual({ ok: false, missing: ['streaming'] });
  });
});

describe('patchExtensionDir', () => {
  const dirs: string[] = [];
  const mk = (src: string) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'patcher-'));
    dirs.push(d);
    fs.writeFileSync(path.join(d, 'extension.js'), src);
    return d;
  };
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

  it('keeps a pristine .orig written once and patches extension.js', async () => {
    const d = mk(SRC);
    expect(await patchExtensionDir(d)).toEqual({ ok: true, missing: [] });
    expect(fs.readFileSync(path.join(d, 'extension.js'), 'utf8')).toBe(OUT);
    expect(fs.readFileSync(path.join(d, 'extension.js.orig'), 'utf8')).toBe(SRC);
    await patchExtensionDir(d);
    expect(fs.readFileSync(path.join(d, 'extension.js.orig'), 'utf8')).toBe(SRC);
  });

  it('does nothing when the patch does not fit', async () => {
    const d = mk('nothing here');
    expect(await patchExtensionDir(d)).toEqual({ ok: false, missing: ['dictation', 'streaming'] });
    expect(fs.existsSync(path.join(d, 'extension.js.orig'))).toBe(false);
    expect(fs.readFileSync(path.join(d, 'extension.js'), 'utf8')).toBe('nothing here');
  });
});
