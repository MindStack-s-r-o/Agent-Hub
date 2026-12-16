import { readdirSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Patches applied to the Codex extension (openai.chatgpt) at build time (`npm run vendor`), design spec C1-C8.
// The manifest (C7): every in-editor way of opening, starting or listing a Codex chat is removed, the extension does not
// activate on its own, and it depends on the helper extension, so the helper is active before Codex runs anything.
// extension.js (C1, C2, C4, F26): splices that report its panels, threads and webview requests to the helper through
// globalThis.__agentHubCodex (every call guarded: a throwing or missing hook never breaks the extension), and keep the
// helper's token out of codex.exe's environment. webview/index.html (C4): a style hiding the chat controls that open chats.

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

/** The helper extension (helper/package.json): Codex depends on it, so it activates first. */
export const HELPER_EXTENSION = 'mindstack.agent-hub-helper';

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

  const unknownDependencies = (out.extensionDependencies ?? []).filter((d) => d !== HELPER_EXTENSION);
  if (unknownDependencies.length) throw new Error(`package.json: new extensionDependencies ${unknownDependencies.join(', ')}`);
  out.extensionDependencies = [HELPER_EXTENSION];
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

const count = (src, needle) => src.split(needle).length - 1;

// The spliced text uses the names around each anchor in the minified scope: `t` (the webview panel, or the webview in
// handleMessage) and `r` (the message). No free helper name exists there, so every hook call is written inline.
const forPanel = (name, original) => `((o)=>{try{return globalThis.__agentHubCodex?.forPanel?.(t,${JSON.stringify(name)},o)??o}catch{return o}})(${original})`;
const refuse = '(()=>{try{return globalThis.__agentHubCodex?.refuse?.(t,r)===true}catch{return false}})()';
const SPLICES = [
  // C2: the connection and views of the activation (the helper is always active by now, C7).
  ['let G=new sH(j,q);', (a) => `${a}try{globalThis.__agentHubCodex?.register?.({connection:m,views:j})}catch{}`],
  // C2, C1: per panel, the manager that runs its threads and the project, roots and state that give it a folder.
  ...[
    ['appServerManagers', 'appServerManagers:this.hostedManager', 'this.hostedManager'],
    ['projectCatalog', 'projectCatalog:this.projectCatalog', 'this.projectCatalog'],
    ['workspaceRoots', 'workspaceRoots:new G2(this.appServerClient,this.workspaceStoragePath)', 'new G2(this.appServerClient,this.workspaceStoragePath)'],
    ['applicationState', 'applicationState:this.globalStateService', 'this.globalStateService'],
  ].map(([name, anchor, original]) => [anchor, () => `${name}:${forPanel(name, original)}`]),
  // C5: try each of Codex's resolved paths through the hub. Explorer reveals still use the original command.
  ['openIn:this.openIn,gitRepository:', () => `openIn:${forPanel('openIn', 'this.openIn')},gitRepository:`],
  ['async open({path:t,line:r,column:n,cwd:o,target:i}){let s=i==="fileManager"', (a) => a.replace('target:i})', 'target:i},hubOpen)')],
  ['if(s)return await Ho.commands.executeCommand("revealFileInOS",y),!0;if(l==null', (a) => a.replace('if(l==null', 'if(typeof hubOpen==="function")return await hubOpen(y.fsPath,l);if(l==null')],
  // C1, C2: the chat tab's document URI and panel, which tie a panel to the folder the hub opened it for.
  ['resolveCustomEditor(t,r,n){let o=I1(t.uri);', (a) => a.replace('{let o', () => '{try{globalThis.__agentHubCodex?.editor?.(t.uri,r)}catch{}let o')],
  // C4: the webview's own ways to open or restart things; the hook decides.
  ...['open-vscode-command', 'navigate-in-new-editor-tab', 'codex-app-server-restart'].map((type) => [`case"${type}":{`, (a) => `${a}if(${refuse})break;`]),
  // F26: codex.exe and every command it runs get the extension host's environment at spawn time, minus the helper's.
  ['let u={...process.env,...o,PATH:l,RUST_LOG:"warn"', (a) => a.replace('...process.env', () => '...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^AGENT_HUB_/i.test(k)))')],
].map(([anchor, replace]) => ({ anchor, replace: replace(anchor) }));
/** The text each splice of extension.js is anchored on; it must occur exactly once. */
export const EXTENSION_ANCHORS = SPLICES.map((s) => s.anchor);

/**
 * Codex's own methods the helper calls (not spliced): releasing a thread the way Codex does, so a stopped chat can be reopened,
 * and the branches it follows (helper/src/agents/codex.ts). Without them a stopped chat reopens unable to send.
 */
export const EXTENSION_CALLS = ['discardConversationFromCache(t){', 'forkConversationFromLatest(t){', 'forkConversationFromTurn(t){'];

/** extension.js with every splice applied. Throws naming the anchor when one is not found exactly once, or when the result does not parse. */
export function patchCodexExtensionJs(src) {
  for (const call of EXTENSION_CALLS) if (!src.includes(call)) throw new Error(`out/extension.js: no ${call} (the helper calls it)`);
  for (const { anchor } of SPLICES) {
    const n = count(src, anchor);
    if (n !== 1) throw new Error(`out/extension.js: expected one ${JSON.stringify(anchor)}, found ${n}`);
  }
  let out = src;
  for (const { anchor, replace } of SPLICES) out = out.replace(anchor, () => replace); // a function: a '$' in the splice stays literal
  new vm.Script(out, { filename: 'extension.js' }); // a bad splice would only show as an extension that fails to activate
  return out;
}

/**
 * The chat controls that start a chat outside the hub: the message id of the label, its English default (the webview ships
 * about 66 translated catalogs, switched on by a remote flag) and whether the label is exact or a prefix (a label that
 * goes on with a count in the user's language). Recent chats stays shown: its picks reach the hub (D47).
 */
export const HIDDEN_CONTROLS = [
  { id: 'header.newChatTitle', english: 'New chat', exact: true },
];
const STYLE_ID = 'agent-hub';

/** Reads the JSON string literal that starts at `at` of `text`, or null. */
function stringAt(text, at) {
  if (text[at] !== '"') return null;
  let end = at + 1;
  while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
  return JSON.parse(text.slice(at, end + 1));
}

/**
 * Every translation catalog under `assetsDir` (the webview's *.js files) that holds a hidden control's `"<id>":"<text>"`:
 * how many files hold each id, and its distinct texts in the order found.
 */
export function collectCatalogLabels(assetsDir) {
  const counts = Object.fromEntries(HIDDEN_CONTROLS.map((c) => [c.id, 0]));
  const texts = Object.fromEntries(HIDDEN_CONTROLS.map((c) => [c.id, []]));
  for (const rel of readdirSync(assetsDir, { recursive: true }).sort()) {
    if (!String(rel).endsWith('.js')) continue;
    const src = readFileSync(path.join(assetsDir, String(rel)), 'utf8');
    for (const { id } of HIDDEN_CONTROLS) {
      const key = `"${id}":`;
      let at = src.indexOf(key);
      if (at < 0) continue;
      counts[id]++;
      for (; at >= 0; at = src.indexOf(key, at + 1)) {
        const text = stringAt(src, at + key.length);
        if (text !== null && !texts[id].includes(text)) texts[id].push(text);
      }
    }
  }
  return { counts, texts };
}

const cssString = (text) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\n\r\f<]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;

