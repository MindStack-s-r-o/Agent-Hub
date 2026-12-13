import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareExtensionsDir } from '../../src/main/extensionsDir.js';

const STAMP = 'abc123def4567890abc123def4567890'; // only the first 12 characters name the folder

let tmp: string, vendor: string, data: string;
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-extdir-'));
  vendor = path.join(tmp, 'vendor');
  data = path.join(tmp, 'data');
  write(path.join(vendor, 'stamp.json'), JSON.stringify({ stamp: STAMP }));
  write(path.join(vendor, 'extensions', 'a.b-1.0.0', 'package.json'), '{}');
  write(path.join(vendor, 'extensions', 'c.d-2.0.0', 'deep', 'x.js'), 'x');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('prepareExtensionsDir', () => {
  it('copies vendor extensions into extensions-<stamp> once', async () => {
    const dir = await prepareExtensionsDir(vendor, data);
    expect(dir).toBe(path.join(data, 'server', 'extensions-abc123def456'));
    expect(fs.readFileSync(path.join(dir, 'c.d-2.0.0', 'deep', 'x.js'), 'utf8')).toBe('x');
    expect(fs.existsSync(path.join(dir, 'a.b-1.0.0', 'package.json'))).toBe(true);

    write(path.join(dir, 'extensions.json'), 'written by the editor'); // the server adds its own files here
    expect(await prepareExtensionsDir(vendor, data)).toBe(dir);
    expect(fs.readFileSync(path.join(dir, 'extensions.json'), 'utf8')).toBe('written by the editor');
    expect(fs.readdirSync(path.join(data, 'server'))).toEqual(['extensions-abc123def456']); // no half-copied leftovers
  });

  it('removes extensions folders of other stamps and the old unstamped one, and leaves everything else alone', async () => {
    write(path.join(data, 'server', 'extensions-000000000000', 'old.txt'), 'old');
    write(path.join(data, 'server', 'extensions', 'legacy.txt'), 'from the VS Code based hub');
    write(path.join(data, 'server', 'data', 'Machine', 'settings.json'), '{}');
    const dir = await prepareExtensionsDir(vendor, data);
    expect(fs.readdirSync(path.join(data, 'server')).sort()).toEqual(['data', path.basename(dir)]); // the unstamped `extensions` of the old hub goes too
  });

  it('keeps going when the old unstamped extensions folder cannot be deleted', async () => {
    write(path.join(data, 'server', 'extensions', 'claude.exe'), 'locked');
    const rm = vi.fn(async () => { throw Object.assign(new Error('resource busy'), { code: 'EBUSY' }); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await prepareExtensionsDir(vendor, data, undefined, rm as never);
    expect(rm).toHaveBeenCalledWith(path.join(data, 'server', 'extensions'), expect.anything());
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps going when an old extensions folder cannot be deleted', async () => {
    write(path.join(data, 'server', 'extensions-000000000000', 'claude.exe'), 'locked');
    const rm = vi.fn(async () => { throw Object.assign(new Error('resource busy'), { code: 'EBUSY' }); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const dir = await prepareExtensionsDir(vendor, data, undefined, rm as never);
    expect(rm).toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, 'a.b-1.0.0', 'package.json'))).toBe(true);
    warn.mockRestore();
  });

  it('calls onNewStamp for a new stamp only, before the copy, and a failing one does not stop the folder', async () => {
    const copied: boolean[] = [];
    const onNew = vi.fn(async () => {
      copied.push(fs.existsSync(path.join(data, 'server', 'extensions-abc123def456.partial'))); // before the copy, so the caller can show progress
      throw new Error('cache locked');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const dir = await prepareExtensionsDir(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(copied).toEqual([false]);
    expect(warn).toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, 'a.b-1.0.0', 'package.json'))).toBe(true);
    await prepareExtensionsDir(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(1); // same stamp: the folder is reused, nothing to drop
    warn.mockRestore();
  });

  it('refuses a stamp that is not a plain token', async () => {
    write(path.join(vendor, 'stamp.json'), JSON.stringify({ stamp: '..\\..\\evil' }));
    await expect(prepareExtensionsDir(vendor, data)).rejects.toThrow(/stamp/);
  });
});
