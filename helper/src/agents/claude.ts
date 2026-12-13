import * as vscode from 'vscode';
import fs from 'node:fs';
import type { TabInfo } from '../../../src/shared/types.js';
import type { CmdArgs } from '../../../src/shared/protocol.js';
import { createFolderHook } from '../folders.js';

const HEAD_BYTES = 16 * 1024;
const readHead = (file: string): string | null => {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally { fs.closeSync(fd); }
};

const isTab = (t: vscode.Tab) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('claudeVSCodePanel');
// The extension's own test for a proposed edit (its panel's diffs and the CLI's through its IDE server); the vendor build fails
// when either scheme is gone (DIFF_SCHEMES in scripts/patches.mjs).
const DIFF_SCHEMES = ['_claude_vscode_fs_right', '_claude_fs_right'];
// Close Open Files keeps chats and pending permission diffs (closing one rejects the edit; answered, it closes itself).
const keepTab = (t: vscode.Tab) => isTab(t)
  || (t.input instanceof vscode.TabInputTextDiff && DIFF_SCHEMES.includes(t.input.modified.scheme));
const openClaude = (sessionId: string | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, undefined, undefined, undefined, { programmatic: 'pin-to-panel' });

export function createClaudeAgent(d: {
  noFolder: string;
  claudeDir: string;
  report(sessionId?: string): void;
  /** The patched open_file request hands file links here (file, line, the chat's folder, raw link, session id). */
  openFile(file: unknown, line: unknown, folder: unknown, raw: unknown, sessionId: unknown): void;
}) {
  // Hook the patched Claude extension calls (via globalThis) for each panel it creates, to learn the chat's folder.
  const hook = createFolderHook({
    noFolder: d.noFolder,
    claudeDir: d.claudeDir,
    report: d.report,
    exists: fs.existsSync,
    readHead,
  });
  (globalThis as { __agentHubCwd?: unknown }).__agentHubCwd = hook.cwdFor;
  (globalThis as { __agentHubOpenFile?: unknown }).__agentHubOpenFile = d.openFile;

  const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(isTab);

  return {
    async open(a: CmdArgs): Promise<void> {
      if (a?.sessionId && a.folder) hook.remember(a.sessionId, a.folder);
      await openClaude(a?.sessionId);
    },
    async new(a: CmdArgs): Promise<void> {
      if (!a?.folder) throw new Error('new: folder is required');
      await hook.openNew(a.folder, () => openClaude(undefined));
    },
    // Closes the chat's own panel (the session-panel patch), which ends its claude.exe like the tab's x.
    // Fallback when Claude has no panel bound to the id: open it, then close the focused column's tab.
    // shortcut: the fallback trusts that the open has made the chat active (the reveal can land late), use the panel lookup.
    async close(a: CmdArgs): Promise<number> {
      const sessionId = a!.sessionId!;
      if (a?.folder) hook.remember(sessionId, a.folder);
      const panelOf = (globalThis as { __agentHubPanel?: (s: string) => { dispose(): void } | undefined }).__agentHubPanel;
      let panel = panelOf?.(sessionId);
      if (!panel) {
        await openClaude(sessionId);
        panel = panelOf?.(sessionId);
      }
      if (panel) {
        panel.dispose();
        return 1;
      }
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (!tab || !isTab(tab)) return 0;
      await vscode.window.tabGroups.close(tab);
      return 1;
    },
    isTab,
    keepTab,
    tabInfos: (): TabInfo[] =>
      vscode.window.tabGroups.all.flatMap((g) => g.tabs.filter(isTab).map((t) => ({ label: t.label, active: t.isActive, column: g.viewColumn }))),
    async closeAll(): Promise<number> {
      const open = tabs();
      await vscode.window.tabGroups.close(open);
      return open.length;
    },
    helloSeen: () => hook.helloSeen(),
  };
}
