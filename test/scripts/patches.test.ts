import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_SELECTORS, chatCss, checkSelectors, PATCH_FILES, patchExtensionJs, patchPackageJson, patchWebviewJs } from '../../scripts/patches.mjs';

const FIXTURE = readFileSync('test/fixtures/claude-min-snippet.js', 'utf8');
const ALL_MISSING = ['dictation', 'streaming', 'folder', 'handler:new_conversation_tab', 'handler:open_in_editor'];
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
  });

  it("folder patch passes the definition's session parameter, not the call site's", () => {
    const out = patched(FIXTURE);
    expect(out).toContain('d=globalThis.__agentHubCwd?.(t)??[process.env.AGENT_HUB_NO_FOLDER||(()=>{throw new Error("Agent Hub: no folder for this chat")})()],c=tl(d)');
    expect(out).not.toContain('__agentHubCwd?.(e)');
    expect(out).toContain('let q=sn().map((t)=>t.uri.fsPath);'); // other workspace-folder reads stay
  });

  it('folder patch fails when the anchor is missing or appears twice', () => {
    const def = FIXTURE.split('\n').find((l) => l.startsWith('setupPanel('))!;
    expect(patchExtensionJs(FIXTURE.replace(def, 'noSetup(){}'))).toEqual({ ok: false, missing: ['folder'] });
    expect(patchExtensionJs(`${FIXTURE}\n${def}`)).toEqual({ ok: false, missing: ['folder'] });
    expect(patchExtensionJs(FIXTURE.replace('sn().map((y)=>y.uri.fsPath)', 'sn()'))).toEqual({ ok: false, missing: ['folder'] });
  });

  it('handler patch makes both requests return at once', () => {
    const out = patched(FIXTURE);
    expect(out).toContain('type==="new_conversation_tab"){return{type:"new_conversation_tab_response"};if(');
    expect(out).toContain('type==="open_in_editor"){return{type:"open_in_editor_response"};if(');
    const twice = `${FIXTURE}\nelse if(e.request.type==="open_in_editor"){x}`;
    expect(patchExtensionJs(twice)).toEqual({ ok: false, missing: ['handler:open_in_editor'] });
  });
});

const IDS = ['editor.open', 'editor.openLast', 'primaryEditor.open', 'window.open', 'sidebar.open', 'terminal.open', 'newConversation', 'reopenClosedSession', 'sessionsView.newSession'].map((c) => `claude-vscode.${c}`);
const miniPkg = () => ({
  contributes: {
    commands: [...IDS, 'claude-vscode.focus'].map((command) => ({ command })),
    keybindings: [
      { command: 'claude-vscode.insertAtMention', key: 'alt+k' },
      ...['editor.open', 'newConversation', 'reopenClosedSession', 'focus', 'focus'].map((c) => ({ command: `claude-vscode.${c}`, key: 'x' })),
    ],
    viewsContainers: { activitybar: [{ id: 'claude-sidebar' }, { id: 'claude-sessions-sidebar' }] },
    views: {
      'claude-sidebar': [{ id: 'claudeVSCodeSidebar' }],
      'claude-sessions-sidebar': [{ id: 'claudeVSCodeSessionsList' }],
    },
    menus: {
      commandPalette: [{ command: 'claude-vscode.editor.openLast', when: 'true' }, { command: 'claude-vscode.update', when: 'u' }],
      'view/title': [{ command: 'claude-vscode.sessionsView.newSession', when: 'view == claudeVSCodeSessionsList' }, { command: 'k', when: 'view == other' }],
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
    expect(c.keybindings).toEqual([{ command: 'claude-vscode.insertAtMention', key: 'alt+k' }]);
    const palette = c.menus.commandPalette as { command: string; when: string }[];
    for (const id of IDS) expect(palette.filter((e) => e.command === id)).toEqual([{ command: id, when: 'false' }]);
    expect(palette).toContainEqual({ command: 'claude-vscode.update', when: 'u' });
  });

  it('removes the Sessions list view with everything that refers to it, and the editor title buttons', () => {
    const c = patchPackageJson(miniPkg()).contributes;
    expect(c.views['claude-sessions-sidebar']).toBeUndefined();
    expect(c.views['claude-sidebar']).toHaveLength(1);
    expect(c.viewsContainers.activitybar).toEqual([{ id: 'claude-sidebar' }]);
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
  });
});

