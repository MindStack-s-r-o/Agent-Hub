// No `vscode` import here so vitest can load it; extension.ts supplies the editor side.
// Never log a request, a result or a notification's params (they carry paths, prompts and account replies): names, ids, counts only.
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { isUuid, MAX_CWD, MAX_ERROR, MAX_RAW, type AgentStatus, type LiveStatus, type LiveThread } from '../../../src/shared/protocol.js';
import { folderKey } from '../../../src/shared/paths.js';
import { isDrivePath } from '../paths.js';
import type { createHelperClient } from '../client.js';

export const PANEL_TIMEOUT_MS = 10_000;
export const REGISTER_TIMEOUT_MS = 20_000;
export const LIVE_DEBOUNCE_MS = 150;

const PROVIDER_ID = 'agent-hub';
const PENDING_URI = 'openai-codex://route/extension/panel/new?agentHubPending=';
const LOCAL_URI = 'openai-codex://route/local/';
const MAX_LOADED_PAGES = 20;
// The manager calls the helper watches: what each one's answer means for the panel.
const WATCHED = new Map<string, 'bind' | 'prewarm' | 'branch'>([['startConversation', 'bind'], ['prewarmConversation', 'prewarm'], ['forkConversationFromLatest', 'branch'], ['forkConversationFromTurn', 'branch']]);
/** The webview's go-to-thread path: the thread id, then at most a query or fragment. */
const LOCAL_PATH = /^\/local\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i;

interface Provider {
  onNotification(n: { method: string; params: unknown }): void;
  onRequest(r: { id: string | number; method: string; params: unknown }): void;
  onFatalError(e: unknown): void;
  onDisconnected(): void;
}
export interface Connection { registerProvider(id: string, p: Provider): unknown; request(method: string, params: unknown): Promise<unknown> }

export interface CodexDeps {
  noFolder: string;
  openWith(uri: string): Promise<void>;
  tabs(): { uri: string; close(): Promise<void> }[];
  extension(): { version: string } | undefined;
  client: Pick<ReturnType<typeof createHelperClient>, 'agentLive' | 'chatStarted' | 'agentStatus' | 'strayPanel' | 'reloadEditor' | 'refusedOpen' | 'openChat' | 'openFile'>;
  /** Claude's status: every agentStatus push carries both agents. */
  claudeStatus(): AgentStatus;
  log(m: string): void;
}

/** Codex's chat editors and its own panels (Diff, Plan, Settings): Close Open Files keeps them. VS Code prefixes webview panel types. */
export const isCodexTabInput = (input: { viewType?: string }): boolean =>
  !!input.viewType && (input.viewType.includes('chatgpt.conversationEditor') || input.viewType.includes('chatgpt.panelView'));

interface Panel { uri: string; kind: 'new' | 'local' | 'stray'; folder?: string; pendingId?: string; threadId?: string; reported: boolean }
interface Thread { cwd?: string; status: LiveStatus; inputCalls?: Set<string> }
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- shapes of the extension's own objects, read defensively

// Codex renders these dynamic tools as dialogs while the app-server still reports an unflagged active thread.
const INPUT_TOOLS = new Set(['request_option_picker', 'request_onboarding_input', 'request_environment_input']);

const projectOf = (folder: string) => ({
  id: 'agent-hub-' + createHash('sha256').update(folderKey(folder)).digest('hex').slice(0, 32),
  name: path.win32.basename(folder) || folder,
  rootPaths: [folder],
  createdAt: 1,
  updatedAt: 1,
});

function statusOf(s: Any | undefined): LiveStatus | 'gone' | undefined {
  switch (s?.type) {
    case 'active': return Array.isArray(s.activeFlags) && s.activeFlags.some((f: unknown) => f === 'waitingOnApproval' || f === 'waitingOnUserInput') ? 'waiting' : 'busy';
    case 'systemError': return 'error';
    case 'idle': return 'idle';
    case 'notLoaded': return 'gone';
    default: return undefined;
  }
}

