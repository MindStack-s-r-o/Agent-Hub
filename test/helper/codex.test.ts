import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { createCodexAgent, isCodexTabInput, PANEL_TIMEOUT_MS, REGISTER_TIMEOUT_MS, LIVE_DEBOUNCE_MS, type CodexDeps, type Connection } from '../../helper/src/agents/codex.js';
import { folderKey } from '../../src/shared/paths.js';
import type { AgentStatus } from '../../src/shared/protocol.js';

const A = String.raw`C:\work\a`;
const B = String.raw`C:\work\b`;
const NO = String.raw`C:\hub\empty`;
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const T2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const T3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const CLAUDE: AgentStatus = { id: 'claude', version: '2.1.0', state: 'ready' };
type Tab = { uri: string; close: Mock<() => Promise<void>> };
const tab = (uri: string): Tab => ({ uri, close: vi.fn(async () => {}) });
const newUri = (p: string) => `openai-codex://route/extension/panel/new?agentHubPending%3D${p}`;
const localUri = (id: string) => `openai-codex://route/local/${id}`;
const uri = (s: string) => ({ toString: () => s });
const projectOf = (f: string) => ({ id: 'agent-hub-' + createHash('sha256').update(folderKey(f)).digest('hex').slice(0, 32), name: path.win32.basename(f), rootPaths: [f], createdAt: 1, updatedAt: 1 });

