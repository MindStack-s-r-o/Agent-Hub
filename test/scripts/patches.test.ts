import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CHAT_SELECTORS, chatCss, checkSelectors, PATCH_FILES, patchClaudeExtension, patcher, patchExtensionJs, patchPackageJson, patchWebviewJs, REQUIRED_LABELS } from '../../scripts/patches.mjs';
import { readPins } from '../../scripts/vendorLib.mjs';

const FIXTURE = readFileSync('test/fixtures/claude-min-snippet.js', 'utf8');
const ALL_MISSING = ['dictation', 'streaming', 'folder', 'handler:new_conversation_tab', 'handler:open_in_editor', 'open-file', 'programmatic-sessions', 'session-panel', 'diff-scheme', 'panel-session'];
const patched = (src: string) => {
  const r = patchExtensionJs(src);
  if (!r.ok) throw new Error(`missing ${r.missing.join()}`);
  return r.out;
};

describe('patchExtensionJs', () => {
  it('applies every replacement, is idempotent, and names what is missing', () => {
    const out = patched(FIXTURE);
    expect(patchExtensionJs(out)).toEqual({ ok: true, out });
    expect(patchExtensionJs('nothing here')).toEqual({ ok: false, missing: ALL_MISSING });
    expect(patchExtensionJs(FIXTURE.replace('includePartialMessages:!X.env.remoteName', 'other'))).toEqual({ ok: false, missing: ['streaming'] });
    for (const scheme of ['"_claude_vscode_fs_right"', '"_claude_fs_right"']) {
      expect(patchExtensionJs(FIXTURE.replace(scheme, '"other"'))).toEqual({ ok: false, missing: ['diff-scheme'] });
    }
  });

  it("folder patch passes the definition's session parameter, not the call site's", () => {
    const out = patched(FIXTURE);
    expect(out).toContain('globalThis.__agentHubCwd?.(t))');
    expect(out).not.toContain('__agentHubCwd?.(e)');
    expect(out.match(/__agentHubCwd/g)).toHaveLength(1); // the hook is evaluated once
    expect(out).toContain('let q=sn().map((t)=>t.uri.fsPath);'); // other workspace-folder reads stay
  });

  it('folder patch uses the hook answer only when it names a folder', () => {
    const expr = /,d=(.*),c=tl\(d\)/.exec(patched(FIXTURE))![1];
    const NO_FOLDER = 'C:\\hub\\no-folder';
    const run = (hook: unknown, env: Record<string, string> = { AGENT_HUB_NO_FOLDER: NO_FOLDER }) =>
      vm.runInNewContext(expr, { t: 'sid', globalThis: { __agentHubCwd: hook }, process: { env } });
    expect(run(() => ['C:\\x'])).toEqual(['C:\\x']);
    for (const empty of [() => undefined, () => [], () => [''], undefined]) expect(run(empty)).toEqual([NO_FOLDER]);
    expect(() => run(() => [], {})).toThrow('no folder for this chat');
    expect(run((sid: string) => [sid])).toEqual(['sid']); // gets the definition's session parameter
  });

  it('folder patch fails when the anchor is missing or appears twice', () => {
    const def = FIXTURE.split('\n').find((l) => l.startsWith('setupPanel('))!;
    expect(patchExtensionJs(FIXTURE.replace(def, 'noSetup(){}'))).toEqual({ ok: false, missing: ['folder'] });
    expect(patchExtensionJs(`${FIXTURE}\n${def}`)).toEqual({ ok: false, missing: ['folder'] });
    expect(patchExtensionJs(FIXTURE.replace('sn().map((y)=>y.uri.fsPath)', 'sn()'))).toEqual({ ok: false, missing: ['folder'] });
  });

  it('programmatic-sessions patch lists transcripts of every entrypoint, and only the claudeProcessWrapper getter changes', () => {
    const out = patched(FIXTURE);
    expect(out.split('get includeProgrammaticSessions(){return!0}').length - 1).toBe(2); // the base-class getter stays
    expect(out).not.toContain('claudeProcessWrapper');
    const gone = FIXTURE.replace('Boolean(at("claudeProcessWrapper"))', '!1');
    expect(patchExtensionJs(gone)).toEqual({ ok: false, missing: ['programmatic-sessions'] });
    expect(patchExtensionJs(out)).toEqual({ ok: true, out });
    const twice = FIXTURE + 'get includeProgrammaticSessions(){return Boolean(at("claudeProcessWrapper"))}';
    expect(patchExtensionJs(twice)).toEqual({ ok: false, missing: ['programmatic-sessions'] });
  });

  it('session-panel patch exposes the panel of a chat id, through its teleported copy', () => {
    const cls = patched(FIXTURE).split('\n').find((l) => l.startsWith('class P{'))!;
    const g: { __agentHubPanel?: (s: string) => unknown } = {};
    vm.runInNewContext(`${cls};const p=new P();p.teleports=new Map([['old','new']]);p.sessionPanels.set('new','panel')`, g);
    expect(g.__agentHubPanel?.('old')).toBe('panel');
    expect(g.__agentHubPanel?.('other')).toBeUndefined();
    expect(patchExtensionJs(FIXTURE.replace('sessionPanels=new Map;', 'sessions=new Map;'))).toEqual({ ok: false, missing: ['session-panel'] });
    expect(patchExtensionJs(FIXTURE.replace('resolveTeleportedCopy(e){', 'resolve(e){'))).toEqual({ ok: false, missing: ['session-panel'] });
  });

  it('handler patch makes both requests return at once', () => {
    const out = patched(FIXTURE);
    expect(out).toContain('type==="new_conversation_tab"){return{type:"new_conversation_tab_response"};if(');
    expect(out).toContain('type==="open_in_editor"){return{type:"open_in_editor_response"};if(');
    const twice = `${FIXTURE}\nelse if(e.request.type==="open_in_editor"){x}`;
    expect(patchExtensionJs(twice)).toEqual({ ok: false, missing: ['handler:open_in_editor'] });
  });

  it('open-file patch hands only the open_file request to the hub', () => {
    const out = patched(FIXTURE);
    expect(out).toContain('else this.openFile(s,r,{cwd:c,workedOn:i,agentHub:!0});return{type:"open_file_response"}');
    expect(out).toContain('if(n?.agentHub){globalThis.__agentHubOpenFile?.(o,t?.startLine,this.cwd,e,globalThis.__agentHubPanelLast?.get(this.panelTab));return}let l;try{l=this.panelTab');
    expect(out.match(/__agentHubOpenFile/g)).toHaveLength(1);
    const call = 'else this.openFile(s,r,{cwd:c,workedOn:i});return{type:"open_file_response"}';
    expect(patchExtensionJs(`${FIXTURE}\n${call}`)).toEqual({ ok: false, missing: ['open-file'] });
    expect(patchExtensionJs(FIXTURE.replace('let l;try{l=this.panelTab?.viewColumn}catch{}', ''))).toEqual({ ok: false, missing: ['open-file'] });
    expect(patchExtensionJs(FIXTURE.replace('o=un.resolve(o),', ''))).toEqual({ ok: false, missing: ['open-file'] });
  });

  it('patched openFile calls the hub only when the open_file marker is passed', async () => {
    const def = patched(FIXTURE).split('\n').find((l) => l.startsWith('async openFile('))!;
    const panelTab = {};
    const run = async (opts: unknown, last: unknown = new WeakMap([[panelTab, 'S2']])) => {
      const handed: unknown[][] = [], shown: unknown[] = [];
      const ctx = {
        globalThis: { __agentHubOpenFile: (...a: unknown[]) => handed.push(a), __agentHubPanelLast: last },
        un: { resolve: (p: string) => `C:\\r\\${p}` }, Ps: { statSync: () => ({ isDirectory: () => false }) },
        J: { Uri: { file: (p: string) => p }, window: { showTextDocument: (s: unknown) => shown.push(s) } },
      };
      const self = vm.runInNewContext(`({cwd:'C:\\\\r',${def}})`, ctx);
      self.panelTab = panelTab;
      await self.openFile('a.ts', { startLine: 5 }, opts);
      return { handed, shown };
    };
    // The resolved path, the line, the chat's folder, the link as sent, and the chat the panel last reported.
    expect(await run({ agentHub: true })).toEqual({ handed: [['C:\\r\\a.ts', 5, 'C:\\r', 'a.ts', 'S2']], shown: [] });
    expect(await run({ pinned: true })).toEqual({ handed: [], shown: ['C:\\r\\a.ts'] });
    // No map yet, or only another panel reported: no session, the click still opens.
    for (const last of [null, new WeakMap([[{}, 'S3']])])
      expect((await run({ agentHub: true }, last)).handed).toEqual([['C:\\r\\a.ts', 5, 'C:\\r', 'a.ts', undefined]]);
  });

  it('panel-session patch fails when its anchor is missing or appears twice', () => {
    expect(patched(FIXTURE).match(/__agentHubPanelSession\?\./g)).toHaveLength(1);
    expect(patchExtensionJs(FIXTURE.replace('panelLastReportedSession.set(e,y);', 'other.set(e,y);'))).toEqual({ ok: false, missing: ['panel-session'] });
    const report = 'this.panelLastReportedSession.set(e,y);';
    expect(patchExtensionJs(FIXTURE.replace(report, report + report))).toEqual({ ok: false, missing: ['panel-session'] });
  });

  const uuid = (c: string) => [8, 4, 4, 4, 12].map((n) => c.repeat(n)).join('-');
  const [A, B, C] = [uuid('a'), uuid('b'), uuid('c')];

  it('panel-session hook fires once per change and keeps the left chat across a farewell', () => {
    const cls = patched(FIXTURE).split('\n').find((l) => l.startsWith('class Q{'))!;
    const calls: unknown[][] = [], errors: unknown[][] = [];
    const alive = new Set<string>();
    const g: Record<string, unknown> = { __agentHubPanelSession: (...a: unknown[]) => calls.push(a), console: { error: (...a: unknown[]) => errors.push(a) } };
    const q = vm.runInNewContext(`${cls};new Q()`, g);
    const p = {};
    q.panelComms.set(p, { hasChannelOnSession: (id: string) => alive.has(id) });
    q.report(p, A);
    q.report(p, A);
    q.farewell(p); // the extension forgets the panel's chat; the hook's own map must not
    alive.add(A);
    q.report(p, B);
    q.report(p, B);
    q.report(p, C);
    expect(calls).toEqual([[A, undefined, false], [B, A, true], [C, B, false]]);
    g.__agentHubPanelSession = () => { throw new Error('hook'); };
    expect(() => q.report(p, uuid('d'))).not.toThrow(); // a failing hook never reaches the extension
    expect(errors).toHaveLength(1);
  });

  it('skips a non-UUID panel key and reports the switch from the last chat', () => {
    const cls = patched(FIXTURE).split('\n').find((l) => l.startsWith('class Q{'))!;
    const calls: unknown[][] = [];
    const g = { __agentHubPanelSession: (...a: unknown[]) => calls.push(a) };
    const q = vm.runInNewContext(`${cls};new Q()`, g);
    const p = {};
    q.panelComms.set(p, { hasChannelOnSession: (id: string) => id === A });
    q.report(p, A);
    q.report(p, `remote:${uuid('e')}`); // a cloud chat is keyed by a remote: id; the hub cannot take it
    q.report(p, B);
    expect(calls).toEqual([[A, undefined, false], [B, A, true]]);
  });
});

