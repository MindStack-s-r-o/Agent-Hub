import * as vscode from 'vscode';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHelperClient } from './client.js';
import type { HelperKind } from '../../src/shared/protocol.js';
import type { TabInfo } from '../../src/shared/types.js';

const isClaudeTab = (t: vscode.Tab) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('claudeVSCodePanel');
const claudeTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab));
const tabInfos = (): TabInfo[] =>
  vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isClaudeTab).map((t) => ({ label: t.label, active: t.isActive, column: g.viewColumn })));
const openClaude = (sessionId: string | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, undefined, undefined, undefined, { programmatic: 'pin-to-panel' });

export function activate(context: vscode.ExtensionContext): void {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) return;
  const kind: HelperKind = vscode.env.remoteName?.startsWith('127.0.0.1:') ? 'embedded' : 'native';

  const closeAllClaude = async () => {
    if (kind !== 'embedded') throw new Error('closeAllClaude is embedded-only');
    const tabs = claudeTabs();
    await vscode.window.tabGroups.close(tabs);
    return tabs.length;
  };

  let setupDone = false;
  const client = createHelperClient({
    hubJsonFile: path.join(process.env.APPDATA ?? '', 'Agent Hub', 'hub.json'),
    kind,
    folder,
    windowId: randomUUID(),
    handlers: {
      open: async (args) => { await openClaude(args?.sessionId); },
      new: async () => { await openClaude(undefined); },
      closeActive: async () => {
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        return !!tab && isClaudeTab(tab) && vscode.window.tabGroups.close(tab);
      },
      closeAllClaude,
      listTabs: async () => tabInfos(),
    },
    onHello: () => {
      if (kind !== 'embedded' || setupDone) return;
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