class Mgr {
  #n = 0;
  next = [T1];
  calls: string[] = [];
  async startConversation(p: { cwd?: string }) { this.calls.push('start'); void p; return { status: 'created', conversationId: this.next.shift() ?? `ffffffff-ffff-4fff-8fff-${String(++this.#n).padStart(12, '0')}` }; }
  async prewarmConversation() { this.calls.push('prewarm'); return { status: 'created', conversationId: T3 }; }
  async forkConversationFromLatest(p: { sourceConversationId: string }) { this.calls.push('fork ' + p.sourceConversationId); return { status: 'created', conversationId: this.next.shift() }; }
  async forkConversationFromTurn(p: { sourceConversationId: string }) { this.calls.push('forkTurn ' + p.sourceConversationId); return { status: 'created', conversationId: this.next.shift() }; }
  count() { return this.#n; }
}
// Like the extension's host: open() makes the ready result, subscribe runs the handler with open()'s result through `this`.
const makeShared = (mgr: Mgr) => ({
  connected: true,
  open: () => ({ status: 'ready', manager: mgr }),
  subscribe(cb: (r: { status: string; manager: Mgr }) => void) { cb(this.open()); return () => {}; },
});

function setup(over: Partial<CodexDeps> = {}) {
  const client = { agentLive: vi.fn(), chatStarted: vi.fn(), agentStatus: vi.fn(), strayPanel: vi.fn(), reloadEditor: vi.fn(), refusedOpen: vi.fn(), openChat: vi.fn(), openFile: vi.fn() };
  const tabs: Tab[] = [];
  // VS Code's tab URI has the query's `=` encoded (F6, S3).
  const openWith = vi.fn(async (u: string) => {
    const tab = u.replace('agentHubPending=', 'agentHubPending%3D');
    if (!tabs.some((t) => t.uri === tab)) tabs.push({ uri: tab, close: vi.fn(async () => { tabs.splice(tabs.findIndex((t) => t.uri === tab), 1); }) });
  });
  const log = vi.fn();
  const d: CodexDeps = { noFolder: NO, openWith, tabs: () => tabs, extension: () => ({ version: '26.1' }), client, log, claudeStatus: () => CLAUDE, ...over };
  const codex = createCodexAgent(d);
  let provider: Parameters<Connection['registerProvider']>[1] | undefined;
  const loaded: string[] = [];
  const conn = {
    registerProvider: vi.fn((id: string, p: NonNullable<typeof provider>) => { if (provider) throw new Error('Provider already registered: ' + id); provider = p; }),
    // The real connection resolves with the whole JSON-RPC response.
    request: vi.fn(async (method: string): Promise<unknown> => ({ id: 1, result: method === 'thread/loaded/list' ? { data: [...loaded], nextCursor: null } : {} })),
  };
  const register = (c = conn, views: object = {}) => codex.hooks.register({ connection: c, views });
  // The host's own conversation store (views.hostedManager.manager): discarding releases a thread the way Codex itself does.
  const discarded: string[] = [];
  const discard = vi.fn(async (id: string) => { discarded.push(id); });
  const codexViews = { hostedManager: { manager: { discardConversationFromCache: discard } } };
  const notify = (method: string, params: unknown) => provider!.onNotification({ method, params });
  const shared = new Mgr();
  const manager = makeShared(shared);
  // A panel the hub placed: the editor resolves its URI, the host wraps its manager.
  const panel = (u: string) => {
    const p = { webview: {} };
    codex.hooks.editor(uri(u), p);
    return p;
  };
  const managerOf = (p: { webview: object }) => {
    const wrapped = codex.hooks.forPanel(p, 'appServerManagers', manager) as typeof manager;
    let m!: Mgr;
    wrapped.subscribe((r) => { m = r.manager; });
    return m;
  };
  const advance = (ms = LIVE_DEBOUNCE_MS) => vi.advanceTimersByTimeAsync(ms);
  return { codex, d, client, tabs, openWith, log, conn, loaded, register, notify, panel, managerOf, shared, advance, discard, discarded, codexViews, provider: () => provider! };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it.runIf(process.platform === 'win32')('routes Codex file links from each panel to its own chat folder', async () => {
  const h = setup();
  h.register();
  const file = path.resolve('package.json');
  const open = vi.fn(async (_request: { cwd?: string }, launch: (file: string, line: number) => Promise<boolean>) => launch(file, 12));
  const original = { open };
  type PanelOpenIn = { open(request: { cwd?: string }): Promise<boolean> };
  const p1 = h.codex.newChat(A, P1);
  const p2 = h.codex.newChat(B, P2);
  const openA = h.codex.hooks.forPanel(h.panel(newUri(P1)), 'openIn', original) as PanelOpenIn;
  const openB = h.codex.hooks.forPanel(h.panel(newUri(P2)), 'openIn', original) as PanelOpenIn;
  await Promise.all([p1, p2]);
  expect(await openA.open({})).toBe(true);
  expect(await openB.open({ cwd: A })).toBe(true);
  expect(open.mock.calls.map(([r]) => r.cwd)).toEqual([A, A]);
  expect(h.client.openFile.mock.calls).toEqual([[A, file, 12], [B, file, 12]]);
  expect(h.codex.hooks.forPanel({ webview: {} }, 'openIn', original)).toBeUndefined();
});

it('offers a missed relative link to the hub with the originating Codex thread', async () => {
  const h = setup();
  h.register();
  const pending = h.codex.newChat(A, P1);
  const panel = h.panel(newUri(P1));
  await pending;
  await h.managerOf(panel).startConversation({ cwd: A });
  const request = { path: 'src/InvoicesPage.tsx', line: 28 };
  const original = { open: vi.fn(async (_args: typeof request & { target?: string }) => ({ success: false })) };
  const service = h.codex.hooks.forPanel(panel, 'openIn', original) as typeof original;

  expect(await service.open(request)).toEqual({ success: true });
  expect(h.client.openFile.mock.calls).toEqual([[A, path.win32.resolve(A, request.path), 28, request.path, T1]]);
  h.client.openFile.mockClear();
  expect(await service.open({ ...request, path: path.win32.resolve(A, request.path) })).toEqual({ success: false });
  expect(await service.open({ ...request, target: 'fileManager' })).toEqual({ success: false });
  expect(h.client.openFile).not.toHaveBeenCalled();
});

describe('new chats', () => {
  it('newChat opens the pending URI and resolves when that panel resolves', async () => {
    const h = setup();
    const done = vi.fn();
    const p = h.codex.newChat(A, P1).then(done);
    expect(h.openWith).toHaveBeenCalledWith('openai-codex://route/extension/panel/new?agentHubPending=' + P1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).not.toHaveBeenCalled();
    h.codex.hooks.editor(uri(newUri(P1)), { webview: {} });
    await p;
    expect(done).toHaveBeenCalled();
  });

  it('newChat for a chat whose panel is open only brings its tab forward', async () => {
    const h = setup();
    void h.codex.newChat(A, P1);
    h.panel(newUri(P1)); // the editor resolves once: a second openWith reveals the tab without the hook
    await h.codex.newChat(A, P1);
    expect(h.openWith).toHaveBeenLastCalledWith(newUri(P1));
    expect(h.tabs).toHaveLength(1);
  });

  it('closeNew closes the tab of an unused chat only, never of one that has its thread', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    void h.codex.newChat(A, P2);
    h.panel(newUri(P1));
    const m2 = h.managerOf(h.panel(newUri(P2)));
    await m2.startConversation({ cwd: A });
    await h.codex.closeNew(P2);
    expect(h.tabs.map((t) => t.uri)).toEqual([newUri(P1), newUri(P2)]);
    await h.codex.closeNew(P1);
    expect(h.tabs.map((t) => t.uri)).toEqual([newUri(P2)]);
  });

  it('a first message sent while closeNew runs is released, not reported as a chat', async () => {
    const h = setup();
    h.register(h.conn, h.codexViews);
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    const starting = m.startConversation({ cwd: A });
    const closing = h.codex.closeNew(P1);
    await starting;
    await closing;
    expect(h.discarded).toEqual([T1]);
    expect(h.client.chatStarted).not.toHaveBeenCalled();
    h.notify('thread/started', { thread: { id: T1, cwd: A, status: { type: 'idle' } } });
    await h.advance();
    expect(h.client.agentLive.mock.lastCall![0]).toEqual([]);
  });

  it('newChat throws "The chat did not take folder" after 10 s and leaves no pending', async () => {
    const h = setup();
    const p = h.codex.newChat(A, P1);
    const failed = expect(p).rejects.toThrow('The chat did not take folder ' + A);
    await vi.advanceTimersByTimeAsync(PANEL_TIMEOUT_MS);
    await failed;
    // a panel arriving later is no longer the hub's: it is a stray, and gets the empty folder
    const late = { webview: {} };
    h.codex.hooks.editor(uri(newUri(P1)), late);
    const roots = h.codex.hooks.forPanel(late, 'workspaceRoots', { read: async () => ({ roots: [] }) }) as { read(): Promise<{ roots: string[] }> };
    expect((await roots.read()).roots).toEqual([NO]);
  });

  it('two new panels in one folder each bind their own pendingId at startConversation, in the order the users type', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    void h.codex.newChat(A, P2);
    const p1 = h.panel(newUri(P1));
    const p2 = h.panel(newUri(P2));
    const m1 = h.managerOf(p1);
    const m2 = h.managerOf(p2);
    h.shared.next = [T2, T1];
    await m2.startConversation({ cwd: A });
    await m1.startConversation({ cwd: A });
    expect(h.client.chatStarted.mock.calls).toEqual([[{ sessionId: T2, folder: A, pendingId: P2 }], [{ sessionId: T1, folder: A, pendingId: P1 }]]);
  });

  it('never binds an ephemeral thread', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    h.notify('thread/started', { thread: { id: T1, cwd: A, ephemeral: true } });
    await m.startConversation({ cwd: A });
    expect(h.client.chatStarted).not.toHaveBeenCalled();
  });