const IDS = ['editor.open', 'editor.openLast', 'primaryEditor.open', 'window.open', 'sidebar.open', 'terminal.open', 'newConversation', 'reopenClosedSession', 'sessionsView.newSession'].map((c) => `claude-vscode.${c}`);
const miniPkg = () => ({
  contributes: {
    commands: [...IDS, 'claude-vscode.focus', 'claude-vscode.insertAtMention', 'claude-vscode.openWalkthrough'].map((command) => ({ command })),
    walkthroughs: [{ id: 'w' }],
    keybindings: [
      { command: 'claude-vscode.insertAtMention', key: 'alt+k' },
      { command: 'claude-code.insertAtMentioned', key: 'ctrl+alt+k' },
      ...['editor.open', 'newConversation', 'reopenClosedSession', 'focus', 'focus'].map((c) => ({ command: `claude-vscode.${c}`, key: 'x' })),
    ],
    viewsContainers: { activitybar: [{ id: 'claude-sidebar' }, { id: 'claude-sessions-sidebar' }, { id: 'other' }], secondarySidebar: [{ id: 'claude-sidebar-secondary' }] },
    views: {
      other: [{ id: 'keep' }],
      'claude-sidebar': [{ id: 'claudeVSCodeSidebar' }],
      'claude-sidebar-secondary': [{ id: 'claudeVSCodeSidebarSecondary' }],
      'claude-sessions-sidebar': [{ id: 'claudeVSCodeSessionsList' }],
    },
    menus: {
      commandPalette: [{ command: 'claude-vscode.editor.openLast', when: 'true' }, { command: 'claude-vscode.update', when: 'u' }, { command: 'claude-vscode.insertAtMention', when: 'm' }],
      'view/title': [{ command: 'claude-vscode.sessionsView.newSession', when: 'view == claudeVSCodeSessionsList' }, { command: 'k', when: 'view == other' }, { command: 'j', when: 'view == claudeVSCodeSidebarSecondary' }],
      'editor/title': [{ command: 'claude-vscode.editor.openLast' }, { command: 'claude-vscode.terminal.open' }, { command: 'claude-vscode.resolveMergeConflicts' }],
    },
  },
});

