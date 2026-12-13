import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Patches applied to the Codex extension (openai.chatgpt) at build time (`npm run vendor`), design spec C1-C8.
// For now only the manifest (C7): every in-editor way of opening, starting or listing a Codex chat is removed, and the
// extension no longer activates on its own, so Codex stays unusable and idle until the hub opens Codex chats itself.
// extension.js is not touched yet.

/** Files whose content is hashed into the vendor stamp: a change here re-runs the build. */
export const PATCH_FILES = [fileURLToPath(import.meta.url)];

const id = (c) => `chatgpt.${c}`;
/** Short names of the extension commands hidden from the palette; the full id is `chatgpt.<name>`. Every contributed command must be here or in KEPT_COMMANDS. */
export const HIDDEN_COMMANDS = ['implementTodo', 'openSidebar', 'openCommandMenu', 'newCodexPanel', 'addToThread', 'addFileToThread', 'newChat', 'dumpNuxState', 'resetNuxState'];
const KEPT_COMMANDS = [];
// Ctrl+N: a new chat in the sidebar.
const KEYBINDINGS_REMOVED = ['newChat'];
// The sidebar and secondary-sidebar chat (its home lists chats and starts new ones). Their containers go with them.
const REMOVED_VIEWS = ['chatgpt.sidebarView', 'chatgpt.sidebarSecondaryView'];
// Menu entries that open the sidebar or start a chat: the editor-title button on every tab, the editor and tab context
// menus (add to chat), the sidebar's context menu (new chat) and the native chat-sessions view's new-session button.
const MENUS_REMOVED = {
  'editor/title': ['openSidebar'],
  'editor/context': ['addToThread'],
  'editor/title/context': ['addFileToThread'],
  'webview/context': ['newChat'],
  'chatSessions/newSession': ['newCodexPanel'],
};
// The native chat-sessions list, and the proposed APIs behind it (the extension guards both calls).
const CHAT_SESSION_TYPES = ['openai-codex'];
const API_PROPOSALS = ['chatSessionsProvider', 'languageModelProxy'];
// Codex dictation is a separate extension the hub does not vendor; as a pack entry the editor would try to install it.
const EXTENSION_PACK = ['openai.codex-audio'];
// Activation starts the app-server at once (codex.exe, which creates and migrates the databases in the Codex home), so
// these go: the extension activates only through the implicit events of its commands and chat tab, which nothing in
// the editor can trigger until the hub runs one (D45, D10).
const ACTIVATION_EVENTS = ['onStartupFinished', 'onUri'];
// Settings whose default the patch turns off: the "Implement with Codex" CodeLens above every TODO comment runs
// chatgpt.implementTodo through executeCommand, past the hidden palette entry.
const SETTINGS_OFF = ['chatgpt.commentCodeLensEnabled'];
// VS Code adds an activation event for each language that has a configuration (onLanguage:codex-rules), so opening any
// *.rules file (Firestore's too) would activate the extension. The language and its grammar go; the hub needs neither.
const LANGUAGES_REMOVED = ['codex-rules'];
// The contribution points left after the patch. VS Code derives activation events from many others (authentication,
// chatParticipants, languageModelTools, terminal, taskDefinitions, notebooks, ...), so a bump that adds one fails the
// build until it is reviewed. commands gives onCommand and customEditors onCustomEditor, which only the hub triggers.
const KEPT_CONTRIBUTIONS = ['commands', 'configuration', 'customEditors', 'menus'];
/** The chat tab itself: kept, the hub opens Codex chats in it. */
export const CONVERSATION_EDITOR = 'chatgpt.conversationEditor';

const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every((x) => a.includes(x));

/**
 * The extension's package.json with every in-editor way of opening, starting or listing a chat switched off (C7), and
 * no activation of its own (no activation events, no `.rules` language).
 * Throws when a listed entry is absent, and when the manifest contributes a command, keybinding, view, menu entry or
 * other contribution point that is not listed here, so a pin bump that adds one fails the build until it is reviewed.
 */