  it('a prewarm binds nothing', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    await expect(m.prewarmConversation()).resolves.toMatchObject({ conversationId: T3 });
    expect(h.client.chatStarted).not.toHaveBeenCalled();
  });

  it('a second startConversation in a bound panel reports replaces', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    h.shared.next = [T1, T2];
    await m.startConversation({ cwd: A });
    await m.startConversation({ cwd: A });
    expect(h.client.chatStarted.mock.calls).toEqual([[{ sessionId: T1, folder: A, pendingId: P1 }], [{ sessionId: T2, folder: A, replaces: T1 }]]);
  });

  it('a chat opened by the hub that starts another thread reports replaces, and a cwd mismatch is logged but still binds', async () => {
    const h = setup();
    h.register();
    await h.codex.open(T1, A);
    const m = h.managerOf(h.panel(localUri(T1)));
    h.shared.next = [T2];
    await m.startConversation({ cwd: B });
    expect(h.client.chatStarted.mock.calls).toEqual([[{ sessionId: T2, folder: A, replaces: T1 }]]);
    expect(h.log.mock.calls.some(([s]) => /cwd/.test(s))).toBe(true);
  });

  it("keeps a panel's thread by panel after replaces", async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    h.shared.next = [T1, T2];
    await m.startConversation({ cwd: A });
    await m.startConversation({ cwd: A });
    h.tabs.splice(0, h.tabs.length, { uri: newUri(P1), close: vi.fn(async () => {}) });
    await h.codex.close(T1); // no longer this panel's thread
    expect(h.tabs[0].close).not.toHaveBeenCalled();
    await h.codex.close(T2); // the tab URI still names the pending id
    expect(h.tabs[0].close).toHaveBeenCalledTimes(1);
  });
});

