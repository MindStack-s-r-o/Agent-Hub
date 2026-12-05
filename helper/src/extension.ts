import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { createHelperClient } from './client.js';
import type { TabInfo } from '../../src/shared/types.js';

const isClaudeTab = (t: vscode.Tab) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('claudeVSCodePanel');
const claudeTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab));
const tabInfos = (): TabInfo[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab).map((t) => ({ label: t.label, active: t.isActive, column: g.viewColumn })));
const openClaude = (sessionId: string | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, undefined, undefined, undefined, { programmatic: 'pin-to-panel' });

export function activate(context: vscode.ExtensionContext): void {
  if (!vscode.env.remoteName?.startsWith('127.0.0.1:')) return; // the bridge does nothing outside the hub's editor
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) return;
  // The hub puts its helper channel into the editor server's environment; without it there is nothing to connect to.
  const port = Number(process.env.AGENT_HUB_HELPER_PORT);
  const token = process.env.AGENT_HUB_HELPER_TOKEN;
  if (!Number.isInteger(port) || port <= 0 || !token) return;

  const closeAllClaude = async () => {
    const tabs = claudeTabs();
    await vscode.window.tabGroups.close(tabs);
    return tabs.length;
  };

  let setupDone = false;
  const client = createHelperClient({
    port,
    token,
    folder,
    windowId: randomUUID(),
    handlers: {
      open: async (args) => { await openClaude(args?.sessionId); },
      new: async () => { await openClaude(undefined); },
      closeAllClaude,
      listTabs: async () => tabInfos(),
    },
    onHello: () => {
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
