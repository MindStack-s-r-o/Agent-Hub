import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHelperClient } from './client.js';
import { createFolderHook } from './folders.js';
import { createTerminals } from './terminals.js';
import type { TabInfo } from '../../src/shared/types.js';
import { agentInfo } from '../../src/shared/agents.js';
import type { CmdArgs, EndChatResult, OpenResult } from '../../src/shared/protocol.js';

const HEAD_BYTES = 16 * 1024;
const readHead = (file: string): string | null => {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally { fs.closeSync(fd); }
};

const isClaudeTab = (t: vscode.Tab) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('claudeVSCodePanel');
const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const claudeTabs = () => allTabs().filter(isClaudeTab);
// Close Open Files keeps chats, terminals and pending permission diffs (closing one rejects the edit; answered, it closes itself).
// The extension's own test for a proposed edit (its panel's diffs and the CLI's through its IDE server); the vendor build fails
// when either scheme is gone (DIFF_SCHEMES in scripts/patches.mjs).
const DIFF_SCHEMES = ['_claude_vscode_fs_right', '_claude_fs_right'];
const keepTab = (t: vscode.Tab) => isClaudeTab(t) || t.input instanceof vscode.TabInputTerminal
  || (t.input instanceof vscode.TabInputTextDiff && DIFF_SCHEMES.includes(t.input.modified.scheme));