describe('C1 and strays', () => {
  it("C1 answers the panel's folder as its one project and passes other calls through with the target as this", async () => {
    const h = setup();
    void h.codex.newChat(A, P1);
    const p = h.panel(newUri(P1));
    const proj = projectOf(A);
    type Orig = { readLocalProjects(): Promise<unknown>; readSelection(): Promise<unknown>; count(): number; read(k: string, x?: number): Promise<unknown> };
    class Original {
      #n = 7;
      async readLocalProjects() { return { other: 1 }; }
      async readSelection() { return null; }
      count() { return this.#n; }
      async read(k: string, x?: number) { return { value: [k, x] }; }
      async readRoots() { return { roots: ['elsewhere'], keep: true }; }
    }
    const catalog = h.codex.hooks.forPanel(p, 'projectCatalog', new Original()) as Orig;
    await expect(catalog.readLocalProjects()).resolves.toEqual({ [proj.id]: proj });
    await expect(catalog.readSelection()).resolves.toEqual({ type: 'local', projectId: proj.id });
    expect(catalog.count()).toBe(7);
    const state = h.codex.hooks.forPanel(p, 'applicationState', new Original()) as Orig;
    await expect(state.read('local-projects')).resolves.toEqual({ value: { [proj.id]: proj } });
    await expect(state.read('selected-project')).resolves.toEqual({ value: { type: 'local', projectId: proj.id } });
    await expect(state.read('other', 3)).resolves.toEqual({ value: ['other', 3] });
    // like the extension's: read(r, n) hands n on, and the roots read destructures it
    const roots = h.codex.hooks.forPanel(p, 'workspaceRoots', { read: async (_r: unknown, { canonicalizeRoots }: { canonicalizeRoots: boolean }) => ({ roots: ['elsewhere'], keep: canonicalizeRoots }) }) as { read(r: unknown, n: { canonicalizeRoots: boolean }): Promise<unknown> };
    await expect(roots.read(undefined, { canonicalizeRoots: true })).resolves.toEqual({ roots: [A], keep: true });
    expect(h.codex.hooks.forPanel(p, 'somethingElse', {})).toBeUndefined();
  });

  it('an opened chat answers the folder open() remembered; two panels in two folders answer their own', async () => {
    const h = setup();
    await h.codex.open(T1, B);
    void h.codex.newChat(A, P1);
    const pa = h.panel(newUri(P1));
    const pb = h.panel(localUri(T1));
    const read = (p: object) => (h.codex.hooks.forPanel(p, 'projectCatalog', { readLocalProjects: async () => ({}) }) as { readLocalProjects(): Promise<Record<string, { rootPaths: string[] }>> }).readLocalProjects();
    expect(Object.values(await read(pa))[0].rootPaths).toEqual([A]);
    expect(Object.values(await read(pb))[0].rootPaths).toEqual([B]);
  });

  it('a stray panel gets the no-folder project and is reported once, after hello only', async () => {
    const h = setup();
    const early = h.panel(localUri(T3));
    h.codex.hooks.forPanel(early, 'projectCatalog', {});
    expect(h.client.strayPanel).not.toHaveBeenCalled();
    await h.codex.onHello();
    const late = h.panel(localUri(T2));
    const cat = h.codex.hooks.forPanel(late, 'projectCatalog', { readLocalProjects: async () => ({}) }) as { readLocalProjects(): Promise<Record<string, { rootPaths: string[] }>> };
    expect(Object.values(await cat.readLocalProjects())[0].rootPaths).toEqual([NO]);
    h.codex.hooks.forPanel(late, 'workspaceRoots', {});
    h.codex.hooks.forPanel(late, 'applicationState', {});
    // a panel the editor hook never saw (Codex's Diff, Plan, Settings) is not a chat: not reported, and it still gets the empty folder
    const side = { webview: {} };
    h.codex.hooks.forPanel(side, 'projectCatalog', {});
    const sideRoots = h.codex.hooks.forPanel(side, 'workspaceRoots', { read: async () => ({ roots: [] }) }) as { read(): Promise<{ roots: string[] }> };
    expect((await sideRoots.read()).roots).toEqual([NO]);
    h.codex.hooks.forPanel(early, 'applicationState', {}); // the early stray is still open: now reported
    expect(h.client.strayPanel.mock.calls).toEqual([[undefined, 'codex'], [undefined, 'codex']]);
  });
});

describe('threads', () => {
  const started = (h: ReturnType<typeof setup>, id: string, cwd = A, extra: object = {}) => h.notify('thread/started', { thread: { id, cwd, ...extra } });
  const lastLive = (h: ReturnType<typeof setup>) => h.client.agentLive.mock.calls.at(-1)!;

  it('reports waiting until the Codex option picker completes even without a waiting flag', async () => {
    const h = setup();
    h.register();
    started(h, T1);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    h.provider().onRequest({ id: 8, method: 'item/tool/call', params: {
      threadId: T1, turnId: 'turn-1', callId: 'option-picker', namespace: 'codex_app', tool: 'request_option_picker',
      arguments: { question: 'Which color?', options: [{ label: 'Red' }, { label: 'Blue' }] },
    } });
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    await h.advance();
    expect(lastLive(h)[0]).toEqual([{ id: T1, cwd: A, status: 'waiting', hubPlaced: false }]);

    h.notify('item/completed', { threadId: T1, turnId: 'turn-1', item: { id: 'option-picker', type: 'dynamicToolCall' } });
    await h.advance();
    expect(lastLive(h)[0]).toEqual([{ id: T1, cwd: A, status: 'busy', hubPlaced: false }]);
  });

  it('maps thread statuses: approval → waiting, active → busy, systemError → error, idle, notLoaded → gone', async () => {
    const h = setup();
    h.register();
    started(h, T1);
    const status = async (type: string, activeFlags: string[] = []) => {
      h.notify('thread/status/changed', { threadId: T1, status: { type, activeFlags } });
      await h.advance();
      return lastLive(h)[0].map((t: { status: string }) => t.status);
    };
    expect(await status('active', ['waitingOnApproval'])).toEqual(['waiting']);
    expect(await status('active', ['waitingOnUserInput'])).toEqual(['waiting']);
    expect(await status('active')).toEqual(['busy']);
    expect(await status('systemError')).toEqual(['error']);
    expect(await status('idle')).toEqual(['idle']);
    expect(await status('notLoaded')).toEqual([]);
  });

  it('never lists an ephemeral thread', async () => {
    const h = setup();
    h.register();
    started(h, T1, A, { ephemeral: true });
    started(h, T2);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    await h.advance();
    expect(lastLive(h)[0].map((t: { id: string }) => t.id)).toEqual([T2]);
  });

  it('ignores status notifications for a thread it never saw start', async () => {
    const h = setup();
    h.register();
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    h.notify('turn/started', { threadId: T1, turn: { id: 'x' } });
    await h.advance(1000);
    expect(h.client.agentLive).not.toHaveBeenCalled();
  });

  it('debounces agentLive to one push per 150 ms with openPending', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    h.panel(newUri(P1));
    started(h, T1);
    started(h, T2, B);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    await h.advance(LIVE_DEBOUNCE_MS - 1);
    expect(h.client.agentLive).not.toHaveBeenCalled();
    await h.advance(1);
    expect(h.client.agentLive.mock.calls).toEqual([[[{ id: T1, cwd: A, status: 'busy', hubPlaced: false }, { id: T2, cwd: B, status: 'idle', hubPlaced: false }], [P1]]]);
    started(h, T3);
    await h.advance(LIVE_DEBOUNCE_MS);
    expect(h.client.agentLive).toHaveBeenCalledTimes(2);
  });

  it('a pending chat leaves openPending when its tab closes', async () => {
    const h = setup();
    h.register();
    void h.codex.newChat(A, P1);
    const disposers: (() => void)[] = [];
    const p = { webview: {}, onDidDispose: (f: () => void) => { disposers.push(f); } };
    h.codex.hooks.editor(uri(newUri(P1)), p);
    started(h, T1);
    await h.advance();
    expect(lastLive(h)[1]).toEqual([P1]);
    disposers[0]();
    await h.advance();
    expect(lastLive(h)[1]).toEqual([]);
  });

  it('a thread takes its panel folder when it has no cwd of its own, and is left out with neither; hubPlaced follows the hub', async () => {
    const h = setup();
    h.register();
    await h.codex.open(T1, A);
    h.notify('thread/started', { thread: { id: T1 } });
    h.notify('thread/started', { thread: { id: T2 } });
    await h.advance();
    expect(lastLive(h)[0]).toEqual([{ id: T1, cwd: A, status: 'idle', hubPlaced: true }]);
  });

  it('a row opened by the hub whose panel is disposed before the thread ever loaded leaves the snapshot', async () => {
    const h = setup();
    h.register();
    const disposers: (() => void)[] = [];
    const p = { webview: {}, onDidDispose: (f: () => void) => { disposers.push(f); } };
    await h.codex.open(T1, A);
    h.codex.hooks.editor(uri(localUri(T1)), p);
    await h.advance();
    expect(lastLive(h)[0]).toEqual([{ id: T1, cwd: A, status: 'idle', hubPlaced: true }]);
    disposers[0]();
    await h.advance();
    expect(lastLive(h)[0]).toEqual([]);
  });

  it('a row whose thread did load stays in the snapshot when its panel is disposed', async () => {
    const h = setup();
    h.register();
    const disposers: (() => void)[] = [];
    const p = { webview: {}, onDidDispose: (f: () => void) => { disposers.push(f); } };
    await h.codex.open(T1, A);
    h.codex.hooks.editor(uri(localUri(T1)), p);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'idle' } });
    disposers[0]();
    await h.advance();
    expect(lastLive(h)[0].map((t: { id: string }) => t.id)).toEqual([T1]);
  });

  it('turn/started brings a dropped thread back', async () => {
    const h = setup();
    h.register();
    started(h, T1);
    await h.codex.close(T1);
    h.notify('turn/started', { threadId: T1, turn: { id: 'turn-1' } });
    await h.advance();
    expect(lastLive(h)[0].map((t: { id: string }) => t.id)).toEqual([T1]);
  });
});

