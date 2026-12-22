import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Patches applied to the Claude extension at build time (`npm run vendor`).
// D7: dictation and live streaming outside the desktop app.
const DICTATION = /isSpeechToTextEnabled\(\)\{if\((\w+)\.env\.remoteName\|\|this\.isConfined\(\)\)return!1;/;
const DICTATION_DONE = 'isSpeechToTextEnabled(){if(this.isConfined())return!1;';
const STREAMING = /includePartialMessages:!(\w+)\.env\.remoteName/;
const STREAMING_DONE = 'includePartialMessages:!0';
// Folder hook (D23): the hub (helper extension) picks each chat's folder through globalThis.__agentHubCwd.
const SETUP_PANEL = /setupPanel\((\w+),(\w+),[^)]*\)\{/g; // the definition; call sites are followed by ";" or ","
const WORKSPACE_FOLDERS = /(\w+)=(\w+)\(\)\.map\(\((\w+)\)=>\3\.uri\.fsPath\)/;
const FOLDER_DONE = 'globalThis.__agentHubCwd?.(';
const BODY_WINDOW = 600; // shortcut: the folder read sits ~170 chars into setupPanel (2.1.337); the version pin makes a window enough
// The chat's "new tab" request does nothing: the hub opens chats. ("open in editor" with a chat goes to the hub, OPEN_CHAT below.)
const HANDLERS = ['new_conversation_tab'];
// File links: the open_file request marks its openFile call, and openFile hands a marked call to the hub (helper global)
// instead of opening a split the hub cannot close. openFile's other callers (settings, memory files, plans) are untouched.
const OPEN_FILE_CALL = /else this\.openFile\((\w+),(\w+),\{([^{}]+)\}\);return\{type:"open_file_response"\}/g;
const OPEN_FILE_DEF = /async openFile\((\w+),(\w+),(\w+)\)\{/g;
const OPEN_FILE_PATH = /(\w+)=\w+\.resolve\(\1\)[,;][\s\S]*?let \w+=\w+\.Uri\.file\(\1\)/; // the hub gets the resolved path
const OPEN_FILE_EDITOR = /let (\w+);try\{\1=this\.panelTab\?\.viewColumn\}catch\{\}/;
const OPEN_FILE_DONE = 'globalThis.__agentHubOpenFile?.(';
// The panel's session, so the hub knows which chat a link came from: the chat the panel last reported (PANEL_SESSION below).
// Guarded: with no map yet the hub gets no id and falls back, the click still works.
const OPEN_FILE_SID = 'globalThis.__agentHubPanelLast?.get(this.panelTab)';
const OPEN_FILE_WINDOW = 4000; // shortcut: the editor part sits ~1600 chars into openFile (2.1.345); the version pin makes a window enough

// The panel lists only transcripts of the interactive entrypoints unless this getter says otherwise; chats written by the SDK
// (entrypoint sdk-ts, sdk-py, sdk-cli) would not resolve and open as an empty new chat. The base-class getter already returns !0.
const PROGRAMMATIC = /get includeProgrammaticSessions\(\)\{return Boolean\(\w+\("claudeProcessWrapper"\)\)\}/g;
const PROGRAMMATIC_DONE = 'get includeProgrammaticSessions(){return!0}';

// Stop closes a chat by its id (globalThis.__agentHubPanel), not "the active tab after opening it": the open reveals the
// tab only after the command resolves, so the active tab was still another chat. Same lookup as createPanel.
const PANELS = 'sessionPanels=new Map;';
const PANELS_DONE = 'globalThis.__agentHubPanel=';
const PANELS_PATCHED = `sessionPanels=(${PANELS_DONE}(s)=>this.sessionPanels.get(this.resolveTeleportedCopy(s)),new Map);`;

// The panel reports the chat it shows on every change; the hub follows the panel (Session history switches chats in place).
// The hook keeps its own panel -> chat map: the extension deletes its entry on a farewell report, and the hub still needs the chat left.
// A panel key can be "remote:<id>" (a cloud chat); the hub only takes UUIDs, so those reports are skipped and the map keeps the last UUID.
const PANEL_SESSION = /this\.panelLastReportedSession\.set\((\w+),(\w+)\);/g;
const PANEL_SESSION_DONE = 'globalThis.__agentHubPanelSession?.(';
const panelSessionHook = (panel, sid) =>
  `{let __ahM=globalThis.__agentHubPanelLast??=new WeakMap,__ahL=__ahM.get(${panel});if(__ahL!==${sid}&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(${sid})){__ahM.set(${panel},${sid});try{${PANEL_SESSION_DONE}${sid},__ahL,__ahL!==void 0&&this.panelComms.get(${panel})?.hasChannelOnSession(__ahL)===!0)}catch(x){console.error("Agent Hub: panel report failed",x)}}}`;

// End one chat in a panel without closing the panel (the hub's Close on a chat the panel left): the panel's comms close the chat's
// channels and tell the page. Refuses the chat the panel shows now. __agentHubHeldElsewhere is true when the extension refused to switch
// back to a chat and opened a "held elsewhere" panel: the panel registered for the id holds no channel on it while another panel does.
const END_CHAT = 'panelComms=new Map;';
const END_CHAT_DONE = 'globalThis.__agentHubEndChat=';
const END_CHAT_PATCHED = `panelComms=(${END_CHAT_DONE}async(s)=>{for(let[p,c]of this.panelComms){if(!c.hasChannelOnSession(s))continue;if(this.sessionPanels.get(s)===p||this.panelLastReportedSession.get(p)===s)return"current";for(let[h,x]of[...c.channels,...c.pendingChannels])if(x.sessionId===s)await c.closeChannel(h,!0);return c.hasChannelOnSession(s)?"current":"ended"}return"none"},globalThis.__agentHubHeldElsewhere=(s)=>{let p=this.sessionPanels.get(s);return p!==void 0&&this.panelComms.get(p)?.hasChannelOnSession(s)!==!0&&[...this.panelComms.values()].some((c)=>c.hasChannelOnSession(s))},globalThis.__agentHubCopy=(s)=>this.resolveTeleportedCopy(s),new Map);`;

// "Open in editor" with a chat id (the chat's "open in editor" button, a chat held in another panel) goes to the hub, which opens the
// chat itself; the no-id branch (a new chat) just answers (OPEN_NEW). The id is the teleported copy's, as the hub knows it.
const OPEN_CHAT = /(\w+)\.request\.type==="open_in_editor"\)\{/g;
const OPEN_CHAT_DONE = 'globalThis.__agentHubOpenChat?.(';
// The no-id branch ran the extension's sessions view command inside the hub's window: it answers and does nothing, as the stub did.
const OPEN_NEW = /(\w+\.request\.type==="open_in_editor"&&\w+\.request\.sessionId===void 0&&!\w+\.request\.newSessionGroupId\))return await \w+\("claude-vscode\.sessionsView\.newSession"\),/g;
const OPEN_NEW_DONE = /\.request\.type==="open_in_editor"&&\w+\.request\.sessionId===void 0&&!\w+\.request\.newSessionGroupId\)return\{type:"open_in_editor_response"\};/g;

