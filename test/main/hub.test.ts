import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hub, type HubDeps } from '../../src/main/hub.js';
import { StateStore } from '../../src/main/state.js';
import { SessionIndex } from '../../src/main/sessionIndex.js';
import type { HelperConn } from '../../src/main/helperServer.js';
import type { RunningSession } from '../../src/shared/types.js';
import { folderKey } from '../../src/shared/paths.js';

const S = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const CWD = 'C:\\Repos\\Demo';

type Call = [string, unknown];
const conn = (kind: 'embedded' | 'native') => {
  const c = { kind, folder: CWD, folderKey: folderKey(CWD), windowId: 'w', calls: [] as Call[],
    call: vi.fn(async (cmd: string, args?: unknown) => { c.calls.push([cmd, args]); return undefined; }), close() {} };
  return c;
};
const run = (pid: number, sessionId: string, cwd: string, status = 'idle'): RunningSession =>
  ({ pid, sessionId, cwd, entrypoint: 'claude-vscode', status, updatedAt: 0 });

let dir: string;
let state: StateStore;
let embedded: ReturnType<typeof conn> | undefined;
let native: ReturnType<typeof conn> | undefined;
let nativeAppears: boolean;
let registry: RunningSession[];
let extensions: string[];
let confirmAnswer: number;
let d: HubDeps & { opened: string[]; urls: string[]; installed: string[]; notes: string[]; shown: string[] };
let hub: Hub;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-hub-'));
  state = await StateStore.load(path.join(dir, 'state.json'));
  state.addSession({ sessionId: S, cwd: CWD, origin: 'attached' });
  embedded = conn('embedded'); native = conn('native'); nativeAppears = true;
  registry = []; extensions = ['anthropic.claude-code', 'mindstack.agent-hub-helper']; confirmAnswer = 0;
  const opened: string[] = [], urls: string[] = [], installed: string[] = [], notes: string[] = [], shown: string[] = [];
  d = {
    state,
    index: { meta: async () => null, scanAll: async () => [], running: async () => registry },
    helpers: {
      get: (kind) => (kind === 'embedded' ? embedded : native) as unknown as HelperConn | undefined,
      waitFor: async (kind) => (kind === 'embedded' ? embedded : nativeAppears ? native : null) as unknown as HelperConn | null,
    },
    views: { show: (f) => { shown.push(f); } },
    vscode: {
      listExtensions: async () => extensions, installExtension: async (x) => { installed.push(x); },
      openFolder: async (f) => { opened.push(f); }, openUrl: async (u) => { urls.push(u); },
    },
    hubPids: async () => new Set([10]),
    helperVsix: 'helper.vsix',
    ui: { notify: (m) => { notes.push(m); }, confirm: async () => confirmAnswer },
    now: () => 1000, nativeHelperTimeoutMs: 50, embeddedHelperTimeoutMs: 50,
    opened, urls, installed, notes, shown,
  };
  hub = new Hub(d);
});

describe('openInVsCode', () => {
  it('hands the chat over through the native helper', async () => {
    expect(await hub.openInVsCode(S)).toBe('helper');
    expect(embedded!.calls).toEqual([['open', { sessionId: S }], ['closeActive', undefined]]);
    expect(d.opened).toEqual([CWD]);
    expect(native!.calls).toEqual([['open', { sessionId: S }]]);
    expect(state.state.sessions[0].openIn).toBe('vscode');
  });

  it('falls back to the vscode:// link when no native helper connects', async () => {
    nativeAppears = false;
    expect(await hub.openInVsCode(S)).toBe('link');
    expect(d.urls).toEqual(['vscode://anthropic.claude-code/open?session=' + S]);
    expect(d.notes).toHaveLength(1);
    expect(state.state.sessions[0].openIn).toBe('vscode');
  });

  it('stops without opening anything when the user declines the install', async () => {
    extensions = [];
    confirmAnswer = 1;
    expect(await hub.openInVsCode(S)).toBeNull();
    expect(d.installed).toEqual([]);
    expect(d.opened).toEqual([]);
    expect(embedded!.calls).toEqual([]);
  });

  it('installs the missing extensions on consent', async () => {
    extensions = ['anthropic.claude-code'];
    await hub.openInVsCode(S);
    expect(d.installed).toEqual(['helper.vsix']);
  });

  it('runs a double click once at a time', async () => {
    const order: string[] = [];
    d.vscode.openFolder = async () => { order.push('start'); await new Promise((r) => setTimeout(r, 20)); order.push('end'); };
    await Promise.all([hub.openInVsCode(S), hub.openInVsCode(S)]);
    expect(order).toEqual(['start', 'end', 'start', 'end']);
  });

  it('rejects ids that are not UUIDs or not in the hub', async () => {
    await expect(hub.openInVsCode('x')).rejects.toThrow();
    await expect(hub.openInVsCode(S2)).rejects.toThrow();
  });
});

