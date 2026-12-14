import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomicWrite.js';

export const MACHINE_SETTINGS = {
  'workbench.activityBar.location': 'hidden', 'workbench.statusBar.visible': false, 'workbench.layoutControl.enabled': false,
  'workbench.editor.showTabs': 'none', 'workbench.editor.editorActionsLocation': 'hidden', 'breadcrumbs.enabled': false, 'window.commandCenter': false,
  'workbench.tips.enabled': false, // the empty editor's shortcut hints name commands the hub switches off
  'workbench.secondarySideBar.defaultVisibility': 'hidden', 'chat.disableAIFeatures': true,
  'claudeCode.preferredLocation': 'panel', 'claudeCode.hideOnboarding': true,
  'chatgpt.openOnStartup': false, // Codex's own opening of a chat at start (the extension's default, pinned)
  'terminal.integrated.tabs.enabled': false, 'workbench.panel.defaultLocation': 'bottom', // the panel shows the chat's one terminal, no list to pick another
  'window.autoDetectColorScheme': true, 'workbench.preferredDarkColorTheme': 'Dark+',
  'workbench.preferredLightColorTheme': 'Light+', 'workbench.colorTheme': 'Dark+',
  // The empty editor (once a chat closes) in the chat's colour, the theme's sideBar.background, as the hub's panel card is. Not
  // editor.background: the chat's tool and code blocks read that one to stand out from it.
  'workbench.colorCustomizations': { '[Dark+]': { 'editorGroup.emptyBackground': '#252526' }, '[Light+]': { 'editorGroup.emptyBackground': '#F3F3F3' } },
};

const W = 'workbench.action.', T = W + 'terminal.', X = 'workbench.extensions.action.';
// VS Code's own command filter (lockdown.md section 3, D30): CommandService refuses any id mapped to 'off', from every route (palette, keys, menus, extensions).
export const COMMAND_FILTERS: Record<string, 'off'> = Object.fromEntries([
  // Palette and every quick-access opener (typing '>' turns any of them into the palette)
  ...[W + 'showCommands', W + 'quickOpen', W + 'quickOpenView', W + 'openView', W + 'quickOpenWithModes', W + 'showAllEditors',
    W + 'showAllEditorsByMostRecentlyUsed', W + 'showEditorsInActiveGroup', W + 'openPreviousEditorFromHistory', W + 'gotoLine', W + 'gotoOffset',
    W + 'gotoSymbol', W + 'showAllSymbols', W + 'quickTextSearch', W + 'quickOpenTerm', 'debug.startFromConfig', 'workbench.mcp.browseResources'],
  // Settings, keybindings and themes
  ...[W + 'openSettings', W + 'openSettings2', W + 'openSettingsJson', W + 'openGlobalSettings', W + 'openApplicationSettingsJson',
    W + 'openRawDefaultSettings', W + 'openGlobalKeybindings', W + 'openGlobalKeybindingsFile', W + 'openDefaultKeybindingsFile',
    W + 'selectTheme', W + 'selectIconTheme', W + 'selectProductIconTheme'],
  // Extensions view: every id the bundle registers that shows or focuses it, plus VSIX install and disable-all
  ...['workbench.view.extensions', X + 'focusExtensionsView', X + 'installExtensions', X + 'showRecommendedKeymapExtensions',
    X + 'showLanguageExtensions', X + 'showRecommendedExtensions', X + 'showPopularExtensions', X + 'recentlyPublishedExtensions',
    X + 'installedExtensions', X + 'listBuiltInExtensions', X + 'extensionUpdates', X + 'showEnabledExtensions', X + 'showDisabledExtensions',
    X + 'showExtensionsForLanguage', X + 'showExtensionsWithIds', X + 'listWorkspaceUnsupportedExtensions', X + 'showRecommendedExtension',
    X + 'installVSIX', X + 'disableAll'],
  // Terminal and panel (newLocal is VS Code's default entry, kept in the list on purpose)
  ...[T + 'new', T + 'newLocal', T + 'split', T + 'newWithProfile', T + 'newInActiveWorkspace', T + 'newWithCwd', T + 'selectDefaultShell',
    T + 'toggleTerminal', T + 'focus', W + 'createTerminalEditor', W + 'createTerminalEditorSide', W + 'createTerminalEditorSameGroup',
    T + 'newInNewWindow'], // Ctrl+Shift+Alt+` reaches the key filter as AltGr and the bundle binds it to this
  // Pick, move or kill another chat's terminal, or show another panel view (togglePanel stays allowed: it is the panel's x button)
  ...[T + 'switchTerminal', T + 'focusNext', T + 'focusPrevious', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => T + 'focusAtIndex' + n), T + 'focusTabs',
    T + 'join', T + 'joinActiveTab', T + 'unsplit', T + 'splitActiveTab', T + 'moveToEditor', T + 'moveIntoNewWindow', T + 'attachToSession',
    T + 'detachSession', T + 'killAll', W + 'movePanelToSecondarySideBar', W + 'movePanelToSidePanel', W + 'positionPanelBottom',
    W + 'positionPanelLeft', W + 'positionPanelRight', W + 'positionPanelTop', W + 'nextPanelView', W + 'previousPanelView', W + 'output.toggleOutput', W + 'problems.focus',
    'workbench.actions.view.problems', 'workbench.panel.markers.view.focus'],
  // Other views
  ...['workbench.view.explorer', 'revealInExplorer', 'workbench.view.search', 'workbench.view.scm', 'workbench.view.debug',
    'workbench.debug.action.toggleRepl', W + 'toggleSidebarVisibility', W + 'toggleAuxiliaryBar'],
  // Walkthroughs
  ...[W + 'openWalkthrough'],
  // Every command the Codex extension registers (the sidebar, a new chat, add to chat, its debug entries, Continue on Windows), and the sign-in modal's Configure Trusted Domains
  ...['implementTodo', 'openSidebar', 'openCommandMenu', 'newCodexPanel', 'addToThread', 'addFileToThread', 'newChat', 'dumpNuxState', 'resetNuxState', 'continueOnWindows'].map((n) => 'chatgpt.' + n),
  W + 'manageTrustedDomain',
].map((id) => [id, 'off'] as const));

// Trust off (D19): the hub only opens folders you picked, Claude keeps its own trust prompt, and Restricted Mode
// would silently disable Claude behind the hidden status bar. Application-scoped, so it must be a user setting.
export const USER_SETTINGS_SEED = {
  'extensions.autoUpdate': 'off', 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none',
  'security.workspace.trust.enabled': false,
  'task.allowAutomaticTasks': 'off', // with trust off, a repo's folderOpen tasks would otherwise run unasked
  // Application-scoped, so the machine file would ignore them.
  'window.menuBarVisibility': 'hidden', 'extensions.ignoreRecommendations': true, 'commands.filters': COMMAND_FILTERS,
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

export async function writeMachineSettings(dataDir: string): Promise<void> {
  const file = path.join(dataDir, 'data', 'Machine', 'settings.json');
  const existing = await fs.readFile(file, 'utf8').catch(() => null);
  await writeFileAtomic(file, JSON.stringify({ ...parseObject(existing), ...MACHINE_SETTINGS }, null, 2));
}