// The folder dialogs would open a window or folder the hub does not manage: they answer "nothing opened" at once.
const FOLDER_DIALOGS = [
  ['open_folder', 'case"open_folder":return{type:"open_folder_response",opened:await this.openFolderPicker(e.request.reopenWith)};', 'case"open_folder":return{type:"open_folder_response",opened:!1};'],
  ['open_folder_in_new_window', 'case"open_folder_in_new_window":return await this.openFolderInNewWindow(e.request.folderPath),{type:"open_folder_in_new_window_response"};', 'case"open_folder_in_new_window":return{type:"open_folder_in_new_window_response"};'],
];

// Not a patch, a check: the helper's Close Open Files keeps a pending permission diff by these schemes (closing it rejects the edit).
const DIFF_SCHEMES = ['"_claude_vscode_fs_right"', '"_claude_fs_right"'];

/** Files whose content is hashed into the vendor stamp: a change here re-runs the build (the build glue is in vendorLib.mjs, BUILD_FILES). */
export const PATCH_FILES = [fileURLToPath(import.meta.url)];

/** Chat UI buttons that open a chat from inside the editor; hidden by CSS. */
export const CHAT_SELECTORS = ['button[aria-label="New session"]'];

/** Buttons the hub leaves visible and relies on (Session history lists chats and the hub follows the panel switch); the build fails when one is gone. */
export const REQUIRED_SELECTORS = ['button[aria-label="Session history"]'];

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
  // The hook runs once; an empty or blank answer counts as no folder, so tl()'s home-folder fallback is never reached.
  const replacement = `${m[1]}=(x=>x?.[0]?x:[process.env.AGENT_HUB_NO_FOLDER||(()=>{throw new Error("MindStack Agent Hub: no folder for this chat")})()])(${FOLDER_DONE}${sid}))`;
  return src.slice(0, start + m.index) + replacement + src.slice(start + m.index + m[0].length);
}