const tabInfos = (): TabInfo[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab).map((t) => ({ label: t.label, active: t.isActive, column: g.viewColumn })));
// The client has checked that open, new and close name a known agent; only Claude's chats run here so far.
const claudeOnly = (a: CmdArgs | undefined) => {
  if (a?.agent !== 'claude') throw new Error(`${a?.agent ? agentInfo(a.agent).label : 'These'} chats cannot run in this editor yet`);
};
const openClaude = (sessionId: string | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, undefined, undefined, undefined, { programmatic: 'pin-to-panel' });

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

  const dbgFile = path.join(path.dirname(noFolder), 'stop-debug.log'); // [DEBUG-st0p]
  const dbg = (what: string) => { try { if ((fs.statSync(dbgFile, { throwIfNoEntry: false })?.size ?? 0) > 5_000_000) fs.renameSync(dbgFile, dbgFile.replace(/\.log$/, '.old.log')); fs.appendFileSync(dbgFile, `${new Date().toISOString()} ${what} ${JSON.stringify(tabInfos())}\n`); } catch { /* [DEBUG-st0p] */ } };

  const closeAllClaude = async () => {
    const tabs = claudeTabs();
    await vscode.window.tabGroups.close(tabs);
    return tabs.length;
  };

  // The editors the extension opens beside the chats (memory files, tool output, previews): with tabs hidden nothing else closes them.
  // Not awaited: a dirty editor's save prompt would block the command queue.
  const closeFiles = async () => {
    const tabs = allTabs().filter((t) => !keepTab(t));
    vscode.window.tabGroups.close(tabs).then(undefined, (e) => console.error('agent-hub-helper: closing files failed:', e));
    return tabs.length;
  };

  // Closes the chat's own panel (the session-panel patch), which ends its claude.exe like the tab's x.
  // Fallback when Claude has no panel bound to the id: open it, then close the focused column's tab.
  // shortcut: the fallback trusts that the open has made the chat active (the reveal can land late), use the panel lookup.
  const close = async (sessionId: string) => {
    const panelOf = (globalThis as { __agentHubPanel?: (s: string) => { dispose(): void } | undefined }).__agentHubPanel;
    let panel = panelOf?.(sessionId);
    if (!panel) {
      await openClaude(sessionId);
      panel = panelOf?.(sessionId);
    }
    if (panel) {
      dbg(`close ${sessionId} panel tabs=`); // [DEBUG-st0p]
      panel.dispose();
      return 1;
    }
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    dbg(`close ${sessionId} fallback closing=${JSON.stringify(tab?.label)} tabs=`); // [DEBUG-st0p]
    if (!tab || !isClaudeTab(tab)) return 0;
    await vscode.window.tabGroups.close(tab);
    return 1;
  };

  // Hook the patched Claude extension calls (via globalThis) for each panel it creates, to learn the chat's folder.
  const hook = createFolderHook({
    noFolder,
    claudeDir: path.join(os.homedir(), '.claude'),
    report: (sessionId) => client.strayPanel(sessionId),
    exists: fs.existsSync,
    readHead,
  });
  (globalThis as { __agentHubCwd?: unknown }).__agentHubCwd = hook.cwdFor;
  // The patched open_file request hands file links here (path, line, the chat's folder); the hub opens desktop VS Code.
  (globalThis as { __agentHubOpenFile?: unknown }).__agentHubOpenFile = (file: unknown, line: unknown, folder: unknown, raw: unknown, sessionId: unknown) =>
    client.openFile(folder, file, line, raw, sessionId);
  // The patched Claude extension reports panel chat switches and picks of a chat open elsewhere; it must never see a throw.
  const g = globalThis as { __agentHubPanelSession?: unknown; __agentHubOpenChat?: unknown; __agentHubEndChat?: (s: string) => Promise<EndChatResult>; __agentHubHeldElsewhere?: (s: string) => boolean };
  g.__agentHubPanelSession = (sessionId: unknown, left: unknown, leftAlive: unknown) => {
    try { client.panelSession(sessionId, left, leftAlive); } catch (e) { console.warn('agent-hub-helper: panel report failed:', e); }
  };
  g.__agentHubOpenChat = (sessionId: unknown) => {
    try { client.openChat(sessionId); } catch (e) { console.warn('agent-hub-helper: chat open failed:', e); }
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
      open: async (args) => {
        claudeOnly(args);
        if (args?.sessionId && args.folder) hook.remember(args.sessionId, args.folder);
        dbg(`open ${args?.sessionId} before tabs=`); // [DEBUG-st0p]
        await openClaude(args?.sessionId);
        dbg(`open ${args?.sessionId} after tabs=`); // [DEBUG-st0p]
        // The extension reveals a panel that already shows the chat instead of opening a second one: the hub must know.
        return { held: !!args?.sessionId && g.__agentHubHeldElsewhere?.(args.sessionId) === true } satisfies OpenResult;
      },
      new: async (args) => {
        claudeOnly(args);
        if (!args?.folder) throw new Error('new: folder is required');
        await hook.openNew(args.folder, () => openClaude(undefined));
      },
      closeAllClaude,
      closeFiles,
      close: async (a) => {
        claudeOnly(a);
        if (a?.folder) hook.remember(a.sessionId!, a.folder);
        return close(a!.sessionId!);
      },
      listTabs: async () => tabInfos(),
      // The client has validated the args of each terminal command.
      terminal: async (a) => terminals.open(a!.sessionId!, a!.folder!),
      showTerminal: (a) => terminals.show(a!.sessionId, a!.visible!),
      closeTerminal: async (a) => terminals.close(a!.sessionId!),
      closeAllTerminals: async () => terminals.closeAll(),
      restartTerminal: async (a) => terminals.restart(a!.from!, a!.sessionId!, a!.visible!),
      terminals: async () => terminals.list(),
      // 'current' without the patch: the hub then falls back to `close`, which disposes the whole panel.
      endChat: async (a): Promise<EndChatResult> => g.__agentHubEndChat ? g.__agentHubEndChat(a!.sessionId!) : 'current',
    },
    onHello: () => {
      hook.helloSeen();
      if (setupDone) return;
      setupDone = true; // restored tabs/sidebar only need clearing once per window
      return (async () => {
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        terminals.closeAll(); // terminals revived after a reload or crash
        await closeAllClaude();
      })().catch((e) => console.error('agent-hub-helper: window cleanup failed:', e));
    },
  });

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(() => { dbg('tabsChanged tabs='); client.tabsChanged(tabInfos()); }), // [DEBUG-st0p]
    vscode.window.onDidCloseTerminal((t) => { terminals.closed(t).catch((e) => console.error('agent-hub-helper: closing the terminal panel failed:', e)); }),
    vscode.window.onDidChangeTerminalShellIntegration((e) => terminals.integrated(e.terminal)),
    vscode.window.onDidStartTerminalShellExecution((e) => terminals.started(e.terminal)),
    vscode.window.onDidEndTerminalShellExecution((e) => terminals.ended(e.terminal)),
    { dispose: () => client.stop() },
  );
}

export function deactivate(): void { /* disposables handle cleanup */ }