export function patchCodexPackageJson(pkg) {
  const out = structuredClone(pkg);
  const c = out.contributes;
  if (!c) throw new Error('package.json: no contributes');

  if (out.extensionDependencies?.length) throw new Error(`package.json: new extensionDependencies ${out.extensionDependencies.join(', ')}`);
  if (!sameSet(out.extensionPack, EXTENSION_PACK)) throw new Error(`package.json: extensionPack is not ${EXTENSION_PACK.join(', ')}`);
  delete out.extensionPack;
  if (!sameSet(out.enabledApiProposals, API_PROPOSALS)) throw new Error(`package.json: enabledApiProposals is not ${API_PROPOSALS.join(', ')}`);
  delete out.enabledApiProposals;
  if (!sameSet(c.chatSessions?.map((s) => s.type), CHAT_SESSION_TYPES)) throw new Error(`package.json: chatSessions is not ${CHAT_SESSION_TYPES.join(', ')}`);
  delete c.chatSessions;
  delete c.walkthroughs; // none in this build; a later one would reach the sidebar or a new chat
  if (!sameSet(out.activationEvents, ACTIVATION_EVENTS)) throw new Error(`package.json: activationEvents is not ${ACTIVATION_EVENTS.join(', ')}`);
  out.activationEvents = [];

  const settings = [c.configuration ?? []].flat().map((x) => x?.properties ?? {});
  for (const name of SETTINGS_OFF) {
    const setting = settings.find((p) => p[name])?.[name];
    if (setting?.type !== 'boolean') throw new Error(`package.json: no boolean setting ${name}`);
    setting.default = false;
  }

  const commands = (c.commands ?? []).map((x) => x.command);
  for (const name of HIDDEN_COMMANDS) if (!commands.includes(id(name))) throw new Error(`package.json: no command ${id(name)}`);
  const unlisted = commands.filter((x) => ![...HIDDEN_COMMANDS, ...KEPT_COMMANDS].some((n) => x === id(n)));
  if (unlisted.length) throw new Error(`package.json: new command ${unlisted.join(', ')}: hide it or keep it in patchesCodex.mjs`);
  const menus = (c.menus ??= {});
  const palette = (menus.commandPalette ??= []);
  for (const name of HIDDEN_COMMANDS) {
    const entry = palette.find((e) => e.command === id(name));
    if (entry) entry.when = 'false';
    else palette.push({ command: id(name), when: 'false' });
  }

  for (const name of KEYBINDINGS_REMOVED) {
    if (!c.keybindings?.some((k) => k.command === id(name))) throw new Error(`package.json: no keybinding for ${id(name)}`);
  }
  c.keybindings = c.keybindings.filter((k) => !KEYBINDINGS_REMOVED.some((n) => k.command === id(n)));
  if (c.keybindings.length) throw new Error(`package.json: new keybinding for ${c.keybindings.map((k) => k.command).join(', ')}`);
  delete c.keybindings;

  for (const [menu, names] of Object.entries(MENUS_REMOVED)) {
    for (const name of names) if (!menus[menu]?.some((e) => e.command === id(name))) throw new Error(`package.json: no ${menu} entry for ${id(name)}`);
    menus[menu] = menus[menu].filter((e) => !names.some((n) => e.command === id(n)));
    if (menus[menu].length) throw new Error(`package.json: new ${menu} entry for ${menus[menu].map((e) => e.command).join(', ')}`);
    delete menus[menu];
  }
  const otherMenus = Object.keys(menus).filter((m) => m !== 'commandPalette');
  if (otherMenus.length) throw new Error(`package.json: new menu ${otherMenus.join(', ')}`);

  // VS Code adds a "Focus on ... View" command for every contributed view.
  for (const view of REMOVED_VIEWS) {
    const container = Object.entries(c.views ?? {}).find(([, views]) => views.some((v) => v.id === view))?.[0];
    if (!container) throw new Error(`package.json: no view ${view}`);
    c.views[container] = c.views[container].filter((v) => v.id !== view);
    if (c.views[container].length) continue;
    delete c.views[container];
    const places = Object.entries(c.viewsContainers ?? {}).filter(([, list]) => list.some((x) => x.id === container));
    if (!places.length) throw new Error(`package.json: no view container ${container}`);
    for (const [place, list] of places) {
      c.viewsContainers[place] = list.filter((x) => x.id !== container);
      if (!c.viewsContainers[place].length) delete c.viewsContainers[place];
    }
  }
  const views = Object.values(c.views).flat().map((v) => v.id);
  if (views.length) throw new Error(`package.json: new view ${views.join(', ')}`);
  delete c.views;
  const containers = Object.values(c.viewsContainers ?? {}).flat().map((x) => x.id);
  if (containers.length) throw new Error(`package.json: new view container ${containers.join(', ')}`);
  delete c.viewsContainers;
  if (c.viewsWelcome) c.viewsWelcome = c.viewsWelcome.filter((w) => !REMOVED_VIEWS.includes(w.view));
  if (c.viewsWelcome?.length) throw new Error(`package.json: new viewsWelcome for ${c.viewsWelcome.map((w) => w.view).join(', ')}`);
  delete c.viewsWelcome;

  if (!sameSet(c.languages?.map((l) => l.id), LANGUAGES_REMOVED)) throw new Error(`package.json: languages is not ${LANGUAGES_REMOVED.join(', ')}`);
  delete c.languages;
  if (!sameSet(c.grammars?.map((g) => g.language), LANGUAGES_REMOVED)) throw new Error(`package.json: grammars is not ${LANGUAGES_REMOVED.join(', ')}`);
  delete c.grammars;

  if (!sameSet(c.customEditors?.map((e) => e.viewType), [CONVERSATION_EDITOR])) throw new Error(`package.json: customEditors is not ${CONVERSATION_EDITOR}`);
  const other = Object.keys(c).filter((k) => !KEPT_CONTRIBUTIONS.includes(k));
  if (other.length) throw new Error(`package.json: new contribution ${other.join(', ')}: review it in patchesCodex.mjs`);
  return out;
}

/** Patches the unpacked extension folder (the VSIX's `extension/`) in place; throws when a patch does not fit. */
export async function patchCodexExtension(dir) {
  const pkgFile = path.join(dir, 'package.json');
  const pkg = patchCodexPackageJson(JSON.parse(await fs.readFile(pkgFile, 'utf8')));
  await fs.writeFile(pkgFile, JSON.stringify(pkg, null, 2));
}

/** The vendor build's view of this patcher (scripts/vendorLib.mjs, PATCHERS). */
export const patcher = {
  /** Patch code hashed into the stamp. */
  code: PATCH_FILES,
  /** Files the patches write, relative to the extension folder; their result is hashed into the stamp. */
  patched: ['package.json'],
  /** Other files the package must hold: the extension's entry point and the bundled CLI that runs every chat. */
  required: ['out/extension.js', 'bin/windows-x86_64/codex.exe'],
  patch: patchCodexExtension,
};
