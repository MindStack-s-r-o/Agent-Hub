import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHelperClient } from './client.js';
import { createFolderHook } from './folders.js';
import type { TabInfo } from '../../src/shared/types.js';

const HEAD_BYTES = 16 * 1024;
const readHead = (file: string): string | null => {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally { fs.closeSync(fd); }
};

const isClaudeTab = (t: vscode.Tab) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('claudeVSCodePanel');
const claudeTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab));
const tabInfos = (): TabInfo[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab).map((t) => ({ label: t.label, active: t.isActive, column: g.viewColumn })));
const openClaude = (sessionId: string | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, undefined, undefined, undefined, { programmatic: 'pin-to-panel' });

export function activate(context: vscode.ExtensionContext): void {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) return;
  // The hub puts its helper channel into the editor server's environment; without it there is nothing to connect to.
  const port = Number(process.env.AGENT_HUB_HELPER_PORT);
  const token = process.env.AGENT_HUB_HELPER_TOKEN;
  // The patched Claude extension falls back to this folder for panels the hub did not place.
  const noFolder = process.env.AGENT_HUB_NO_FOLDER;
  if (!Number.isInteger(port) || port <= 0 || !token || !noFolder) {
    console.error('agent-hub-helper: not running inside the hub editor (AGENT_HUB_HELPER_PORT/TOKEN/AGENT_HUB_NO_FOLDER missing); not activating');
    return;
  }
  // Terminals and Claude's Bash commands spawned later by this extension host must not inherit the helper channel.
  delete process.env.AGENT_HUB_HELPER_TOKEN;
  delete process.env.AGENT_HUB_HELPER_PORT;

  const closeAllClaude = async () => {
    const tabs = claudeTabs();
    await vscode.window.tabGroups.close(tabs);
    return tabs.length;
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

  let setupDone = false;
  const client: ReturnType<typeof createHelperClient> = createHelperClient({
    port,
    token,
    folder,
    windowId: randomUUID(),
    handlers: {
      open: async (args) => {
        if (args?.sessionId && args.folder) hook.remember(args.sessionId, args.folder);
        await openClaude(args?.sessionId);
      },
      new: async (args) => {
        if (!args?.folder) throw new Error('new: folder is required');
        hook.expectNew(args.folder);
        await openClaude(undefined);
        if (hook.takeNewUnused()) throw new Error('Claude did not take folder ' + args.folder);
      },
      closeAllClaude,
      listTabs: async () => tabInfos(),
    },
    onHello: () => {
      hook.helloSeen();
      if (setupDone) return;
      setupDone = true; // restored tabs/sidebar only need clearing once per window
      return (async () => {
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        await closeAllClaude();
      })().catch((e) => console.error('agent-hub-helper: window cleanup failed:', e));
    },
  });

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(() => client.tabsChanged(tabInfos())),
    { dispose: () => client.stop() },
  );
}

export function deactivate(): void { /* disposables handle cleanup */ }
