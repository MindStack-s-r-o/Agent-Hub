import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createHelperClient } from './client.js';
import { createClaudeAgent } from './agents/claude.js';
import { createTerminals } from './terminals.js';
import { agentInfo } from '../../src/shared/agents.js';
import type { AgentStatus, CmdArgs } from '../../src/shared/protocol.js';

const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
// The client has checked that open, new and close name a known agent; Codex's chats do not run here yet.
const codexPending = (): never => { throw new Error(`${agentInfo('codex').label} chats cannot run in this editor yet`); };
const codex = { open: codexPending, new: codexPending, close: codexPending };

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

  const claude = createClaudeAgent({
    noFolder,
    claudeDir: path.join(os.homedir(), '.claude'),
    report: (sessionId) => client.strayPanel(sessionId),
    openFile: (file, line, folder, raw, sessionId) => client.openFile(folder, file, line, raw, sessionId),
  });
  const agentOf = (a: CmdArgs | undefined) => (a?.agent === 'codex' ? codex : claude);
  const keepTab = (t: vscode.Tab) => claude.keepTab(t) || t.input instanceof vscode.TabInputTerminal;
  const closeAllChats = () => claude.closeAll();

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
    },
    // Codex's part is a placeholder until its module reports the real state.
    agents: () => [agentStatus('claude', 'anthropic.claude-code'), agentStatus('codex', 'openai.chatgpt')],
    onHello: () => {
      claude.helloSeen();
      if (setupDone) return;
      setupDone = true; // restored tabs/sidebar only need clearing once per window
      return (async () => {
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        terminals.closeAll(); // terminals revived after a reload or crash
        await closeAllChats();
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