// Real strings from webview/index.js of Claude 2.1.337.
const WEB =
  'a.registerAction({id:"clear-conversation",label:"Clear session"},"Context",()=>{e.createSession()}),t.commandRegistry.registerAction({id:"new-conversation",label:"New session",description:"Open a new session in a new tab or the sidebar",filterOnly:!0},"Context",()=>{if(!t.startNewConversationTab())e.createSession()}),t.commandRegistry.registerAction({id:"resume"' +
  ';children:[d("button",{className:Is.popupOption,onClick:K,children:d("span",{className:Is.optionText,children:"Fork session from here"})}),F&&g(D,{children:[d("button",{className:Is.popupOption,onClick:U,children:d("span",{className:Is.optionText,children:"Rewind code to here"})}),d("button",{className:Is.popupOption,onClick:V,children:d("span",{className:Is.optionText,children:"Fork session and rewind code"})})]}),iW&&w()?d(iW.MenuKeys,{arrows:!0}):null]}' +
  ';d(oot,{ariaLabel:"Session history",iconSize:20}),d(Tr,{ariaLabel:"New session",iconSize:20})';

describe('patchWebviewJs', () => {
  it('drops the two fork buttons and the slash-menu "New session", and keeps "Rewind code to here"', () => {
    const r = patchWebviewJs(WEB);
    if (!r.ok) throw new Error(r.missing.join());
    expect(r.out).not.toContain('Fork session from here');
    expect(r.out).not.toContain('Fork session and rewind code');
    expect(r.out).not.toContain('id:"new-conversation"');
    expect(r.out).toContain('Rewind code to here');
    expect(r.out).toContain('id:"clear-conversation"');
    expect(r.out).toContain('children:[null,F&&g(D,{children:[d("button",{className:Is.popupOption,onClick:U');
    expect(r.out).toContain('"Context",()=>{e.createSession()}),t.commandRegistry.registerAction({id:"resume"');
  });

  it('names every anchor that is missing or appears twice', () => {
    expect(patchWebviewJs('nothing')).toEqual({ ok: false, missing: ['fork', 'fork+rewind', 'slash-new-session'] });
    expect(patchWebviewJs(`${WEB};${WEB}`)).toEqual({ ok: false, missing: ['fork', 'fork+rewind', 'slash-new-session'] });
    expect(patchWebviewJs(WEB.replace('Fork session and rewind code', 'Other'))).toEqual({ ok: false, missing: ['fork+rewind'] });
  });
});

describe('chat selectors', () => {
  it('builds hiding CSS for every selector', () => {
    const css = chatCss(CHAT_SELECTORS);
    for (const s of CHAT_SELECTORS) expect(css).toContain(s);
    expect(css).toContain('display:none!important');
  });

  it('reports selectors that no longer occur in the chat UI script', () => {
    expect(checkSelectors(WEB, CHAT_SELECTORS)).toEqual([]);
    expect(checkSelectors(WEB.replace('ariaLabel:"Session history"', 'ariaLabel:"History"'), CHAT_SELECTORS)).toEqual(['button[aria-label="Session history"]']);
    expect(checkSelectors('', CHAT_SELECTORS)).toEqual(CHAT_SELECTORS);
  });
});

it('PATCH_FILES lists the patch code itself', () => {
  expect(PATCH_FILES.filter((f) => f.replaceAll('\\', '/').endsWith('scripts/patches.mjs'))).toHaveLength(1);
});

const VSIX = 'vendor/downloads/Anthropic.claude-code-2.1.337@win32-x64.vsix';
describe.skipIf(!existsSync(VSIX))('pinned extension', () => {
  it('applies cleanly to the pinned extension', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ah-vsix-'));
    try {
      execFileSync('C:\\Windows\\System32\\tar.exe', ['-xf', path.resolve(VSIX), '-C', dir, 'extension/extension.js', 'extension/package.json', 'extension/webview/index.js']);
      const read = (f: string) => readFileSync(path.join(dir, 'extension', f), 'utf8');
      expect(patchExtensionJs(read('extension.js')).ok).toBe(true);
      expect(patchWebviewJs(read('webview/index.js')).ok).toBe(true);
      expect(() => patchPackageJson(JSON.parse(read('package.json')))).not.toThrow();
      expect(checkSelectors(read('webview/index.js'), CHAT_SELECTORS)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