describe('stop and open', () => {
  it('close interrupts the active turn, unsubscribes, drops the thread from the snapshot at once, and closes its tab', async () => {
    const h = setup();
    h.register();
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    h.notify('turn/started', { threadId: T1, turn: { id: 'turn-1' } });
    h.tabs.push({ uri: localUri(T1), close: vi.fn(async () => {}) }, { uri: localUri(T2), close: vi.fn(async () => {}) });
    await expect(h.codex.close(T1)).resolves.toBe(1);
    expect(h.conn.request.mock.calls).toEqual([['turn/interrupt', { threadId: T1, turnId: 'turn-1' }], ['thread/unsubscribe', { threadId: T1 }]]);
    expect(h.tabs[0].close).toHaveBeenCalledTimes(1);
    expect(h.tabs[1].close).not.toHaveBeenCalled();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([]);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } }); // still unwinding: stays out
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([]);
  });

  it('close notices a request answered with a JSON-RPC error: it does not count it, logs the method, and still drops and closes the tab', async () => {
    const h = setup();
    h.register();
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    h.conn.request.mockResolvedValue({ id: 1, error: { code: -32000, message: 'SENTINEL-error-body' } });
    await expect(h.codex.close(T1)).resolves.toBe(0);
    expect(h.log).toHaveBeenCalledWith('thread/unsubscribe failed');
    expect(JSON.stringify(h.log.mock.calls)).not.toContain('SENTINEL');
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([]);
  });

  it('close without an active turn only unsubscribes', async () => {
    const h = setup();
    h.register();
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    h.notify('turn/started', { threadId: T1, turn: { id: 'turn-1' } });
    h.notify('turn/completed', { threadId: T1, turn: { id: 'turn-1' } });
    await h.codex.close(T1);
    expect(h.conn.request.mock.calls).toEqual([['thread/unsubscribe', { threadId: T1 }]]);
  });

  it('open brings a dropped thread back and opens local/<id>, or focuses the tab already bound', async () => {
    const h = setup();
    h.register();
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    await h.codex.close(T1);
    await h.codex.open(T1, A);
    expect(h.openWith).toHaveBeenLastCalledWith(localUri(T1));
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([{ id: T1, cwd: A, status: 'idle', hubPlaced: true }]);

    void h.codex.newChat(B, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    h.shared.next = [T2];
    await m.startConversation({ cwd: B });
    await h.codex.open(T2, B);
    expect(h.openWith).toHaveBeenLastCalledWith(newUri(P1));
  });

  it("close goes through Codex's own discard when the host offers it: the tab closes first, a running turn is interrupted, then the thread is released", async () => {
    const h = setup();
    h.register(h.conn, h.codexViews);
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    h.notify('turn/started', { threadId: T1, turn: { id: 'turn-1' } });
    const order: string[] = [];
    const t = { uri: localUri(T1), close: vi.fn(async () => { order.push('tab'); }) };
    h.tabs.push(t);
    h.discard.mockImplementation(async (id: string) => { order.push('discard ' + id); });
    h.conn.request.mockImplementation(async (m: string) => { order.push(m); return { id: 1, result: {} }; });
    await expect(h.codex.close(T1)).resolves.toBe(1);
    // Codex interrupts only a turn its cache still sees, so the helper interrupts the one it knows; Codex unsubscribes and forgets.
    expect(order).toEqual(['tab', 'turn/interrupt', 'discard ' + T1]);
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([]);
  });

  it('close falls back to the requests when the discard fails, still interrupting a running turn, and logs no error body', async () => {
    const h = setup();
    h.register(h.conn, h.codexViews);
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    h.notify('turn/started', { threadId: T1, turn: { id: 'turn-1' } });
    h.discard.mockRejectedValue(new Error('SENTINEL-discard'));
    await expect(h.codex.close(T1)).resolves.toBe(1);
    expect(h.conn.request.mock.calls).toEqual([['turn/interrupt', { threadId: T1, turnId: 'turn-1' }], ['thread/unsubscribe', { threadId: T1 }]]);
    expect(h.log).toHaveBeenCalledWith('discard failed');
    expect(JSON.stringify(h.log.mock.calls)).not.toContain('SENTINEL');
  });

  it("a chat reopened while Codex still unloads it is listed again from its tab's next report", async () => {
    const h = setup();
    h.register(h.conn, h.codexViews);
    await h.codex.open(T1, A);
    h.panel(localUri(T1));
    h.notify('thread/started', { thread: { id: T1, cwd: A, status: { type: 'idle' } } });
    await h.codex.close(T1);
    await h.codex.open(T1, A);
    h.panel(localUri(T1));
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'notLoaded' } }); // the discard's unload lands after the reopen
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([]);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'idle' } }); // the tab resumed it
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([{ id: T1, cwd: A, status: 'idle', hubPlaced: true }]);
    h.notify('thread/status/changed', { threadId: T2, status: { type: 'idle' } }); // a thread no hub tab shows stays unknown
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([{ id: T1, cwd: A, status: 'idle', hubPlaced: true }]);
  });

  it('close without a connection closes the tab only', async () => {
    const h = setup();
    const tab = { uri: localUri(T1), close: vi.fn(async () => {}) };
    h.tabs.push(tab);
    await expect(h.codex.close(T1)).resolves.toBe(1);
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(h.conn.request).not.toHaveBeenCalled();
    await expect(h.codex.close(T2)).resolves.toBe(0);
  });

  it('registers its provider once', () => {
    const h = setup();
    h.register();
    h.register();
    expect(h.conn.registerProvider.mock.calls.map((c) => c[0])).toEqual(['agent-hub']);
  });
});