describe('patchPackageJson', () => {
  it('removes the keybindings and hides the commands', () => {
    const input = miniPkg();
    const before = JSON.stringify(input);
    const c = patchPackageJson(input).contributes;
    expect(JSON.stringify(input)).toBe(before); // input untouched
    expect(c.keybindings).toEqual([{ command: 'claude-code.insertAtMentioned', key: 'ctrl+alt+k' }]);
    const palette = c.menus.commandPalette as { command: string; when: string }[];
    for (const id of [...IDS, 'claude-vscode.insertAtMention', 'claude-vscode.openWalkthrough']) expect(palette.filter((e) => e.command === id)).toEqual([{ command: id, when: 'false' }]);
    expect(palette).toContainEqual({ command: 'claude-vscode.update', when: 'u' });
    expect(c.walkthroughs).toBeUndefined();
  });

  it('removes the chat views with everything that refers to them, and the editor title buttons', () => {
    const c = patchPackageJson(miniPkg()).contributes;
    expect(c.views).toEqual({ other: [{ id: 'keep' }] });
    expect(c.viewsContainers).toEqual({ activitybar: [{ id: 'other' }], secondarySidebar: [] });
    expect(c.menus['view/title']).toEqual([{ command: 'k', when: 'view == other' }]);
    expect(c.menus['editor/title']).toEqual([{ command: 'claude-vscode.resolveMergeConflicts' }]);
  });

  it('throws when a listed command, keybinding or the view is missing', () => {
    const noCmd = miniPkg();
    noCmd.contributes.commands = noCmd.contributes.commands.filter((c) => c.command !== 'claude-vscode.window.open');
    expect(() => patchPackageJson(noCmd)).toThrow(/claude-vscode\.window\.open/);
    const noKey = miniPkg();
    noKey.contributes.keybindings = noKey.contributes.keybindings.filter((k) => k.command !== 'claude-vscode.focus');
    expect(() => patchPackageJson(noKey)).toThrow(/claude-vscode\.focus/);
    const noView = miniPkg();
    noView.contributes.views['claude-sessions-sidebar'] = [];
    expect(() => patchPackageJson(noView)).toThrow(/claudeVSCodeSessionsList/);
    const noSidebar = miniPkg();
    noSidebar.contributes.views['claude-sidebar-secondary'] = [];
    expect(() => patchPackageJson(noSidebar)).toThrow(/claudeVSCodeSidebarSecondary/);
    const noWalk = miniPkg() as { contributes: { walkthroughs?: unknown } };
    delete noWalk.contributes.walkthroughs;
    expect(() => patchPackageJson(noWalk as never)).toThrow(/walkthroughs/);
    const noMention = miniPkg();
    noMention.contributes.keybindings = noMention.contributes.keybindings.filter((k) => k.command !== 'claude-vscode.insertAtMention');
    expect(() => patchPackageJson(noMention)).toThrow(/insertAtMention/);
  });
});