export function createCodexAgent(d: CodexDeps) {
  let conn: Connection | undefined;
  let hello = false;
  let failure: { error: string; canReload: boolean } | undefined;
  let registerTimer: ReturnType<typeof setTimeout> | undefined;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let views: Any | undefined; // the host's views (register): its hostedManager.manager is Codex's own conversation store
  let tabSeq = 0;

  const panels = new Map<object, Panel>(); // by webview: after a `replaces` the tab URI still names the old thread
  const pendings = new Map<string, { folder: string; resolve(): void }>();
  const opened = new Map<string, string>(); // thread id -> folder, for chats the hub opened
  const threads = new Map<string, Thread>();
  const turns = new Map<string, string>();
  const ephemeral = new Set<string>();
  const dropped = new Set<string>(); // stopped: out of every snapshot until open() or a new turn
  const closedNew = new WeakSet<object>(); // webviews of unused new chats the user closed (closeNew)
  const placeholders = new Set<string>(); // open() rows whose thread has not reported yet: left out once their panel is gone

  const guard = (what: string, f: () => void) => { try { f(); } catch { d.log(what + ' failed'); } };
  const pushStatus = () => guard('agentStatus', () => d.client.agentStatus([d.claudeStatus(), status()]));

  function status(): AgentStatus {
    const version = d.extension()?.version;
    if (typeof version !== 'string') return { id: 'codex', version: null, state: 'missing' };
    if (failure) return { id: 'codex', version, state: 'failed', error: failure.error, canReload: failure.canReload };
    return { id: 'codex', version, state: 'ready' };
  }

  function fail(error: string, canReload: boolean) {
    if (failure) return;
    failure = { error: error.slice(0, MAX_ERROR), canReload };
    threads.clear();
    turns.clear();
    pushLive();
    pushStatus();
  }

  const panelOfThread = (id: string) => [...panels.values()].find((p) => p.threadId === id);
  const hubPlaced = (id: string) => opened.has(id) || panelOfThread(id)?.kind === 'new' || panelOfThread(id)?.kind === 'local';

  function pushLive() {
    clearTimeout(liveTimer);
    liveTimer = undefined;
    const live: LiveThread[] = [];
    const pending: string[] = [];
    if (!failure) {
      for (const [id, t] of threads) {
        const cwd = t.cwd ?? panelOfThread(id)?.folder ?? opened.get(id);
        const status = t.status === 'busy' && t.inputCalls?.size ? 'waiting' : t.status;
        if (!dropped.has(id) && cwd) live.push({ id, cwd, status, hubPlaced: hubPlaced(id) });
      }
      for (const p of panels.values()) if (p.kind === 'new' && p.pendingId && !p.threadId) pending.push(p.pendingId);
    }
    guard('agentLive', () => d.client.agentLive(live, pending));
  }
  const scheduleLive = () => { liveTimer ??= setTimeout(pushLive, LIVE_DEBOUNCE_MS); };

  // A raw thread/unsubscribe leaves Codex's cache saying the thread is resumed: a tab opened on it later never resumes it, and
  // once the app-server unloads the thread (about a minute on) that tab cannot send. Codex's own discard interrupts, unsubscribes
  // and forgets the thread, so the next tab resumes it. The raw request stays for a host without it.
  const discarder = () => (typeof views?.hostedManager?.manager?.discardConversationFromCache === 'function' ? views.hostedManager.manager : undefined);
  async function release(id: string): Promise<boolean> {
    const m = discarder();
    if (m) {
      try { await m.discardConversationFromCache(id); return true; } catch { d.log('discard failed'); }
    }
    return await request('thread/unsubscribe', { threadId: id }) !== undefined;
  }

  const stray = (p: Panel) => {
    if (!hello || p.kind !== 'stray' || p.reported) return;
    p.reported = true;
    guard('strayPanel', () => d.client.strayPanel(undefined, 'codex'));
  };
  const panelOf = (webview: object): Panel => {
    let p = panels.get(webview);
    if (!p) panels.set(webview, (p = { uri: '', kind: 'stray', reported: false }));
    return p;
  };
  const folderOf = (webview: object) => panels.get(webview)?.folder ?? d.noFolder;

  function bind(webview: object, params: Any | undefined, res: Any | undefined) {
    const p = panels.get(webview);
    const id = res?.conversationId;
    if (typeof params?.cwd === 'string' && folderKey(params.cwd) !== folderKey(folderOf(webview))) d.log('cwd differs from the panel folder');
    if (closedNew.has(webview) && res?.status === 'created' && typeof id === 'string') {
      // Its first message went out as the user closed it: no panel would show the thread and no row would list it.
      dropped.add(id);
      void release(id).then(scheduleLive);
      return;
    }
    if (res?.status !== 'created' || typeof id !== 'string' || !p?.folder || p.kind === 'stray' || ephemeral.has(id) || p.threadId === id) return;
    const old = p.threadId;
    p.threadId = id;
    if (!threads.has(id)) threads.set(id, { status: 'idle' });
    d.log(old ? 'chat replaced its thread' : 'chat started');
    d.client.chatStarted({ sessionId: id, folder: p.folder, ...(old ? { replaces: old } : p.pendingId ? { pendingId: p.pendingId } : {}) });
    scheduleLive();
  }

  // Branch in new chat: Codex shows the branch in the same tab (it asks for no new tab here), so the panel and the hub follow
  // it. The chat it left is released like a Stop, unless it still works: then it finishes and stays listed.
  function branched(webview: object, res: Any | undefined) {
    const p = panels.get(webview);
    const id = res?.conversationId;
    const left = p?.threadId;
    if (typeof id !== 'string' || !p?.folder || p.kind === 'stray' || !left || left === id || ephemeral.has(id)) return;
    p.threadId = id;
    if (!threads.has(id)) threads.set(id, { status: 'idle' });
    d.log('chat branched');
    d.client.chatStarted({ sessionId: id, folder: p.folder, branchOf: left });
    const s = threads.get(left)?.status;
    if (s !== 'busy' && s !== 'waiting') {
      dropped.add(left);
      void release(left).then(scheduleLive);
    }
    scheduleLive();
  }

  // C2: a manager per panel over the shared one (never patch the shared object: every chat would bind to the last panel).
  function wrapManager(webview: object, manager: Any): Any {
    return new Proxy(manager, {
      get(target, prop) {
        const v = Reflect.get(target, prop); // the target as `this`: getters read private fields
        if (typeof v !== 'function') return v;
        const kind = typeof prop === 'string' ? WATCHED.get(prop) : undefined;
        if (!kind) return v.bind(target);
        return async (params: Any | undefined, ...rest: unknown[]) => {
          const res = await v.call(target, params, ...rest);
          if (kind === 'bind') guard('bind', () => bind(webview, params, res));
          else if (kind === 'branch') guard('branch', () => branched(webview, res));
          else if (typeof params?.cwd === 'string' && folderKey(params.cwd) !== folderKey(folderOf(webview))) d.log('cwd differs from the panel folder');
          return res;
        };
      },
    });
  }
  function managers(webview: object, shared: Any): Any {
    return new Proxy(shared, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop);
        if (typeof v !== 'function') return v;
        // subscribe runs on the proxy, so the open() it calls goes through the wrapper below.
        if (prop === 'subscribe') return (...a: unknown[]) => v.apply(receiver, a);
        if (prop === 'open') {
          return (...a: unknown[]) => {
            const r = v.apply(target, a);
            return r?.status === 'ready' && r.manager ? { ...r, manager: wrapManager(webview, r.manager) } : r;
          };
        }
        return v.bind(target);
      },
    });
  }

  // C1: each panel sees its folder as the one local project and root.
  const fakes: Record<string, Record<string, (f: string, orig: (...a: unknown[]) => unknown, ...a: unknown[]) => unknown>> = {
    workspaceRoots: { read: async (f, orig, ...a) => ({ ...(await orig(...a) as object), roots: [f] }) },
    projectCatalog: {
      readLocalProjects: async (f) => { const p = projectOf(f); return { [p.id]: p }; },
      readSelection: async (f) => ({ type: 'local', projectId: projectOf(f).id }),
    },
    applicationState: {
      read: async (f, orig, key, ...rest) => {
        const p = projectOf(f);
        if (key === 'local-projects') return { value: { [p.id]: p } };
        if (key === 'selected-project') return { value: { type: 'local', projectId: p.id } };
        return orig(key, ...rest);
      },
    },
  };

  async function openIn(webview: object, orig: (...a: unknown[]) => unknown, request: { cwd?: string; path?: string; line?: number; target?: string }) {
    const folder = folderOf(webview);
    const threadId = panels.get(webview)?.threadId;
    const result = await orig({ ...request, cwd: request.cwd || folder }, async (file: unknown, line: unknown) => {
      if (!isDrivePath(file) || !(await stat(file)).isFile()) return false;
      // A missing candidate throws and Codex tries the next one. The hub validates the file again before launching VS Code.
      d.client.openFile(folder, file, line);
      return true;
    }) as { success?: boolean } | undefined;
    const raw = request.path;
    if (result?.success !== false || request.target === 'fileManager' || !isUuid(threadId)) return result;
    if (typeof raw !== 'string' || !raw || raw.length > MAX_RAW || /^[\\/]|:/.test(raw)) return result;
    // Codex exhausted its own candidates. Let the hub check worktrees recorded for the reply's turn.
    d.client.openFile(folder, path.win32.resolve(folder, raw), request.line, raw, threadId);
    return { success: true };
  }

  function projectView(webview: object, name: string, original: Any): Any {
    return new Proxy(original, {
      get(target, prop) {
        const v = Reflect.get(target, prop);
        if (typeof v !== 'function') return v;
        if (name === 'openIn' && prop === 'open') return (request: Parameters<typeof openIn>[2]) => openIn(webview, (...a) => v.apply(target, a), request);
        const fake = typeof prop === 'string' ? fakes[name]?.[prop] : undefined;
        return fake ? (...a: unknown[]) => fake(folderOf(webview), (...x) => v.apply(target, x), ...a) : v.bind(target);
      },
    });
  }

  // A tab whose URI names the thread may show a branch now: the thread then gets a tab of its own (the query is ignored).
  const freshUri = (id: string) => (d.tabs().some((t) => t.uri === LOCAL_URI + id) ? `${LOCAL_URI}${id}?agentHubTab=${++tabSeq}` : LOCAL_URI + id);
  const tabFor = (id: string) => {
    const uri = panelOfThread(id)?.uri;
    const own = [...panels.values()].map((p) => p.uri);
    return d.tabs().find((t) => (uri ? t.uri === uri : t.uri.toLowerCase().includes('/local/' + id) && !own.includes(t.uri)));
  };
  // The connection answers with the whole JSON-RPC response, `{ id, result }` or `{ id, error }`; undefined means the request failed.
  const request = async (method: string, params: unknown): Promise<unknown> => {
    try {
      const res = await conn!.request(method, params) as { result?: unknown; error?: unknown } | undefined;
      if (res && !res.error) return res.result ?? {};
    } catch { /* logged below */ }
    d.log(method + ' failed');
    return undefined;
  };

  const provider: Provider = {
    onRequest({ method, params }) {
      if (method !== 'item/tool/call') return;
      guard(method, () => {
        const p = params as Any | undefined;
        if (typeof p?.threadId !== 'string' || typeof p.callId !== 'string') return;
        if (p.namespace != null && p.namespace !== 'codex_app') return;
        const setupStep = p.tool === 'setup_codex_step' && (p.arguments?.step === 'role' || p.arguments?.step === 'task');
        if (!INPUT_TOOLS.has(p.tool) && !setupStep) return;
        const thread = threads.get(p.threadId);
        if (!thread) return;
        (thread.inputCalls ??= new Set()).add(p.callId);
        scheduleLive();
      });
    },
    onNotification({ method, params }) {
      guard(method, () => {
        const p = params as Any | undefined;
        const id: unknown = p?.threadId ?? p?.thread?.id;
        if (typeof id !== 'string') return;
        placeholders.delete(id); // Codex knows the thread
        if (method === 'thread/started') {
          if (p?.thread?.ephemeral === true) { ephemeral.add(id); threads.delete(id); return; }
          const prev = threads.get(id);
          const s = statusOf(p?.thread?.status);
          threads.set(id, { ...prev, cwd: typeof p?.thread?.cwd === 'string' ? p.thread.cwd : prev?.cwd, status: s && s !== 'gone' ? s : prev?.status ?? 'idle' });
        } else if (method === 'thread/closed') {
          threads.delete(id);
          turns.delete(id);
        } else if (method === 'thread/status/changed') {
          const s = statusOf(p?.status);
          if (!s) return;
          if (!threads.has(id)) {
            // A tab resumed a thread Codex unloaded (a reopen after Stop races the unload): list it again.
            if (s === 'gone' || !panelOfThread(id)) return; // else a thread it never saw start
            threads.set(id, { status: s });
          } else if (s === 'gone') { threads.delete(id); turns.delete(id); } else threads.get(id)!.status = s;
        } else if (!threads.has(id)) {
          return; // a thread it never saw start
        } else if (method === 'turn/started') {
          if (typeof p?.turn?.id === 'string') turns.set(id, p.turn.id);
          dropped.delete(id);
        } else if (method === 'turn/completed') {
          turns.delete(id);
          threads.get(id)!.inputCalls?.clear();
        } else if (method === 'item/completed') {
          if (p?.item?.type !== 'dynamicToolCall' || !threads.get(id)!.inputCalls?.delete(p.item.id)) return;
        } else return;
        scheduleLive();
      });
    },
    onFatalError(e) {
      // Only a crash after initialize can be fixed by a reload: a failed start repeats.
      fail(String((e as Any)?.message ?? e), (e as Any)?.appServerCrashContext?.phase === 'post_initialize');
    },
    onDisconnected() { fail('Codex stopped', true); },
  };

  async function closeTabs(): Promise<number> {
    const tabs = [...d.tabs()];
    await Promise.allSettled(tabs.map((t) => t.close()));
    return tabs.length;
  }

  // The threads the editor's restored tabs loaded: not the hub's, so unloaded (a thread the hub opened since is skipped, checked per id).
  async function unloadStale(): Promise<void> {
    let cursor: string | null | undefined;
    let n = 0;
    for (let page = 0; page < MAX_LOADED_PAGES; page++) {
      const r = await request('thread/loaded/list', cursor ? { cursor } : {}) as { data?: unknown; nextCursor?: unknown } | undefined;
      for (const id of Array.isArray(r?.data) ? r.data : []) {
        if (typeof id !== 'string' || hubPlaced(id)) continue;
        await release(id);
        dropped.add(id);
        n++;
      }
      cursor = typeof r?.nextCursor === 'string' ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    d.log(`onHello unsubscribed ${n} threads`);
    if (n) scheduleLive();
  }

  return {
    hooks: {
      register({ connection, views: v }: { connection: Connection; views: unknown }): void {
        if (v && typeof v === 'object') views = v as Any;
        if (!connection || connection === conn) return;
        connection.registerProvider(PROVIDER_ID, provider);
        conn = connection;
        clearTimeout(registerTimer);
        d.log('registered');
      },
      forPanel(t: { webview?: object }, name: string, original: object): object | undefined {
        const webview = t.webview ?? t;
        const seen = panels.get(webview);
        if (seen) stray(seen); // a panel the editor hook never saw (Diff, Plan, Settings) is not a chat: never a stray
        if (name === 'appServerManagers') return managers(webview, original);
        if (name === 'openIn') return seen?.folder ? projectView(webview, name, original) : undefined;
        return name in fakes ? projectView(webview, name, original) : undefined;
      },
      editor(u: { toString(): string }, panel: { webview?: object; onDidDispose?(f: () => void): unknown }): void {
        const webview = panel.webview;
        if (!webview) return;
        const uri = u.toString();
        const p = panelOf(webview);
        const pendingId = /\/extension\/panel\/new/.test(uri) ? /agentHubPending(?:=|%3D)([0-9a-f-]{36})/i.exec(uri)?.[1]?.toLowerCase() : undefined;
        const localId = /\/local\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(uri)?.[1]?.toLowerCase();
        const wanted = isUuid(pendingId) ? pendings.get(pendingId) : undefined;
        Object.assign(p, { uri, kind: 'stray', folder: undefined, pendingId: undefined, threadId: undefined });
        if (wanted && pendingId) {
          Object.assign(p, { kind: 'new', folder: wanted.folder, pendingId });
          pendings.delete(pendingId);
          wanted.resolve();
        } else if (isUuid(localId) && opened.has(localId)) {
          Object.assign(p, { kind: 'local', folder: opened.get(localId), threadId: localId });
        }
        panel.onDidDispose?.(() => {
          if (panels.get(webview) !== p) return;
          panels.delete(webview);
          if (p.threadId && placeholders.has(p.threadId) && !panelOfThread(p.threadId)) { threads.delete(p.threadId); placeholders.delete(p.threadId); }
          scheduleLive();
        });
        stray(p);
        scheduleLive();
        if (!conn && !failure) registerTimer ??= setTimeout(() => { if (!conn) fail("Codex started without the hub's hooks", false); }, REGISTER_TIMEOUT_MS);
      },
      refuse(_webview: object, m: { type?: string; command?: string; args?: unknown[]; path?: unknown }): boolean {
        if (m.type === 'open-vscode-command') d.log('refused open-vscode-command');
        else if (m.type === 'navigate-in-new-editor-tab') {
          // Recent chats, a branch and the fork offer all land here: the hub opens the thread (D47); the current tab stays whatever `replaceCurrentEditor` says.
          const id = typeof m.path === 'string' ? LOCAL_PATH.exec(m.path)?.[1]?.toLowerCase() : undefined;
          if (id === undefined) { d.log('refused ' + m.type); guard('refusedOpen', () => d.client.refusedOpen()); return true; }
          const known = threads.get(id)?.cwd ?? opened.get(id);
          const folder = isDrivePath(known) && known.length <= MAX_CWD ? known : undefined; // the client drops a whole openChat the hub would reject
          d.log(`${m.type} to a thread, folder ${folder ? 'known' : 'unknown'}`);
          guard('openChat', () => d.client.openChat(id, 'codex', folder));
        }
        else if (m.type === 'codex-app-server-restart') { d.log('refused ' + m.type); guard('reloadEditor', () => d.client.reloadEditor()); }
        else return false;
        return true;
      },
    },

    async newChat(folder: string, pendingId: string): Promise<void> {
      // Its panel is open behind another chat: the editor does not resolve it again, so there is no hook to wait for.
      const open = [...panels.values()].find((p) => p.pendingId === pendingId);
      if (open) return d.openWith(open.uri);
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('The chat did not take folder ' + folder)), PANEL_TIMEOUT_MS);
          pendings.set(pendingId, { folder, resolve: () => { clearTimeout(timer); resolve(); } });
          d.openWith(PENDING_URI + pendingId).catch((e) => { clearTimeout(timer); reject(e); });
        });
      } catch (e) {
        pendings.delete(pendingId);
        throw e;
      }
    },

    async open(sessionId: string, folder: string): Promise<void> {
      opened.set(sessionId, folder);
      dropped.delete(sessionId);
      if (!threads.has(sessionId)) { threads.set(sessionId, { status: 'idle' }); placeholders.add(sessionId); }
      scheduleLive();
      await d.openWith(tabFor(sessionId)?.uri ?? freshUri(sessionId));
    },

    async close(sessionId: string): Promise<number> {
      let did = 0;
      const closeTab = async () => { const tab = tabFor(sessionId); if (tab) { await tab.close(); did = 1; } };
      const viaCodex = conn !== undefined && discarder() !== undefined;
      if (viaCodex) await closeTab(); // first: no view watches its conversation go
      if (conn) {
        // Also with the discard: Codex interrupts only a turn its cache still sees, and a failed discard interrupts nothing.
        const turnId = turns.get(sessionId);
        if (turnId && await request('turn/interrupt', { threadId: sessionId, turnId }) !== undefined) did = 1;
        if (await release(sessionId)) did = 1;
        dropped.add(sessionId);
        pushLive();
      }
      if (!viaCodex) await closeTab();
      return did;
    },

    /** Closes the tab of a new chat that has no thread yet. */
    async closeNew(pendingId: string): Promise<number> {
      const [webview, p] = [...panels].find(([, x]) => x.pendingId === pendingId && !x.threadId) ?? [];
      const tab = p && d.tabs().find((t) => t.uri === p.uri);
      if (!webview || !tab) return 0;
      closedNew.add(webview);
      try { await tab.close(); } catch (e) { closedNew.delete(webview); throw e; }
      return 1;
    },

    closeTabs,

    // Restored tabs and the threads they loaded are not the hub's: clear them (spec step 8). Never activates Codex.
    // Only the tabs are awaited: the client holds every command until this returns and the app-server's requests have no time limit.
    async onHello(): Promise<void> {
      await closeTabs();
      hello = true;
      if (conn) void unloadStale().catch(() => d.log('onHello cleanup failed'));
    },

    status,
  };
}
