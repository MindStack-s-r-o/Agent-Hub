import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFolderHook } from '../../helper/src/folders.js';

const ID = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
const ID2 = '11111111-2222-3333-4444-555555555555';
const NO = String.raw`C:\Hub\no-folder`;
const A = String.raw`C:\A`;

let claudeDir: string, work: string;
beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ah-folders-'));
  claudeDir = path.join(root, '.claude');
  work = path.join(root, 'work');
  fs.mkdirSync(path.join(claudeDir, 'projects', 'p1'), { recursive: true });
  fs.mkdirSync(work);
});
afterEach(() => fs.rmSync(path.dirname(claudeDir), { recursive: true, force: true }));

const head = (f: string) => fs.readFileSync(f, 'utf8').slice(0, 16384);
function hook(extra: Partial<Parameters<typeof createFolderHook>[0]> = {}) {
  const report = vi.fn();
  const h = createFolderHook({ noFolder: NO, claudeDir, report, exists: fs.existsSync, readHead: head, ...extra });
  return { h, report };
}
const transcript = (id: string, lines: unknown[]) =>
  fs.writeFileSync(path.join(claudeDir, 'projects', 'p1', id + '.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

describe('createFolderHook', () => {
  it('returns the remembered folder for a known session', () => {
    const { h } = hook();
    h.remember(ID, A);
    expect(h.cwdFor(ID)).toEqual([A]);
  });

  it('resolves an unknown session from the transcript cwd, skipping lines without a usable cwd', () => {
    transcript(ID, [{ type: 'summary' }, { cwd: String.raw`C:\does\not\exist` }, { cwd: work }]);
    const { h, report } = hook();
    h.helloSeen();
    expect(h.cwdFor(ID)).toEqual([work]);
    expect(report).not.toHaveBeenCalled();
  });

  it('an id-less panel after expectNew gets that folder once, then the no-folder', () => {
    const { h } = hook();
    h.expectNew(A);
    expect(h.cwdFor(undefined)).toEqual([A]);
    expect(h.cwdFor(undefined)).toEqual([NO]);
    expect(h.takeNewUnused()).toBe(false);
  });

  it('takeNewUnused is true when expectNew was never consumed (and only once)', () => {
    const { h } = hook();
    h.expectNew(A);
    expect(h.takeNewUnused()).toBe(true);
    expect(h.takeNewUnused()).toBe(false);
    expect(h.cwdFor(undefined)).toEqual([NO]);
  });

  it('an unknown session without a transcript, or with a non-UUID id, gets the no-folder and is reported', () => {
    const { h, report } = hook();
    h.helloSeen();
    expect(h.cwdFor(ID2)).toEqual([NO]);
    const evil = String.raw`..\..\x`;
    expect(h.cwdFor(evil)).toEqual([NO]);
    expect(report.mock.calls).toEqual([[ID2], [evil]]);
  });

  it('never throws', () => {
    transcript(ID, [{ cwd: work }]);
    const { h } = hook({ readHead: () => { throw new Error('disk'); } });
    expect(h.cwdFor(ID)).toEqual([NO]);
    const { h: h2 } = hook({ report: () => { throw new Error('socket'); } });
    h2.helloSeen();
    expect(h2.cwdFor(ID2)).toEqual([NO]);
    expect(h2.cwdFor(undefined)).toEqual([NO]);
  });

  it('still reports a panel whose transcript lookup throws (after hello)', () => {
    transcript(ID, [{ cwd: work }]);
    const { h, report } = hook({ readHead: () => { throw new Error('disk'); } });
    h.helloSeen();
    expect(h.cwdFor(ID)).toEqual([NO]);
    expect(report).toHaveBeenCalledWith(ID);
    fs.rmSync(path.join(claudeDir, 'projects'), { recursive: true }); // missing ~\.claude\projects
    expect(hook().h.cwdFor(ID)).toEqual([NO]);
  });

  it('ignores a transcript cwd that is not an absolute drive directory', () => {
    transcript(ID, [{ cwd: '.' }, { cwd: path.join(work, 'nope') }]);
    const { h, report } = hook();
    h.helloSeen();
    expect(h.cwdFor(ID)).toEqual([NO]);
    expect(report).toHaveBeenCalledWith(ID);
  });

  it('openNew leaves no expectation behind when the open fails', async () => {
    const { h, report } = hook();
    h.helloSeen();
    await expect(h.openNew(A, async () => { throw new Error('open failed'); })).rejects.toThrow('open failed');
    expect(h.cwdFor(undefined)).toEqual([NO]); // not A
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('openNew resolves when the panel took the folder, and throws when it did not', async () => {
    const { h } = hook();
    let got: string[] = [];
    await h.openNew(A, async () => { got = h.cwdFor(undefined); });
    expect(got).toEqual([A]);
    await expect(h.openNew(A, async () => {})).rejects.toThrow('The chat did not take folder ' + A);
    expect(h.cwdFor(undefined)).toEqual([NO]);
  });

  it('drops stray reports before hello', () => {
    const { h, report } = hook();
    expect(h.cwdFor(ID2)).toEqual([NO]);
    expect(report).not.toHaveBeenCalled();
    h.helloSeen();
    h.cwdFor(ID2);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('keeps folders with spaces, & and diacritics unchanged', () => {
    const f = String.raw`C:\Users\x\My Projects\Žluťák & co`;
    const { h } = hook();
    h.remember(ID, f);
    h.expectNew(f);
    expect(h.cwdFor(ID)).toEqual([f]);
    expect(h.cwdFor(undefined)).toEqual([f]);
  });
});