/**
 * The `<style>` element that hides the hidden controls by their accessible label in every language. Throws when a
 * control's message id is in fewer than `minCatalogs` catalogs (a pin bump renamed it).
 */
export function hideStyle(webviewDir, { minCatalogs = 10 } = {}) {
  const { counts, texts } = collectCatalogLabels(path.join(webviewDir, 'assets'));
  const exact = new Set();
  const prefix = new Set();
  for (const { id, english, exact: isExact } of HIDDEN_CONTROLS) {
    if (counts[id] < minCatalogs) throw new Error(`webview: ${id} is in ${counts[id]} catalogs, expected at least ${minCatalogs} (a pin bump renamed it?)`);
    for (const text of [english, ...texts[id]]) {
      const label = isExact ? text : text.split('{')[0].trim();
      if (!label) throw new Error(`webview: ${id} has a label with no text before its first {`);
      (isExact ? exact : prefix).add(label);
    }
  }
  const selectors = [...[...exact].map((l) => `[aria-label=${cssString(l)}]`), ...[...prefix].map((l) => `[aria-label^=${cssString(l)}]`)];
  return `<style id="${STYLE_ID}">${selectors.join(',')}{display:none!important}</style>`;
}

/** index.html with `style` before its one `</head>`. */
export function patchWebviewIndex(html, style) {
  const n = count(html, '</head>');
  if (n !== 1) throw new Error(`webview/index.html: expected one "</head>", found ${n}`);
  return html.replace('</head>', () => `${style}</head>`);
}

/** The file's original text (its `.orig` when an earlier run kept one), so a re-run patches the original again. */
async function readOriginal(file) {
  try {
    return { src: await fs.readFile(`${file}.orig`, 'utf8'), kept: true };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return { src: await fs.readFile(file, 'utf8'), kept: false };
  }
}

/**
 * Patches the unpacked extension folder (the VSIX's `extension/`) in place; throws when a patch does not fit, and then
 * writes nothing. `minCatalogs` is the fewest translation catalogs a hidden control's message id may be in.
 */
export async function patchCodexExtension(dir, { minCatalogs } = {}) {
  const pkgFile = path.join(dir, 'package.json');
  const jsFile = path.join(dir, 'out', 'extension.js');
  const htmlFile = path.join(dir, 'webview', 'index.html');
  const pkg = patchCodexPackageJson(JSON.parse(await fs.readFile(pkgFile, 'utf8')));
  const js = await readOriginal(jsFile);
  const jsOut = patchCodexExtensionJs(js.src);
  const html = await readOriginal(htmlFile);
  const htmlOut = patchWebviewIndex(html.src, hideStyle(path.join(dir, 'webview'), { minCatalogs }));
  for (const [file, original] of [[jsFile, js], [htmlFile, html]]) if (!original.kept) await fs.writeFile(`${file}.orig`, original.src);
  await fs.writeFile(jsFile, jsOut);
  await fs.writeFile(htmlFile, htmlOut);
  await fs.writeFile(pkgFile, JSON.stringify(pkg, null, 2));
}

/** The vendor build's view of this patcher (scripts/vendorLib.mjs, PATCHERS). */
export const patcher = {
  /** Patch code hashed into the stamp. */
  code: PATCH_FILES,
  /** Files the patches write, relative to the extension folder; their result is hashed into the stamp. */
  patched: ['package.json', 'out/extension.js', 'webview/index.html'],
  /** Other files the package must hold: the extension's entry point and the bundled CLI that runs every chat. */
  required: ['out/extension.js', 'bin/windows-x86_64/codex.exe'],
  patch: patchCodexExtension,
};