function patchOpenFile(src) {
  if (src.includes(OPEN_FILE_DONE) && src.includes(OPEN_FILE_SID)) return src;
  const calls = [...src.matchAll(OPEN_FILE_CALL)];
  const defs = [...src.matchAll(OPEN_FILE_DEF)];
  if (calls.length !== 1 || defs.length !== 1) return null;
  const [, raw, loc, opts] = defs[0]; // openFile(path, location, options); path is never reassigned, so it stays the link as sent
  const start = defs[0].index + defs[0][0].length;
  const body = src.slice(start, start + OPEN_FILE_WINDOW);
  const file = OPEN_FILE_PATH.exec(body)?.[1];
  const editor = OPEN_FILE_EDITOR.exec(body);
  if (!file || !editor) return null;
  const at = start + editor.index;
  const out = src.slice(0, at) + `if(${opts}?.agentHub){${OPEN_FILE_DONE}${file},${loc}?.startLine,this.cwd,${raw},${OPEN_FILE_SID});return}` + src.slice(at);
  const [call, s, r, given] = calls[0];
  return out.replace(call, () => `else this.openFile(${s},${r},{${given},agentHub:!0});return{type:"open_file_response"}`);
}

function patchPanelSession(src) {
  if (src.includes(PANEL_SESSION_DONE)) return src;
  const found = [...src.matchAll(PANEL_SESSION)];
  if (found.length !== 1) return null;
  const [m, panel, sid] = found[0];
  const at = found[0].index + m.length;
  return src.slice(0, at) + panelSessionHook(panel, sid) + src.slice(at);
}

function patchOpenChat(src) {
  let out = src;
  const noId = [...out.matchAll(OPEN_NEW)];
  if (noId.length === 1) out = out.replace(OPEN_NEW, (_, head) => `${head}return`);
  else if ([...out.matchAll(OPEN_NEW_DONE)].length !== 1) return null;
  if (out.includes(OPEN_CHAT_DONE)) return out;
  const found = [...out.matchAll(OPEN_CHAT)];
  if (found.length !== 1) return null;
  const [m, r] = found[0];
  const at = found[0].index + m.length;
  const id = `${r}.request.sessionId`;
  return out.slice(0, at) + `if(${id}!==void 0)try{${OPEN_CHAT_DONE}globalThis.__agentHubCopy?.(${id})??${id})}catch(x){console.error(x)}return{type:"open_in_editor_response"};` + out.slice(at);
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
  const openFile = patchOpenFile(out);
  if (openFile === null) missing.push('open-file');
  else out = openFile;
  const programmatic = [...out.matchAll(PROGRAMMATIC)].length;
  if (programmatic === 1) out = out.replace(PROGRAMMATIC, () => PROGRAMMATIC_DONE);
  else if (programmatic > 0 || count(out, PROGRAMMATIC_DONE) < 2) missing.push('programmatic-sessions'); // already patched: the base-class getter plus ours
  if (count(out, 'resolveTeleportedCopy(e){') !== 1) missing.push('session-panel');
  else if (count(out, PANELS) === 1) out = out.replace(PANELS, () => PANELS_PATCHED);
  else if (count(out, PANELS_PATCHED) !== 1) missing.push('session-panel');
  if (!DIFF_SCHEMES.every((s) => out.includes(s))) missing.push('diff-scheme');
  const panelSession = patchPanelSession(out);
  if (panelSession === null) missing.push('panel-session');
  else out = panelSession;
  if (count(out, END_CHAT) === 1) out = out.replace(END_CHAT, () => END_CHAT_PATCHED);
  else if (count(out, END_CHAT_PATCHED) !== 1) missing.push('end-chat');
  const openChat = patchOpenChat(out);
  if (openChat === null) missing.push('open-chat');
  else out = openChat;
  for (const [name, from, to] of FOLDER_DIALOGS) {
    if (count(out, from) === 1) out = out.replace(from, () => to);
    else if (count(out, to) !== 1) missing.push(`folder-dialog:${name}`);
  }
  return missing.length ? { ok: false, missing } : { ok: true, out };
}