describe('branches', () => {
  // A hub chat on screen: opened by the hub, its tab resolved, its thread loaded.
  const opened = async (h: ReturnType<typeof setup>) => {
    h.register(h.conn, h.codexViews);
    await h.codex.open(T1, A);
    const p = h.panel(localUri(T1));
    h.notify('thread/started', { thread: { id: T1, cwd: A, status: { type: 'idle' } } });
    return h.managerOf(p);
  };

  it('Branch in new chat in a tab: the tab now shows the branch, the hub is told, and the chat it left is released', async () => {
    const h = setup();
    const m = await opened(h);
    h.shared.next = [T2];
    await m.forkConversationFromLatest({ sourceConversationId: T1 });
    expect(h.client.chatStarted.mock.calls).toEqual([[{ sessionId: T2, folder: A, branchOf: T1 }]]);
    expect(h.discarded).toEqual([T1]);
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0]).toEqual([{ id: T2, cwd: A, status: 'idle', hubPlaced: true }]);
  });

  it('a branch from a reply further up does the same', async () => {
    const h = setup();
    const m = await opened(h);
    h.shared.next = [T2];
    await m.forkConversationFromTurn({ sourceConversationId: T1 });
    expect(h.client.chatStarted.mock.calls).toEqual([[{ sessionId: T2, folder: A, branchOf: T1 }]]);
  });

  it('a branch made while the chat works leaves that chat running', async () => {
    const h = setup();
    const m = await opened(h);
    h.notify('thread/status/changed', { threadId: T1, status: { type: 'active', activeFlags: [] } });
    h.shared.next = [T2];
    await m.forkConversationFromLatest({ sourceConversationId: T1 });
    expect(h.discarded).toEqual([]);
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)![0].map((t: { id: string }) => t.id).sort()).toEqual([T1, T2].sort());
  });

  it('opening the chat a branch left opens a tab of its own, not the tab that shows the branch', async () => {
    const h = setup();
    const m = await opened(h);
    h.shared.next = [T2];
    await m.forkConversationFromLatest({ sourceConversationId: T1 });
    h.openWith.mockClear();
    await h.codex.open(T1, A);
    const u = h.openWith.mock.calls[0][0] as string;
    expect(u).not.toBe(localUri(T1));
    expect(u.startsWith(localUri(T1) + '?')).toBe(true);
    // that tab is the hub's chat: it answers the folder
    const p = h.panel(u);
    const roots = h.codex.hooks.forPanel(p, 'workspaceRoots', { read: async () => ({ roots: [] }) }) as { read(): Promise<{ roots: string[] }> };
    expect((await roots.read()).roots).toEqual([A]);
  });
});

