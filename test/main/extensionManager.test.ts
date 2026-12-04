import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensurePatchedClaude } from '../../src/main/extensionManager.js';
import { ServerCli, compareVersions } from '../../src/main/serverCli.js';

const GOOD = 'isSpeechToTextEnabled(){if(X.env.remoteName||this.isConfined())return!1;includePartialMessages:!X.env.remoteName';
const BAD = 'unrecognisable';
const folder = (v: string) => `anthropic.claude-code-${v}-win32-x64`;

describe('ensurePatchedClaude', () => {
  let root: string, ext: string, tmp: string;
  const installs: { id: string; dir: string }[] = [];
  const put = (dir: string, v: string, src: string) => {
    fs.mkdirSync(path.join(dir, folder(v)), { recursive: true });
    fs.writeFileSync(path.join(dir, folder(v), 'extension.js'), src);
  };
  // Fake marketplace: latest is `latest`; installing "<id>" or "<id>@<v>" drops that version's folder.
  const fakeCli = (latest: string | null, latestSrc: string) => ({
    installExtension: async (idOrVsix: string, opts?: { extensionsDir?: string }) => {
      const dir = opts?.extensionsDir ?? ext;
      installs.push({ id: idOrVsix, dir });
      if (latest === null) throw new Error('offline');
      put(dir, idOrVsix.split('@')[1] ?? latest, latestSrc);
    },
    installedVersion: (id: string, dir = ext) => new ServerCli('', ext, {}).installedVersion(id, dir),
  });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'extmgr-'));
    ext = path.join(root, 'ext');
    tmp = path.join(root, 'tmp');
    fs.mkdirSync(ext);
    installs.length = 0;
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('holds back an unpatchable update and leaves the real dir untouched', async () => {
    put(ext, '2.1.336', GOOD);
    expect(await ensurePatchedClaude(fakeCli('2.2.0', BAD), ext, tmp)).toEqual({ version: '2.1.336', patched: true, heldBack: '2.2.0', error: null });
    expect(installs.filter((i) => i.dir === ext)).toEqual([]);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('installs and patches a patchable update', async () => {
    put(ext, '2.1.336', GOOD);
    expect(await ensurePatchedClaude(fakeCli('2.2.0', GOOD), ext, tmp)).toEqual({ version: '2.2.0', patched: true, heldBack: null, error: null });
    expect(installs.filter((i) => i.dir === ext).map((i) => i.id)).toEqual(['anthropic.claude-code@2.2.0']);
    expect(fs.readFileSync(path.join(ext, folder('2.2.0'), 'extension.js'), 'utf8')).toContain('includePartialMessages:!0');
  });

  it('first install is kept even when unpatchable', async () => {
    expect(await ensurePatchedClaude(fakeCli('2.2.0', BAD), ext, tmp)).toEqual({ version: '2.2.0', patched: false, heldBack: null, error: null });
  });

  it('re-patches the current version when it is already the latest, and when offline', async () => {
    put(ext, '2.1.336', GOOD);
    expect(await ensurePatchedClaude(fakeCli('2.1.336', GOOD), ext, tmp)).toEqual({ version: '2.1.336', patched: true, heldBack: null, error: null });
    expect(await ensurePatchedClaude(fakeCli(null, GOOD), ext, tmp)).toEqual({ version: '2.1.336', patched: true, heldBack: null, error: 'offline' });
  });

  it('still re-patches the current version when the real-dir install fails', async () => {
    put(ext, '2.1.336', GOOD);
    const cli = fakeCli('2.2.0', GOOD);
    const inner = cli.installExtension;
    cli.installExtension = async (id, opts) => {
      if (opts?.extensionsDir === ext) throw new Error('download failed: boom');
      return inner(id, opts);
    };
    expect(await ensurePatchedClaude(cli, ext, tmp)).toEqual({ version: '2.1.336', patched: true, heldBack: null, error: 'download failed: boom' });
  });

  it('compares versions numerically', () => {
    expect(compareVersions('2.10.0', '2.9.0')).toBeGreaterThan(0);
    expect(compareVersions('2.1.336', '2.1.336')).toBe(0);
  });
});

describe('ServerCli.installedVersion', () => {
  it('returns the highest version from folder names', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'srvcli-'));
    for (const v of ['2.9.0', '2.10.0']) fs.mkdirSync(path.join(d, folder(v)));
    fs.mkdirSync(path.join(d, 'other.ext-9.9.9'));
    const cli = new ServerCli('', d, {});
    expect(cli.installedVersion('anthropic.claude-code')).toBe('2.10.0');
    expect(cli.installedVersion('nope.nope')).toBeNull();
    fs.rmSync(d, { recursive: true, force: true });
  });

  it('rejects option-like extension arguments', async () => {
    await expect(new ServerCli('', 'x', {}).installExtension('--force')).rejects.toThrow(/option-like/);
  });
});
