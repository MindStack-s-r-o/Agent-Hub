import * as vscode from 'vscode';
import fs from 'node:fs';
import type { TabInfo } from '../../../src/shared/types.js';
import type { CmdArgs, EndChatResult, OpenResult } from '../../../src/shared/protocol.js';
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
// The third argument is the column: without one Claude starts (and locks) a group of its own when no group holds only its tabs.
const openClaude = (sessionId: string | undefined, column: number | undefined) =>
  vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, column, undefined, undefined, { programmatic: 'pin-to-panel' });

export function createClaudeAgent(d: {
  noFolder: string;
  claudeDir: string;
  report(sessionId?: string): void;
  /** The patched open_file request hands file links here (file, line, the chat's folder, raw link, session id). */
  openFile(file: unknown, line: unknown, folder: unknown, raw: unknown, sessionId: unknown): void;
  /** The group that holds the chats (of either agent), if any. */
  chatColumn(): number | undefined;
  /** The patched extension reports a panel's chat switch (the chat it left, whether that still runs). */
  panelSession(sessionId: unknown, left: unknown, leftAlive: unknown): void;
  /** The patched extension reports a pick of a chat that is open in another panel. */
  openChat(sessionId: unknown): void;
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
  // The patched extension calls these for panel chat switches and picks of a chat open elsewhere; it must never see a throw.
  const g = globalThis as { __agentHubPanelSession?: unknown; __agentHubOpenChat?: unknown; __agentHubEndChat?: (s: string) => Promise<EndChatResult>; __agentHubHeldElsewhere?: (s: string) => boolean };
  g.__agentHubPanelSession = (sessionId: unknown, left: unknown, leftAlive: unknown) => {
    try { d.panelSession(sessionId, left, leftAlive); } catch (e) { console.warn('agent-hub-helper: panel report failed:', e); }
  };
  g.__agentHubOpenChat = (sessionId: unknown) => {
    try { d.openChat(sessionId); } catch (e) { console.warn('agent-hub-helper: chat open failed:', e); }
  };

  const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(isTab);

  return {
    async open(a: CmdArgs): Promise<OpenResult> {
      if (a?.sessionId && a.folder) hook.remember(a.sessionId, a.folder);
      await openClaude(a?.sessionId, d.chatColumn());
      // The extension reveals a panel that already shows the chat instead of opening a second one: the hub must know.
      return { held: !!a?.sessionId && g.__agentHubHeldElsewhere?.(a.sessionId) === true };
    },
    // 'current' without the patch: the hub then falls back to `close`, which disposes the whole panel.
    endChat: async (sessionId: string): Promise<EndChatResult> => g.__agentHubEndChat ? g.__agentHubEndChat(sessionId) : 'current',
    async new(a: CmdArgs): Promise<void> {
      if (!a?.folder) throw new Error('new: folder is required');
      await hook.openNew(a.folder, () => openClaude(undefined, d.chatColumn()));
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
        await openClaude(sessionId, d.chatColumn());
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