// The message-actions popup and the slash menu have no stable selector (no aria-label, text only), so the
// elements are dropped from webview/index.js. Each anchor is an exact label string and must match once.
const POPUP_BUTTON = (label) => String.raw`(\w+)\("button",\{className:(\w+)\.popupOption,onClick:\w+,children:\1\("span",\{className:\2\.optionText,children:"${label}"\}\)\}\)`;
const SLASH_ACTION = (head, group) => new RegExp(String.raw`,\w+\.commandRegistry\.registerAction\(\{${head}\},"${group}",\(\)=>\{[^}]*\}\)`, 'g');
const WEBVIEW_DROPS = [
  ['fork', new RegExp(`${POPUP_BUTTON('Fork session from here')},`, 'g')], // first array element: becomes null
  ['fork+rewind', new RegExp(`,${POPUP_BUTTON('Fork session and rewind code')}`, 'g')], // last element of the rewind fragment
  ['slash-new-session', SLASH_ACTION(String.raw`id:"new-conversation",label:"New session",description:"[^"]*",filterOnly:!0`, 'Context')],
  // /resume reopens the Session history list that the (visible) button opens
  ['slash-resume', SLASH_ACTION(String.raw`id:"resume-conversation",label:"Resume session",description:"[^"]*",filterOnly:!0`, 'Context')],
  // starts a new Claude in a terminal that has no folder (home folder in a folderless window)
  ['slash-terminal', SLASH_ACTION(String.raw`id:\w+,label:"Open Claude in Terminal",description:"[^"]*",trailingComponent:\w+\(\w+,\{size:24\}\)`, 'Customize')],
  // "Open worktree" asks for a new editor window, which the hub blocks; Open in VS Code already opens the chat's worktree (D34).
  ['worktree-banner', /(\w+)\.activeSession\.value\?\.worktree\.value&&!\1\.activeSession\.value\.worktree\.value\.isRemoved&&\1\.activeSession\.value\.worktree\.value\.path!==\w+\.defaultCwd\.value&&(?=\w+\("div",\{className:\w+\.worktreeBanner,)/g],
];
const WEBVIEW_REPLACEMENT = { fork: 'null,', 'worktree-banner': '!1&&' }; // every other anchor is dropped

// A panel that switches from chat A to chat B (Session history) leaves A's process running. This effect ends every chat
// the panel left once it is idle, through the webview's own endIdleProcess (it re-checks idleness and an empty prompt box).
// The host may still see a chat busy, so it retries (5 times, 3 s apart); `ahEnding` keeps one attempt per chat, and a
// chat that became active again is never ended.
const END_LEFT_ANCHOR = 'let s;Ve(()=>{let h=this.activeSession.value,g=s;';
export const END_LEFT_INS = 'Ve(()=>{let h=this.activeSession.value;for(let k of this.sessions.value)if(k!==h&&k.claudeChannelIdSignal.value!==void 0&&!k.holdsWorkInProcess())un(()=>{if(k.ahEnding)return;k.ahEnding=!0;let t=0,go=()=>k.endIdleProcess(()=>k!==this.activeSession.peek()).catch((x)=>console.error("Agent Hub: could not end a left session:",x)).then(()=>{if(++t<5&&k.claudeChannelIdSignal.peek()!==void 0&&k!==this.activeSession.peek()&&!k.holdsWorkInProcess())setTimeout(go,3000);else k.ahEnding=!1});go()})});';

/** @param {string} src @returns {{ ok: true, out: string } | { ok: false, missing: string[] }} */
export function patchWebviewJs(src) {
  const missing = [];
  let out = src;
  for (const [name, re] of WEBVIEW_DROPS) {
    if ([...out.matchAll(re)].length === 1) out = out.replace(re, () => WEBVIEW_REPLACEMENT[name] ?? '');
    else missing.push(name);
  }
  if (count(out, END_LEFT_ANCHOR) === 1) out = out.replace(END_LEFT_ANCHOR, () => END_LEFT_INS + END_LEFT_ANCHOR);
  else if (!out.includes(END_LEFT_INS)) missing.push('end-left-chat');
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

const KEYBINDINGS_REMOVED = ['editor.open', 'newConversation', 'reopenClosedSession', 'focus', 'insertAtMention'];
/** Short names of the extension commands hidden from the palette; the full id is `claude-vscode.<name>`. */
export const HIDDEN_COMMANDS = ['editor.open', 'editor.openLast', 'primaryEditor.open', 'window.open', 'sidebar.open', 'terminal.open', 'newConversation', 'reopenClosedSession', 'sessionsView.newSession', 'insertAtMention', 'openWalkthrough'];
const EDITOR_TITLE_REMOVED = ['editor.openLast', 'terminal.open']; // the toolbar buttons that open Claude in a new editor tab
// Views that show or open a chat: the Sessions list, and the sidebar chat (built from the workspace folders, so it bypasses the folder hook).
const REMOVED_VIEWS = ['claudeVSCodeSessionsList', 'claudeVSCodeSidebar', 'claudeVSCodeSidebarSecondary'];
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
  // VS Code adds a "Focus on ... View" command for every contributed view, and the views' own buttons open chats.
  for (const view of REMOVED_VIEWS) {
    const container = Object.entries(c.views).find(([, views]) => views.some((v) => v.id === view))?.[0];
    if (!container) throw new Error(`package.json: no view ${view}`);
    c.views[container] = c.views[container].filter((v) => v.id !== view);
    if (!c.views[container].length) {
      delete c.views[container];
      for (const [place, list] of Object.entries(c.viewsContainers)) c.viewsContainers[place] = list.filter((x) => x.id !== container);
    }
  }
  const viewRef = (when) => REMOVED_VIEWS.some((v) => when?.includes(v));
  for (const [menu, list] of Object.entries(c.menus)) c.menus[menu] = list.filter((e) => !viewRef(e.when));
  if (c.viewsWelcome) c.viewsWelcome = c.viewsWelcome.filter((w) => !REMOVED_VIEWS.includes(w.view));
  // The walkthrough's buttons reach claude-vscode.editor.open.
  if (!c.walkthroughs) throw new Error('package.json: no walkthroughs');
  delete c.walkthroughs;
  return out;
}

const CHAT_CSS_FILES = ['index.css', 'newLook.css']; // newLook.css replaces index.css when the "new look" is on

/**
 * Patches the unpacked extension folder (the VSIX's `extension/`) in place; throws when a patch does not fit.
 * `checkScript` throws on JavaScript that does not parse (tests pass a no-op for their snippet fixture).
 */
export async function patchClaudeExtension(dir, { checkScript = (js) => new vm.Script(js, { filename: 'extension.js' }) } = {}) {
  const extJs = path.join(dir, 'extension.js');
  const src = await fs.readFile(extJs, 'utf8');
  const patched = patchExtensionJs(src);
  if (!patched.ok) throw new Error(`Patch did not fit: ${patched.missing.join(', ')}`);
  checkScript(patched.out); // a bad splice would only show as an extension that fails to activate
  await fs.writeFile(`${extJs}.orig`, src);
  await fs.writeFile(extJs, patched.out);

  // Chat UI: drop the fork / slash-menu entries, hide the new-session button, and fail on any miss (also a missing Session history button).
  const webDir = path.join(dir, 'webview');
  const webJs = await fs.readFile(path.join(webDir, 'index.js'), 'utf8');
  const webPatched = patchWebviewJs(webJs);
  if (!webPatched.ok) throw new Error(`Chat UI patch did not fit: ${webPatched.missing.join(', ')}`);
  const missingSelectors = checkSelectors(webJs, CHAT_SELECTORS);
  if (missingSelectors.length) throw new Error(`Chat selectors not found in webview/index.js: ${missingSelectors.join(', ')}`);
  const missingRequired = checkSelectors(webJs, REQUIRED_SELECTORS);
  if (missingRequired.length) throw new Error(`Required chat buttons not found in webview/index.js: ${missingRequired.join(', ')}`);
  await fs.writeFile(path.join(webDir, 'index.js'), webPatched.out);
  for (const css of CHAT_CSS_FILES) await fs.appendFile(path.join(webDir, css), chatCss(CHAT_SELECTORS));

  const pkgFile = path.join(dir, 'package.json');
  await fs.writeFile(pkgFile, JSON.stringify(patchPackageJson(JSON.parse(await fs.readFile(pkgFile, 'utf8'))), null, 2));
}

/** The vendor build's view of this patcher (scripts/vendorLib.mjs, PATCHERS). */
export const patcher = {
  /** Patch code hashed into the stamp. */
  code: PATCH_FILES,
  /** Files the patches write, relative to the extension folder; their result is hashed into the stamp. */
  patched: ['extension.js', 'webview/index.js', ...CHAT_CSS_FILES.map((f) => `webview/${f}`), 'package.json'],
  /** Other files the package must hold. */
  required: [],
  patch: patchClaudeExtension,
};
