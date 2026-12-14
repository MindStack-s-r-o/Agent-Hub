// Stands in for the OpenAI Codex extension in test/e2e/codex.test.ts: it calls the hooks the patched extension calls
// (scripts/patchesCodex.mjs), with the same call shapes, and answers like the real app-server connection.
// It writes only its request log, into the test's temp Codex home. Never log a request's params.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'e2e.json'), 'utf8')); // { home, control }
const START_DELAY_MS = 1500; // the page boots before it asks for a conversation
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hooks = () => globalThis.__agentHubCodex;
const log = (method) => fs.appendFileSync(path.join(config.home, 'fake-codex-requests.log'), method + '\n');

exports.activate = (context) => {
  const providers = [];
  const loaded = new Map(); // thread id -> { turn?: string }
  let envelope = 0;
  const notify = (method, params) => { for (const p of providers) p.onNotification({ method, params }); };
  const startTurn = (threadId) => {
    const turn = randomUUID();
    loaded.get(threadId).turn = turn;
    notify('turn/started', { threadId, turn: { id: turn } });
    notify('thread/status/changed', { threadId, status: { type: 'active', activeFlags: [] } });
  };
  const endTurn = (threadId) => {
    const t = loaded.get(threadId);
    if (!t?.turn) return;
    notify('turn/completed', { threadId, turn: { id: t.turn } });
    t.turn = undefined;
    notify('thread/status/changed', { threadId, status: { type: 'idle' } });
  };

  // The whole JSON-RPC response, as CodexMcpConnection resolves it.
  const connection = {
    registerProvider: (_id, provider) => { providers.push(provider); },
    request: async (method, params) => {
      log(method);
      const id = ++envelope;
      if (method === 'turn/interrupt') { setTimeout(() => endTurn(params.threadId), 100); return { id, result: {} }; }
      if (method === 'thread/unsubscribe') { loaded.delete(params.threadId); notify('thread/closed', { threadId: params.threadId }); return { id, result: { status: 'unsubscribed' } }; }
      if (method === 'thread/loaded/list') return { id, result: { data: [...loaded.keys()], nextCursor: null } };
      return { id, error: { code: -32601, message: 'not in the fake' } };
    },
  };
  try { hooks()?.register?.({ connection, views: {} }); } catch { /* the helper's hook never breaks the extension */ }

  // The test asks for a turn or its end by creating a file here.
  const poll = setInterval(() => {
    for (const [file, act] of [['busy', startTurn], ['idle', endTurn]]) {
      const f = path.join(config.control, file);
      if (!fs.existsSync(f)) continue;
      fs.rmSync(f);
      for (const id of loaded.keys()) act(id);
    }
  }, 250);
  context.subscriptions.push({ dispose: () => clearInterval(poll) });

  const appServer = {
    startConversation: async ({ cwd }) => {
      const conversationId = randomUUID();
      loaded.set(conversationId, {});
      setTimeout(() => { notify('thread/started', { thread: { id: conversationId, cwd, ephemeral: false, status: { type: 'idle' } } }); startTurn(conversationId); }, 200);
      return { status: 'created', conversationId };
    },
    prewarmConversation: async () => undefined,
  };
  const managers = { open: () => ({ status: 'ready', manager: appServer }), subscribe(listener) { listener(this.open()); return () => {}; } };

  context.subscriptions.push(vscode.window.registerCustomEditorProvider('chatgpt.conversationEditor', {
    openCustomDocument: (uri) => ({ uri, dispose() {} }),
    async resolveCustomEditor(document, panel) {
      try { hooks()?.editor?.(document.uri, panel); } catch { /* as above */ }
      const uri = document.uri.toString();
      panel.title = 'Codex';
      panel.webview.html = '<!DOCTYPE html><html><body>Fake Codex chat</body></html>';
      let gone = false;
      panel.onDidDispose(() => { gone = true; });
      const forPanel = (name, original) => { try { return hooks()?.forPanel?.(panel, name, original) ?? original; } catch { return original; } };
      const resumed = /\/local\/([0-9a-f-]{36})/i.exec(uri)?.[1]?.toLowerCase();
      if (!resumed && !/\/extension\/panel\/new/.test(uri)) return;
      await sleep(START_DELAY_MS);
      if (gone) return;
      const { roots } = await forPanel('workspaceRoots', { read: async () => ({ roots: [] }) }).read();
      const cwd = roots[0];
      forPanel('appServerManagers', managers).subscribe(async (state) => {
        if (state.status !== 'ready' || gone) return;
        if (!resumed) { await state.manager.startConversation({ cwd }); return; }
        loaded.set(resumed, {});
        notify('thread/started', { thread: { id: resumed, cwd, ephemeral: false, status: { type: 'idle' } } });
      });
    },
  }, { supportsMultipleEditorsPerDocument: true }));
};
