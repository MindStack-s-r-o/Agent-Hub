import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomicWrite.js';

export const MACHINE_SETTINGS = {
  'workbench.activityBar.location': 'hidden', 'workbench.statusBar.visible': false, 'workbench.layoutControl.enabled': false,
  'workbench.editor.showTabs': 'none', 'workbench.editor.editorActionsLocation': 'hidden', 'breadcrumbs.enabled': false, 'window.commandCenter': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden', 'chat.disableAIFeatures': true,
  'claudeCode.preferredLocation': 'panel', 'claudeCode.hideOnboarding': true,
};

// Trust off (D19): the hub only opens folders you picked, Claude keeps its own trust prompt, and Restricted Mode
// would silently disable Claude behind the hidden status bar. Application-scoped, so it must be a user setting.
export const USER_SETTINGS_SEED = {
  'extensions.autoUpdate': 'off', 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none',
  'security.workspace.trust.enabled': false,
  'task.allowAutomaticTasks': 'off', // with trust off, a repo's folderOpen tasks would otherwise run unasked
};

// shortcut: plain JSON.parse, so JSONC (comments/trailing commas) counts as invalid; upgrade if VS Code-written JSONC shows up here.
function parseObject(json: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json ?? '');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

/** Existing user settings plus the seed; null when existing settings are present but unparsable (leave them untouched). */
export function mergeUserSettings(existingJson: string | null): string | null {
  const existing = existingJson === null ? {} : parseObject(existingJson);
  return existing && JSON.stringify({ ...existing, ...USER_SETTINGS_SEED }, null, 2);
}

// Default chords that close editors. The key filter in viewSecurity only sees single keys, so the two-step Ctrl+K chords
// (and Ctrl+W / Ctrl+F4, as a second line) are unbound here, in the user's keybindings.json. Keys read from the bundled workbench.
const CLOSE_BINDINGS: [string, string][] = [
  ['ctrl+w', 'workbench.action.closeActiveEditor'], ['ctrl+f4', 'workbench.action.closeActiveEditor'],
  ['ctrl+w', 'workbench.action.closeGroup'], ['ctrl+f4', 'workbench.action.closeGroup'],
  ['ctrl+k w', 'workbench.action.closeEditorsInGroup'], ['ctrl+k u', 'workbench.action.closeUnmodifiedEditors'],
  ['ctrl+k ctrl+w', 'workbench.action.closeAllEditors'], ['ctrl+k ctrl+shift+w', 'workbench.action.closeAllGroups'],
];
export const CLOSE_UNBINDINGS = CLOSE_BINDINGS.map(([key, command]) => ({ key, command: '-' + command }));

/** Existing user keybindings plus the unbindings; null when existing keybindings are present but not a plain JSON array (leave them untouched). */
export function mergeUserKeybindings(existingJson: string | null): string | null {
  let existing: unknown[] = [];
  if (existingJson !== null) {
    try { const v: unknown = JSON.parse(existingJson); if (!Array.isArray(v)) return null; existing = v; } catch { return null; }
  }
  const has = (u: { key: string; command: string }) => existing.some((e) => (e as Record<string, unknown> | null)?.key === u.key && (e as Record<string, unknown> | null)?.command === u.command);
  return JSON.stringify([...existing, ...CLOSE_UNBINDINGS.filter((u) => !has(u))], null, 2);
}

export async function writeMachineSettings(dataDir: string): Promise<void> {
  const file = path.join(dataDir, 'data', 'Machine', 'settings.json');
  const existing = await fs.readFile(file, 'utf8').catch(() => null);
  await writeFileAtomic(file, JSON.stringify({ ...parseObject(existing), ...MACHINE_SETTINGS }, null, 2));
}
