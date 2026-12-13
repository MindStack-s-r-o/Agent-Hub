import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onNewVendorStamp, removeExtensionCopies } from '../../src/main/extensionsDir.js';

let tmp: string, vendor: string, data: string;
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const setStamp = (stamp: unknown) => write(path.join(vendor, 'stamp.json'), JSON.stringify({ stamp }));

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-extdir-'));
  vendor = path.join(tmp, 'vendor');
  data = path.join(tmp, 'data');
  setStamp('abc123def4567890abc123def4567890');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('onNewVendorStamp', () => {
  it('runs onNew on the first start and for each new stamp, not again for the same one', async () => {
    const onNew = vi.fn(async () => undefined);
    await onNewVendorStamp(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(path.join(data, 'vendor-stamp'), 'utf8')).toBe('abc123def4567890abc123def4567890');
    await onNewVendorStamp(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(1);
    setStamp('fedcba9876543210');
    await onNewVendorStamp(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(path.join(data, 'vendor-stamp'), 'utf8')).toBe('fedcba9876543210');
    expect(fs.readdirSync(data)).toEqual(['vendor-stamp']); // nothing copied
  });

  it('logs a failing onNew and still records the stamp', async () => {
    const onNew = vi.fn(async () => { throw new Error('cache locked'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await onNewVendorStamp(vendor, data, onNew);
    expect(warn).toHaveBeenCalled();
    await onNewVendorStamp(vendor, data, onNew);
    expect(onNew).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('refuses a stamp.json without a stamp, or none at all', async () => {
    setStamp('');
    await expect(onNewVendorStamp(vendor, data, async () => undefined)).rejects.toThrow(/stamp/);
    fs.rmSync(path.join(vendor, 'stamp.json'));
    await expect(onNewVendorStamp(vendor, data, async () => undefined)).rejects.toThrow();
  });
});

describe('removeExtensionCopies', () => {
  const server = () => path.join(data, 'server');

  it('removes the stamped copies, a half-made one and the old unstamped folder, and leaves everything else alone', async () => {
    write(path.join(server(), 'extensions-000000000000', 'old.txt'), 'old');
    write(path.join(server(), 'extensions-abc123def456.partial', 'x.js'), 'x');
    write(path.join(server(), 'extensions', 'legacy.txt'), 'from the VS Code based hub');
    write(path.join(server(), 'data', 'Machine', 'settings.json'), '{}');
    write(path.join(server(), 'other.txt'), '');
    await removeExtensionCopies(server());
    expect(fs.readdirSync(server()).sort()).toEqual(['data', 'other.txt']);
  });

  it('keeps going when a folder cannot be deleted (a leftover claude.exe holds it), so the next start retries it', async () => {
    write(path.join(server(), 'extensions', 'claude.exe'), 'locked');
    write(path.join(server(), 'extensions-000000000000', 'claude.exe'), 'locked');
    const rm = vi.fn(async () => { throw Object.assign(new Error('resource busy'), { code: 'EBUSY' }); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await removeExtensionCopies(server(), rm as never);
    expect(rm).toHaveBeenCalledWith(path.join(server(), 'extensions'), expect.anything());
    expect(rm).toHaveBeenCalledWith(path.join(server(), 'extensions-000000000000'), expect.anything());
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('does nothing when the server folder does not exist yet', async () => {
    await expect(removeExtensionCopies(server())).resolves.toBeUndefined();
  });
});