describe('hello', () => {
  it('onHello closes Codex tabs and unsubscribes loaded threads the hub did not place', async () => {
    const h = setup();
    h.register();
    h.loaded.push(T1, T2);
    await h.codex.open(T2, A);
    const t = { uri: localUri(T3), close: vi.fn(async () => {}) };
    h.tabs.length = 0;
    h.tabs.push(t);
    await h.codex.onHello();
    await h.advance(0); // the loaded-thread cleanup runs after onHello returns
    expect(t.close).toHaveBeenCalledTimes(1);
    expect(h.conn.request.mock.calls).toEqual([['thread/loaded/list', {}], ['thread/unsubscribe', { threadId: T1 }]]);
  });

  it("the hello cleanup releases the restored tabs' threads through Codex's discard when the host offers it", async () => {
    const h = setup();
    h.register(h.conn, h.codexViews);
    h.loaded.push(T1);
    await h.codex.onHello();
    await h.advance(0);
    expect(h.discarded).toEqual([T1]);
    expect(h.conn.request.mock.calls).toEqual([['thread/loaded/list', {}]]);
  });

  it('onHello survives a list answered with an error', async () => {
    const h = setup();
    h.register();
    h.conn.request.mockResolvedValue({ id: 1, error: { code: -32000, message: 'no' } });
    await h.codex.onHello();
    await h.advance(0);
    expect(h.conn.request.mock.calls).toEqual([['thread/loaded/list', {}]]);
  });

  it('onHello returns once the tabs are closed, even when thread/loaded/list never answers', async () => {
    const h = setup();
    h.register();
    const t = tab(localUri(T3));
    h.tabs.push(t);
    h.conn.request.mockImplementation(() => new Promise(() => { /* the app-server hangs */ }));
    const done = vi.fn();
    void h.codex.onHello().then(done);
    await h.advance(0);
    expect(done).toHaveBeenCalled();
    expect(t.close).toHaveBeenCalled();
    expect(h.conn.request.mock.calls).toEqual([['thread/loaded/list', {}]]);
  });

  it('the cleanup after onHello returned still unsubscribes what the list names, one thread at a time', async () => {
    const h = setup();
    h.register();
    h.loaded.push(T1, T2);
    let release!: () => void;
    h.conn.request.mockImplementation(async (method: string) => {
      if (method === 'thread/loaded/list') return { id: 1, result: { data: [T1, T2], nextCursor: null } };
      if (method === 'thread/unsubscribe' && !release) await new Promise<void>((r) => { release = r; });
      return { id: 1, result: {} };
    });
    await h.codex.onHello();
    await h.advance(0);
    expect(h.conn.request.mock.calls.map((c) => c[0])).toEqual(['thread/loaded/list', 'thread/unsubscribe']);
    release();
    await h.advance(0);
    expect(h.conn.request.mock.calls.map((c) => (c as unknown as [string, { threadId?: string }?])[1]?.threadId)).toEqual([undefined, T1, T2]);
  });

  it('onHello does nothing to Codex when it never activated', async () => {
    const h = setup();
    await h.codex.onHello();
    expect(h.conn.request).not.toHaveBeenCalled();
    expect(h.openWith).not.toHaveBeenCalled();
    expect(h.client.agentLive).not.toHaveBeenCalled();
  });

  it('closeTabs closes every Codex chat tab and counts them', async () => {
    const h = setup();
    const a = { uri: localUri(T1), close: vi.fn(async () => {}) };
    const b = { uri: newUri(P1), close: vi.fn(async () => {}) };
    h.tabs.push(a, b);
    await expect(h.codex.closeTabs()).resolves.toBe(2);
    expect(a.close).toHaveBeenCalled();
    expect(b.close).toHaveBeenCalled();
  });
});

