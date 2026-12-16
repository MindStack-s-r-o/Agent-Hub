import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createHelperClient } from './client.js';
import { createClaudeAgent } from './agents/claude.js';
import { createCodexAgent, isCodexTabInput } from './agents/codex.js';
import { createTerminals } from './terminals.js';
import { settleEach } from './settle.js';
import type { AgentStatus, CmdArgs } from '../../src/shared/protocol.js';

const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const agentStatus = (id: 'claude' | 'codex', extensionId: string): AgentStatus => {
  const version = vscode.extensions.getExtension(extensionId)?.packageJSON?.version;
  return { id, version: typeof version === 'string' ? version : null, state: typeof version === 'string' ? 'ready' : 'missing' };
};

export function activate(context: vscode.ExtensionContext): void {
  // The hub puts its helper channel into the editor server's environment; without it there is nothing to connect to.
  const port = Number(process.env.AGENT_HUB_HELPER_PORT);
  const token = process.env.AGENT_HUB_HELPER_TOKEN;
  // The patched Claude extension falls back to this folder for panels the hub did not place.
  const noFolder = process.env.AGENT_HUB_NO_FOLDER;
  // Terminals and Claude's Bash commands spawned later by this extension host must not inherit the helper channel (also when refusing).
  delete process.env.AGENT_HUB_HELPER_TOKEN;
  delete process.env.AGENT_HUB_HELPER_PORT;
  if (!Number.isInteger(port) || port <= 0 || !token || !noFolder) {
    console.error('agent-hub-helper: not running inside the hub editor (AGENT_HUB_HELPER_PORT/TOKEN/AGENT_HUB_NO_FOLDER missing); not activating');
    return;
  }

  // One group holds every chat, so the hub shows one at a time: Claude would split one off beside a Codex tab, Codex opens in the active group.
  const isCodexChat = (t: vscode.Tab): t is vscode.Tab & { input: vscode.TabInputCustom } => t.input instanceof vscode.TabInputCustom && t.input.viewType.includes('chatgpt.conversationEditor');
  const isChatTab = (t: vscode.Tab) => claude.isTab(t) || isCodexChat(t);
  const chatColumn = () => vscode.window.tabGroups.all.find((g) => g.tabs.some(isChatTab))?.viewColumn;
  const claude = createClaudeAgent({
    noFolder,
    chatColumn,
    claudeDir: path.join(os.homedir(), '.claude'),
    report: (sessionId) => client.strayPanel(sessionId),
    openFile: (file, line, folder, raw, sessionId) => client.openFile(folder, file, line, raw, sessionId),
    panelSession: (sessionId, left, leftAlive) => client.panelSession(sessionId, left, leftAlive),
    openChat: (sessionId) => client.openChat(sessionId),
  });
  // Codex's chats are editor tabs of its custom editor; the client has checked that its commands carry the ids they need.
  const codex = createCodexAgent({
    noFolder,
    openWith: async (uri) => {
      const viewColumn = chatColumn();
      await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.parse(uri), 'chatgpt.conversationEditor', { preview: false, ...(viewColumn ? { viewColumn } : {}) });
    },
    tabs: () => allTabs().filter(isCodexChat).map((t) => ({ uri: t.input.uri.toString(), close: async () => { await vscode.window.tabGroups.close(t); } })),
    extension: () => {
      const version = vscode.extensions.getExtension('openai.chatgpt')?.packageJSON?.version;
      return typeof version === 'string' ? { version } : undefined;
    },
    client: {
      openChat: (...a) => client.openChat(...a), agentLive: (...a) => client.agentLive(...a), chatStarted: (...a) => client.chatStarted(...a), agentStatus: (...a) => client.agentStatus(...a),
      strayPanel: (...a) => client.strayPanel(...a), reloadEditor: () => client.reloadEditor(), refusedOpen: () => client.refusedOpen(),
      openFile: (...a) => client.openFile(...a),
    },
    claudeStatus: () => agentStatus('claude', 'anthropic.claude-code'),
    log: (m) => console.warn('agent-hub-helper: codex: ' + m),
  });
  // Installed before the client connects and before Codex activates (the helper is its dependency): the patched Codex calls these hooks.
  (globalThis as { __agentHubCodex?: unknown }).__agentHubCodex = codex.hooks;
  const codexCmds = {
    open: (a: CmdArgs) => codex.open(a.sessionId!, a.folder!),
    new: (a: CmdArgs) => codex.newChat(a.folder!, a.pendingId!),
    close: (a: CmdArgs) => (a.pendingId ? codex.closeNew(a.pendingId) : codex.close(a.sessionId!)),
  };
  const agentOf = (a: CmdArgs | undefined) => (a?.agent === 'codex' ? codexCmds : claude);
  const keepTab = (t: vscode.Tab) => claude.keepTab(t) || t.input instanceof vscode.TabInputTerminal
    || ((t.input instanceof vscode.TabInputCustom || t.input instanceof vscode.TabInputWebview) && isCodexTabInput(t.input));
  const closeAllChats = async () => (await claude.closeAll()) + (await codex.closeTabs());

  // The editors the extension opens beside the chats (memory files, tool output, previews): with tabs hidden nothing else closes them.
  // Not awaited: a dirty editor's save prompt would block the command queue.
  const closeFiles = async () => {
    const tabs = allTabs().filter((t) => !keepTab(t));
    vscode.window.tabGroups.close(tabs).then(undefined, (e) => console.error('agent-hub-helper: closing files failed:', e));
    return tabs.length;
  };

  const terminals = createTerminals<vscode.Terminal>({
    create: (o) => vscode.window.createTerminal(o),
    all: () => vscode.window.terminals,
    closePanel: () => Promise.resolve(vscode.commands.executeCommand('workbench.action.closePanel')).then(() => undefined),
    now: Date.now,
    log: (m) => console.warn('agent-hub-helper: ' + m),
  });

  let setupDone = false;
  const client: ReturnType<typeof createHelperClient> = createHelperClient({
    port,
    token,
    windowId: randomUUID(),
    handlers: {
      open: async (a) => agentOf(a).open(a!),
      new: async (a) => agentOf(a).new(a!),
      closeAllChats,
      closeFiles,
      close: async (a) => agentOf(a).close(a!),
      listTabs: async () => claude.tabInfos(),
      // The client has validated the args of each terminal command.
      terminal: async (a) => terminals.open(a!.sessionId!, a!.folder!),
      showTerminal: (a) => terminals.show(a!.sessionId, a!.visible!),
      closeTerminal: async (a) => terminals.close(a!.sessionId!),
      closeAllTerminals: async () => terminals.closeAll(),
      restartTerminal: async (a) => terminals.restart(a!.from!, a!.sessionId!, a!.visible!),
      terminals: async () => terminals.list(),
      endChat: async (a) => claude.endChat(a!.sessionId!), // Claude only: only its panels switch chats
    },
    agents: () => [agentStatus('claude', 'anthropic.claude-code'), codex.status()],
    onHello: () => {
      claude.helloSeen();
      if (setupDone) return;
      setupDone = true; // restored tabs/sidebar only need clearing once per window
      return (async () => {
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
        terminals.closeAll(); // terminals revived after a reload or crash
        // Each on its own: Claude's failure must not skip Codex's tabs (its thread cleanup then runs in the background).
        await settleEach([() => claude.closeAll(), () => codex.onHello()], (e) => console.error('agent-hub-helper: window cleanup step failed:', e));
      })().catch((e) => console.error('agent-hub-helper: window cleanup failed:', e));
    },
  });

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(() => client.tabsChanged(claude.tabInfos())),
    vscode.window.onDidCloseTerminal((t) => { terminals.closed(t).catch((e) => console.error('agent-hub-helper: closing the terminal panel failed:', e)); }),
    vscode.window.onDidChangeTerminalShellIntegration((e) => terminals.integrated(e.terminal)),
    vscode.window.onDidStartTerminalShellExecution((e) => terminals.started(e.terminal)),
    vscode.window.onDidEndTerminalShellExecution((e) => terminals.ended(e.terminal)),
    { dispose: () => client.stop() },
  );
}

export function deactivate(): void { /* disposables handle cleanup */ }