// Real strings from webview/index.js of Claude 2.1.337.
const WEB =
  'a.registerAction({id:"clear-conversation",label:"Clear session"},"Context",()=>{e.createSession()}),t.commandRegistry.registerAction({id:"new-conversation",label:"New session",description:"Open a new session in a new tab or the sidebar",filterOnly:!0},"Context",()=>{if(!t.startNewConversationTab())e.createSession()}),t.commandRegistry.registerAction({id:"resume-conversation",label:"Resume session",description:"Continue a previous session",filterOnly:!0},"Context",()=>{s(!0)})},[e,t]);' +
  'x.registerAction({id:"export"},"Context",()=>{jt(!0)}),t.commandRegistry.registerAction({id:h6,label:"Open Claude in Terminal",description:"Open a new Claude instance in the Terminal",trailingComponent:d(xB,{size:24})},"Customize",()=>{t.openClaudeInTerminal(void 0,void 0,"bottom")}),t.commandRegistry.registerAction({id:Gs.btw,label:"/btw"},"Slash Commands",()=>{rv(e)})' +
  ';children:[d("button",{className:Is.popupOption,onClick:K,children:d("span",{className:Is.optionText,children:"Fork session from here"})}),F&&g(D,{children:[d("button",{className:Is.popupOption,onClick:U,children:d("span",{className:Is.optionText,children:"Rewind code to here"})}),d("button",{className:Is.popupOption,onClick:V,children:d("span",{className:Is.optionText,children:"Fork session and rewind code"})})]}),iW&&w()?d(iW.MenuKeys,{arrows:!0}):null]}' +
  ';d(oot,{ariaLabel:"Session history",iconSize:20}),d(Tr,{ariaLabel:"New session",iconSize:20})' +
  ';[t.host!=="jetbrains"&&e.activeSession.value?.worktree.value&&e.activeSession.value.worktree.value.path!==t.defaultCwd.value&&g("div",{className:hr.worktreeBanner,children:[]}),d(X,{})]';