describe('status', () => {
  it('is missing without the extension, ready with its version otherwise', () => {
    expect(setup({ extension: () => undefined }).codex.status()).toEqual({ id: 'codex', version: null, state: 'missing' });
    expect(setup().codex.status()).toEqual({ id: 'codex', version: '26.1', state: 'ready' });
  });

  it('reports failed when a Codex tab resolves and no register comes within 20 s', async () => {
    const h = setup();
    h.panel(localUri(T1));
    await vi.advanceTimersByTimeAsync(REGISTER_TIMEOUT_MS - 1);
    expect(h.codex.status().state).toBe('ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(h.codex.status()).toMatchObject({ state: 'failed', error: "Codex started without the hub's hooks" });
    expect(h.client.agentStatus).toHaveBeenLastCalledWith([CLAUDE, h.codex.status()]);
  });

  it('does not fail when register comes in time', async () => {
    const h = setup();
    h.panel(localUri(T1));
    h.register();
    await vi.advanceTimersByTimeAsync(REGISTER_TIMEOUT_MS * 2);
    expect(h.codex.status().state).toBe('ready');
  });

  it('a fatal error marks Codex failed, empties the snapshot and pushes the status', async () => {
    const h = setup();
    h.register();
    h.notify('thread/started', { thread: { id: T1, cwd: A } });
    await h.advance();
    h.provider().onFatalError({ message: 'x'.repeat(900), appServerCrashContext: { phase: 'post_initialize' } });
    const s = h.codex.status();
    expect(s).toMatchObject({ state: 'failed', canReload: true });
    expect(s.error).toBe('x'.repeat(500));
    expect(h.client.agentLive.mock.calls.at(-1)).toEqual([[], []]);
    expect(h.client.agentStatus).toHaveBeenLastCalledWith([CLAUDE, s]);
    h.notify('thread/started', { thread: { id: T2, cwd: A } });
    await h.advance();
    expect(h.client.agentLive.mock.calls.at(-1)).toEqual([[], []]);
  });

  it('a crash before initialize cannot be fixed by a reload; one after can', () => {
    const before = setup();
    before.register();
    before.provider().onFatalError({ message: 'no start', appServerCrashContext: { phase: 'initialize' } });
    expect(before.codex.status()).toMatchObject({ state: 'failed', canReload: false });
    const plain = setup();
    plain.register();
    plain.provider().onFatalError('boom');
    expect(plain.codex.status()).toMatchObject({ state: 'failed', error: 'boom', canReload: false });
  });

  it('a disconnect with no fatal error marks Codex stopped', () => {
    const h = setup();
    h.register();
    h.provider().onDisconnected();
    expect(h.codex.status()).toMatchObject({ state: 'failed', error: 'Codex stopped', canReload: true });
    expect(h.client.agentStatus).toHaveBeenCalledTimes(1);
    const f = setup();
    f.register();
    f.provider().onFatalError({ message: 'bad', appServerCrashContext: { phase: 'initialize' } });
    f.provider().onDisconnected();
    expect(f.codex.status()).toMatchObject({ error: 'bad', canReload: false });
  });
});

describe('C4 refuse', () => {
  it('refuse: every editor command and new-tab navigation are refused and the hub is told; the restart asks the hub to reload', () => {
    const h = setup();
    const w = {};
    expect(h.codex.hooks.refuse(w, { type: 'open-vscode-command', command: 'x', args: [] })).toBe(true);
    expect(h.client.refusedOpen).not.toHaveBeenCalled();
    expect(h.codex.hooks.refuse(w, { type: 'navigate-in-new-editor-tab' })).toBe(true);
    expect(h.client.refusedOpen).toHaveBeenCalledTimes(1);
    expect(h.client.reloadEditor).not.toHaveBeenCalled();
    expect(h.codex.hooks.refuse(w, { type: 'codex-app-server-restart' })).toBe(true);
    expect(h.client.reloadEditor).toHaveBeenCalledTimes(1);
    expect(h.codex.hooks.refuse(w, { type: 'something-else' })).toBe(false);
    expect(h.codex.hooks.refuse(w, {})).toBe(false);
  });

  describe('Recent chats and branches (D47)', () => {
    const nav = (h: ReturnType<typeof setup>, m: object) => h.codex.hooks.refuse({}, { type: 'navigate-in-new-editor-tab', ...m });

    it('a Recent chats pick asks the hub to open the thread, with its folder when known', async () => {
      const h = setup();
      h.register();
      h.notify('thread/started', { thread: { id: T2, cwd: B } });
      await h.advance();
      expect(nav(h, { path: `/local/${T2}` })).toBe(true);
      expect(h.client.openChat).toHaveBeenLastCalledWith(T2, 'codex', B);
      // no thread table entry: the folder open() remembered, else none
      void h.codex.open(T3, A);
      expect(nav(h, { path: `/local/${T3}?threadAccess=x` })).toBe(true);
      expect(h.client.openChat).toHaveBeenLastCalledWith(T3, 'codex', A);
      expect(nav(h, { path: `/local/${T1.toUpperCase()}#frag` })).toBe(true);
      expect(h.client.openChat).toHaveBeenLastCalledWith(T1, 'codex', undefined);
      expect(h.client.refusedOpen).not.toHaveBeenCalled();
    });

    it.each([['a UNC path', String.raw`\\server\share`], ['a POSIX path', '/home/x'], ['one over MAX_CWD', 'C:/' + 'x'.repeat(1030)]])('a thread with %s goes without a folder, so the hub answers with its notice', async (_what, cwd) => {
      const h = setup();
      h.register();
      h.notify('thread/started', { thread: { id: T2, cwd } });
      expect(nav(h, { path: `/local/${T2}` })).toBe(true);
      expect(h.client.openChat).toHaveBeenCalledWith(T2, 'codex', undefined);
    });

    it("a branch's navigate carries the cwd its thread/started reported", async () => {
      const h = setup();
      h.register();
      h.notify('thread/started', { thread: { id: T3, cwd: B, forkedFromId: T1 } }); // the fork reports before the webview navigates
      expect(nav(h, { path: `/local/${T3}` })).toBe(true);
      expect(h.client.openChat).toHaveBeenCalledWith(T3, 'codex', B);
    });

    it('replaceCurrentEditor never closes the current tab', async () => {
      const h = setup();
      const t = tab(localUri(T1));
      h.tabs.push(t);
      h.panel(localUri(T1));
      expect(nav(h, { path: `/local/${T2}`, replaceCurrentEditor: true })).toBe(true);
      expect(h.client.openChat).toHaveBeenCalledTimes(1);
      expect(t.close).not.toHaveBeenCalled();
      expect(h.tabs).toEqual([t]);
    });

    it.each([[{ path: '/sites' }], [{ path: `/local/${T2}/x` }], [{ path: '/local/not-a-uuid' }], [{ path: 5 }], [{}]])('a navigate to any other path is still refused and reported: %j', (m) => {
      const h = setup();
      expect(nav(h, m)).toBe(true);
      expect(h.client.openChat).not.toHaveBeenCalled();
      expect(h.client.refusedOpen).toHaveBeenCalledTimes(1);
    });

    it('never logs the navigate path', () => {
      const h = setup();
      const SECRET = 'SENTINEL-do-not-log';
      nav(h, { path: `/local/${T2}?threadAccess=${SECRET}` });
      nav(h, { path: `/${SECRET}` });
      expect(h.log.mock.calls.flat().join('\n')).not.toContain(SECRET);
      expect(h.log.mock.calls.flat().join('\n')).not.toContain(T2);
      expect(h.log).toHaveBeenCalled(); // the type and whether a folder was known
    });
  });
});

describe('logging', () => {
  it('never logs params or results', async () => {
    const h = setup();
    h.register();
    const SECRET = 'SENTINEL-do-not-log';
    void h.codex.newChat(A, P1);
    const m = h.managerOf(h.panel(newUri(P1)));
    h.shared.next = [T1];
    await m.startConversation({ cwd: SECRET });
    h.notify('thread/started', { thread: { id: T2, cwd: SECRET } });
    h.notify('turn/started', { threadId: T2, turn: { id: SECRET } });
    h.notify('thread/status/changed', { threadId: T2, status: { type: 'active', activeFlags: [SECRET] } });
    h.conn.request.mockRejectedValueOnce(new Error(SECRET));
    await h.codex.close(T2);
    h.provider().onFatalError({ message: SECRET });
    expect(h.log).toHaveBeenCalled();
    expect(JSON.stringify(h.log.mock.calls)).not.toContain(SECRET);
  });
});

describe('isCodexTabInput', () => {
  it('matches chat editors and Codex panels, also with the prefix VS Code puts on webview panel types', () => {
    expect(isCodexTabInput({ viewType: 'chatgpt.conversationEditor' })).toBe(true);
    expect(isCodexTabInput({ viewType: 'mainThreadWebview-chatgpt.panelView' })).toBe(true);
    expect(isCodexTabInput({ viewType: 'claudeVSCodePanel' })).toBe(false);
    expect(isCodexTabInput({})).toBe(false);
  });
});