describe('selectSession', () => {
  it('opens embedded and records openIn hub', async () => {
    await hub.selectSession(S);
    expect(d.shown).toEqual([CWD]);
    expect(embedded!.calls).toEqual([['open', { sessionId: S }]]);
    expect(state.state.sessions[0].openIn).toBe('hub');
  });

  it('moves a chat running in native VS Code: native open+closeActive before embedded open', async () => {
    registry = [run(99, S, CWD)];
    const order: string[] = [];
    native!.call.mockImplementation(async (c: string) => { order.push('native:' + c); });
    embedded!.call.mockImplementation(async (c: string) => { order.push('embedded:' + c); });
    await hub.selectSession(S);
    expect(order).toEqual(['native:open', 'native:closeActive', 'embedded:open']);
  });

  it('does nothing when the user cancels the move', async () => {
    registry = [run(99, S, CWD)];
    confirmAnswer = 1;
    await hub.selectSession(S);
    expect(native!.calls).toEqual([]);
    expect(embedded!.calls).toEqual([]);
  });

  it('only warns for a terminal chat and still opens it', async () => {
    registry = [run(99, S, CWD)];
    native = undefined;
    await hub.selectSession(S);
    expect(d.notes[0]).toMatch(/terminal/);
    expect(embedded!.calls).toEqual([['open', { sessionId: S }]]);
  });

  it('does not ask for a chat running in the hub', async () => {
    registry = [run(10, S, CWD)];
    const confirm = vi.spyOn(d.ui, 'confirm');
    await hub.selectSession(S);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('uses the cwd from state, and fails when the embedded helper never connects', async () => {
    embedded = undefined;
    await expect(hub.selectSession(S)).rejects.toThrow(/did not connect/);
    expect(d.shown).toEqual([CWD]);
  });
});

describe('newSession and refresh', () => {
  it('binds the new hub chat from the registry and drops the pending item', async () => {
    const id = await hub.newSession('C:\\Repos\\Demo');
    expect(embedded!.calls).toEqual([['new', undefined]]);
    expect((await hub.list()).filter((i) => i.pendingId === id)).toHaveLength(1);
    registry = [run(10, S2, 'c:\\repos\\demo')];
    const changed = vi.fn(); hub.on('changed', changed);
    await hub.refresh();
    expect(state.state.sessions).toContainEqual(expect.objectContaining({ sessionId: S2, origin: 'created' }));
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
    expect(changed).toHaveBeenCalled();
  });

  it('drops the pending item when the helper does not connect', async () => {
    embedded = undefined;
    await expect(hub.newSession(CWD)).rejects.toThrow();
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
  });

  it('adopts a hub chat that has no pending item', async () => {
    registry = [run(10, S2, CWD)];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S, S2]);
  });

  it('falls back to the newest claude-vscode jsonl when the registry misses', async () => {
    await hub.newSession(CWD);
    d.index.scanAll = async () => [{ sessionId: S2, file: '', cwd: CWD, title: null, entrypoint: 'claude-vscode', lastActivity: 2000 }];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S, S2]);
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
  });

  it('does not scan all sessions when nothing is pending', async () => {
    const scan = vi.spyOn(d.index, 'scanAll');
    await hub.refresh();
    expect(scan).not.toHaveBeenCalled();
  });
});

describe('attach, archive, detach, list, busy', () => {
  it('attaches validated sessions', async () => {
    await hub.attach([{ sessionId: S2, cwd: CWD }]);
    expect(state.state.sessions[1]).toMatchObject({ sessionId: S2, origin: 'attached' });
    await expect(hub.attach([{ sessionId: 'nope', cwd: CWD }])).rejects.toThrow();
  });

  it('archives (keeping the item) and detaches', async () => {
    await hub.setArchived(S, true);
    expect((await hub.list())[0]).toMatchObject({ sessionId: S, archived: true, workspaceName: 'Demo' });
    await hub.detach(S);
    expect(await hub.list()).toEqual([]);
  });

  it('reports busy chats from the registry, hub pids only for busySessions', async () => {
    registry = [run(10, S, CWD, 'busy'), run(99, S2, CWD, 'busy')];
    expect((await hub.list())[0].busy).toBe(true);
    expect(await hub.busySessions()).toEqual([S]);
  });
});

async function hashDir(root: string): Promise<string> {
  const h = createHash('sha256');
  for (const e of (await fs.readdir(root, { recursive: true, withFileTypes: true })).sort((a, b) => (a.parentPath + a.name).localeCompare(b.parentPath + b.name))) {
    h.update(path.join(e.parentPath, e.name));
    if (e.isFile()) h.update(await fs.readFile(path.join(e.parentPath, e.name)));
  }
  return h.digest('hex');
}

it('never writes under the Claude dir', async () => {
  const fix = path.resolve('test/fixtures');
  const before = await hashDir(fix);
  const real = new Hub({ ...d, index: new SessionIndex(fix) });
  registry = [];
  await real.attach([{ sessionId: S2, cwd: 'c:\\Repos\\demo' }]);
  await real.newSession(CWD);
  await real.refresh();
  await real.list();
  await real.selectSession(S);
  await real.openInVsCode(S);
  await real.setArchived(S, true);
  await real.detach(S);
  expect(await hashDir(fix)).toBe(before);
});