describe('patchWebviewJs', () => {
  it('drops the two fork buttons and the slash-menu new-chat entries, and keeps "Rewind code to here"', () => {
    const r = patchWebviewJs(WEB);
    if (!r.ok) throw new Error(r.missing.join());
    expect(r.out).not.toContain('Fork session from here');
    expect(r.out).not.toContain('Fork session and rewind code');
    for (const gone of ['id:"new-conversation"', 'id:"resume-conversation"', 'Open Claude in Terminal', 'openClaudeInTerminal']) expect(r.out).not.toContain(gone);
    expect(r.out).toContain('Rewind code to here');
    expect(r.out).toContain('id:"clear-conversation"');
    expect(r.out).toContain('children:[null,F&&g(D,{children:[d("button",{className:Is.popupOption,onClick:U');
    expect(r.out).toContain('"Context",()=>{e.createSession()})},[e,t]);'); // chain still closes
    expect(r.out).toContain('()=>{jt(!0)}),t.commandRegistry.registerAction({id:Gs.btw');
  });

  it('never shows the worktree banner, whose "Open worktree" opens a window the hub blocks', () => {
    const r = patchWebviewJs(WEB);
    if (!r.ok) throw new Error(r.missing.join());
    expect(r.out).toContain(';[!1&&g("div",{className:hr.worktreeBanner,children:[]}),d(X,{})]');
  });

  it('names every anchor that is missing or appears twice', () => {
    expect(patchWebviewJs('nothing')).toEqual({ ok: false, missing: ['fork', 'fork+rewind', 'slash-new-session', 'slash-resume', 'slash-terminal', 'worktree-banner'] });
    expect(patchWebviewJs(`${WEB};${WEB}`)).toEqual({ ok: false, missing: ['fork', 'fork+rewind', 'slash-new-session', 'slash-resume', 'slash-terminal', 'worktree-banner'] });
    expect(patchWebviewJs(WEB.replace('Fork session and rewind code', 'Other'))).toEqual({ ok: false, missing: ['fork+rewind'] });
  });
});

describe('chat selectors', () => {
  it('builds hiding CSS for every selector', () => {
    const css = chatCss(CHAT_SELECTORS);
    for (const s of CHAT_SELECTORS) expect(css).toContain(s);
    expect(css).toContain('display:none!important');
  });

  it('hides only the New session button; the history button stays', () => {
    expect(CHAT_SELECTORS).toEqual(['button[aria-label="New session"]']);
    expect(chatCss(CHAT_SELECTORS)).not.toContain('Session history');
    expect(REQUIRED_LABELS).toEqual(['Session history']);
  });

  it('reports selectors that no longer occur in the chat UI script', () => {
    expect(checkSelectors(WEB, CHAT_SELECTORS)).toEqual([]);
    expect(checkSelectors(WEB.replace('ariaLabel:"New session"', 'ariaLabel:"New"'), CHAT_SELECTORS)).toEqual(['button[aria-label="New session"]']);
    expect(checkSelectors('', CHAT_SELECTORS)).toEqual(CHAT_SELECTORS);
  });
});

