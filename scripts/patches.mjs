import { fileURLToPath } from 'node:url';

// Patches applied to the Claude extension at build time (`npm run vendor`).
// D7: dictation and live streaming outside the desktop app.
const DICTATION = /isSpeechToTextEnabled\(\)\{if\((\w+)\.env\.remoteName\|\|this\.isConfined\(\)\)return!1;/;
const DICTATION_DONE = 'isSpeechToTextEnabled(){if(this.isConfined())return!1;';
const STREAMING = /includePartialMessages:!(\w+)\.env\.remoteName/;
const STREAMING_DONE = 'includePartialMessages:!0';
// Folder hook: the hub (helper extension, Task 8) picks each chat's folder through globalThis.__agentHubCwd.
const SETUP_PANEL = /setupPanel\((\w+),(\w+),[^)]*\)\{/g; // the definition; call sites are followed by ";" or ","
const WORKSPACE_FOLDERS = /(\w+)=(\w+)\(\)\.map\(\((\w+)\)=>\3\.uri\.fsPath\)/;
const FOLDER_DONE = 'globalThis.__agentHubCwd?.(';
const BODY_WINDOW = 600; // shortcut: the folder read sits ~170 chars into setupPanel (2.1.337); the version pin makes a window enough
// The chat's "new tab" and "open in editor" requests do nothing: the hub opens chats.
const HANDLERS = ['new_conversation_tab', 'open_in_editor'];

/** Files whose content is hashed into the vendor stamp: a change here re-runs the build. */
export const PATCH_FILES = [fileURLToPath(import.meta.url)];

/** Chat UI buttons that open a chat from inside the editor; hidden by CSS. */
export const CHAT_SELECTORS = ['button[aria-label="New session"]', 'button[aria-label="Session history"]'];

const count = (src, needle) => src.split(needle).length - 1;

function patchFolder(src) {
  if (src.includes(FOLDER_DONE)) return src;
  const defs = [...src.matchAll(SETUP_PANEL)];
  if (defs.length !== 1) return null;
  const [def] = defs;
  const sid = def[2]; // the definition's second parameter, not whatever the call site passes
  const start = def.index + def[0].length;
  const body = src.slice(start, start + BODY_WINDOW);
  const m = WORKSPACE_FOLDERS.exec(body);
  if (!m) return null;
  const replacement = `${m[1]}=${FOLDER_DONE}${sid})??[process.env.AGENT_HUB_NO_FOLDER||(()=>{throw new Error("Agent Hub: no folder for this chat")})()]`;
  return src.slice(0, start + m.index) + replacement + src.slice(start + m.index + m[0].length);
}

function patchHandler(src, type) {
  const anchor = `type==="${type}"){`;
  const done = `${anchor}return{type:"${type}_response"};`;
  if (count(src, anchor) !== 1) return null;
  return src.includes(done) ? src : src.replace(anchor, () => done);
}

/** @param {string} src @returns {{ ok: true, out: string } | { ok: false, missing: string[] }} */
export function patchExtensionJs(src) {
  const missing = [];
  let out = src;
  // Function replacers: a '$' in the replacement must not be interpreted.
  if (DICTATION.test(out)) out = out.replace(DICTATION, () => DICTATION_DONE);
  else if (!out.includes(DICTATION_DONE)) missing.push('dictation');
  if (STREAMING.test(out)) out = out.replace(STREAMING, () => STREAMING_DONE);
  else if (!out.includes(STREAMING_DONE)) missing.push('streaming');
  const folder = patchFolder(out);
  if (folder === null) missing.push('folder');
  else out = folder;
  for (const type of HANDLERS) {
    const patched = patchHandler(out, type);
    if (patched === null) missing.push(`handler:${type}`);
    else out = patched;
  }
  return missing.length ? { ok: false, missing } : { ok: true, out };
}

// The message-actions popup and the slash menu have no stable selector (no aria-label, text only), so the
// elements are dropped from webview/index.js. Each anchor is an exact label string and must match once.
const POPUP_BUTTON = (label) => String.raw`(\w+)\("button",\{className:(\w+)\.popupOption,onClick:\w+,children:\1\("span",\{className:\2\.optionText,children:"${label}"\}\)\}\)`;
const WEBVIEW_DROPS = [
  ['fork', new RegExp(`${POPUP_BUTTON('Fork session from here')},`, 'g')], // first array element: becomes null
  ['fork+rewind', new RegExp(`,${POPUP_BUTTON('Fork session and rewind code')}`, 'g')], // last element of the rewind fragment
  ['slash-new-session', /\w+\.commandRegistry\.registerAction\(\{id:"new-conversation",label:"New session",description:"[^"]*",filterOnly:!0\},"Context",\(\)=>\{[^}]*\}\),/g],
];
const WEBVIEW_REPLACEMENT = { fork: 'null,', 'fork+rewind': '', 'slash-new-session': '' };

/** @param {string} src @returns {{ ok: true, out: string } | { ok: false, missing: string[] }} */
export function patchWebviewJs(src) {
  const missing = [];
  let out = src;
  for (const [name, re] of WEBVIEW_DROPS) {
    if ([...out.matchAll(re)].length === 1) out = out.replace(re, () => WEBVIEW_REPLACEMENT[name]);
    else missing.push(name);
  }
  return missing.length ? { ok: false, missing } : { ok: true, out };
}

/** The button selectors in `selectors` that no longer occur in the chat UI script (aria-label buttons are searched as `ariaLabel:"…"`). */
export function checkSelectors(webviewJs, selectors) {
  return selectors.filter((s) => {
    const label = /\[aria-label="([^"]+)"\]/.exec(s)?.[1];
    return label === undefined || !webviewJs.includes(`ariaLabel:"${label}"`);
  });
}

export const chatCss = (selectors) => `\n${selectors.join(',\n')}{display:none!important}\n`;

const KEYBINDINGS_REMOVED = ['editor.open', 'newConversation', 'reopenClosedSession', 'focus'];
const HIDDEN_COMMANDS = ['editor.open', 'editor.openLast', 'primaryEditor.open', 'window.open', 'sidebar.open', 'terminal.open', 'newConversation', 'reopenClosedSession', 'sessionsView.newSession'];
const EDITOR_TITLE_REMOVED = ['editor.openLast', 'terminal.open']; // the toolbar buttons that open Claude in a new editor tab
const SESSIONS_VIEW = 'claudeVSCodeSessionsList';
const id = (c) => `claude-vscode.${c}`;

/** The extension's package.json with every in-editor way of opening a chat switched off. Throws when a listed entry is absent. */
export function patchPackageJson(pkg) {
  const out = structuredClone(pkg);
  const c = out.contributes;
  for (const name of KEYBINDINGS_REMOVED) {
    if (!c.keybindings.some((k) => k.command === id(name))) throw new Error(`package.json: no keybinding for ${id(name)}`);
  }
  c.keybindings = c.keybindings.filter((k) => !KEYBINDINGS_REMOVED.some((n) => k.command === id(n)));
  const palette = (c.menus.commandPalette ??= []);
  for (const name of HIDDEN_COMMANDS) {
    if (!c.commands.some((x) => x.command === id(name))) throw new Error(`package.json: no command ${id(name)}`);
    const entry = palette.find((e) => e.command === id(name));
    if (entry) entry.when = 'false';
    else palette.push({ command: id(name), when: 'false' });
  }
  if (c.menus['editor/title']) c.menus['editor/title'] = c.menus['editor/title'].filter((e) => !EDITOR_TITLE_REMOVED.some((n) => e.command === id(n)));
  // Sessions list view: its rows and "New session" open chats in editor tabs, and VS Code adds a "Focus on Sessions View" command for it.
  const container = Object.entries(c.views).find(([, views]) => views.some((v) => v.id === SESSIONS_VIEW))?.[0];
  if (!container) throw new Error(`package.json: no view ${SESSIONS_VIEW}`);
  c.views[container] = c.views[container].filter((v) => v.id !== SESSIONS_VIEW);
  if (!c.views[container].length) {
    delete c.views[container];
    for (const [place, list] of Object.entries(c.viewsContainers)) c.viewsContainers[place] = list.filter((x) => x.id !== container);
  }
  for (const [menu, list] of Object.entries(c.menus)) c.menus[menu] = list.filter((e) => !e.when?.includes(SESSIONS_VIEW));
  if (c.viewsWelcome) c.viewsWelcome = c.viewsWelcome.filter((w) => w.view !== SESSIONS_VIEW);
  return out;
}