it('PATCH_FILES is the patch code, and the file exists (the build glue is in vendorLib BUILD_FILES)', () => {
  expect(PATCH_FILES).toHaveLength(1);
  expect(PATCH_FILES[0].replaceAll('\\', '/').endsWith('scripts/patches.mjs')).toBe(true);
  for (const f of PATCH_FILES) expect(existsSync(f)).toBe(true);
  expect(patcher.code).toBe(PATCH_FILES);
});

describe('patchClaudeExtension', () => {
  const unpacked = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ah-claude-'));
    mkdirSync(path.join(dir, 'webview'));
    writeFileSync(path.join(dir, 'extension.js'), FIXTURE);
    writeFileSync(path.join(dir, 'webview', 'index.js'), WEB);
    for (const css of ['index.css', 'newLook.css']) writeFileSync(path.join(dir, 'webview', css), 'a{}');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify(miniPkg()));
    return dir;
  };

  it('patches every file it lists as patched, and keeps the original extension.js', async () => {
    const dir = unpacked();
    try {
      await expect(patchClaudeExtension(dir)).rejects.toThrow(SyntaxError); // the snippet is not a whole script: nothing is written
      expect(readFileSync(path.join(dir, 'extension.js'), 'utf8')).toBe(FIXTURE);
      await patchClaudeExtension(dir, { checkScript: () => undefined });
      const read = (f: string) => readFileSync(path.join(dir, f), 'utf8');
      expect(read('extension.js')).toBe(patched(FIXTURE));
      expect(read('extension.js.orig')).toBe(FIXTURE);
      expect(read('webview/index.js')).not.toContain('Fork session from here');
      for (const css of ['index.css', 'newLook.css']) expect(read(`webview/${css}`)).toBe(`a{}${chatCss(CHAT_SELECTORS)}`);
      expect(JSON.parse(read('package.json'))).toEqual(patchPackageJson(miniPkg()));
      expect(patcher.patched).toEqual(['extension.js', 'webview/index.js', 'webview/index.css', 'webview/newLook.css', 'package.json']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('throws with the name of a patch that does not fit', async () => {
    const dir = unpacked();
    try {
      writeFileSync(path.join(dir, 'webview', 'index.js'), WEB.replace('Fork session and rewind code', 'Other'));
      await expect(patchClaudeExtension(dir, { checkScript: () => undefined })).rejects.toThrow('Chat UI patch did not fit: fork+rewind');
      writeFileSync(path.join(dir, 'extension.js'), 'nothing here');
      await expect(patchClaudeExtension(dir)).rejects.toThrow(/^Patch did not fit: dictation/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('throws when the Session history button is no longer in the webview', async () => {
    const dir = unpacked();
    try {
      writeFileSync(path.join(dir, 'webview', 'index.js'), WEB.replace('ariaLabel:"Session history"', 'ariaLabel:"History"'));
      await expect(patchClaudeExtension(dir, { checkScript: () => undefined })).rejects.toThrow(/Session history/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// The pinned VSIX as `npm run vendor` downloads it, named after vendor.json's URL.
const CLAUDE_PIN = readPins(JSON.parse(readFileSync('vendor.json', 'utf8'))).extensions.find((e) => e.key === 'claude')!;
const VSIX = path.join('vendor', 'downloads', path.basename(new URL(CLAUDE_PIN.url).pathname));
describe.skipIf(!existsSync(VSIX))('pinned extension', () => {
  it('applies cleanly to the pinned extension', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ah-vsix-'));
    try {
      execFileSync('C:\\Windows\\System32\\tar.exe', ['-xf', path.resolve(VSIX), '-C', dir, 'extension/extension.js', 'extension/package.json', 'extension/webview/index.js']);
      const read = (f: string) => readFileSync(path.join(dir, 'extension', f), 'utf8');
      expect(() => new vm.Script(patched(read('extension.js')), { filename: 'extension.js' })).not.toThrow(); // the splice leaves valid JavaScript
      expect(patchWebviewJs(read('webview/index.js')).ok).toBe(true);
      const pkg = JSON.parse(read('package.json'));
      expect(`${pkg.publisher}.${pkg.name}-${pkg.version}-win32-x64`.toLowerCase()).toBe(CLAUDE_PIN.dir); // the folder vendor.json names
      expect(() => patchPackageJson(pkg)).not.toThrow();
      expect(checkSelectors(read('webview/index.js'), CHAT_SELECTORS)).toEqual([]);
      expect(checkSelectors(read('webview/index.js'), REQUIRED_LABELS.map((l) => `button[aria-label="${l}"]`))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
