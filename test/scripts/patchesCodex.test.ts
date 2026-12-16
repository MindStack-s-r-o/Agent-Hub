import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import { CONVERSATION_EDITOR, EXTENSION_ANCHORS, EXTENSION_CALLS, HELPER_EXTENSION, HIDDEN_COMMANDS, HIDDEN_CONTROLS, PATCH_FILES, collectCatalogLabels, hideStyle, patchCodexExtension, patchCodexExtensionJs, patchCodexPackageJson, patchWebviewIndex, patcher } from '../../scripts/patchesCodex.mjs';
import { readPins } from '../../scripts/vendorLib.mjs';

type Pkg = Record<string, any>;
const COMMANDS = HIDDEN_COMMANDS.map((n) => `chatgpt.${n}`);
// The shape of openai.chatgpt 26.51209.41427's package.json, cut down.
const miniPkg = (): Pkg => ({
  name: 'chatgpt',
  publisher: 'openai',
  version: '26.51209.41427',
  activationEvents: ['onStartupFinished', 'onUri'],
  main: './out/extension.js',
  extensionPack: ['openai.codex-audio'],
  enabledApiProposals: ['chatSessionsProvider', 'languageModelProxy'],
  contributes: {
    commands: COMMANDS.map((command) => ({ command, title: command })),
    keybindings: [{ command: 'chatgpt.newChat', key: 'ctrl+n', mac: 'cmd+n', when: 'chatgpt.supportsNewChatKeyShortcut' }],
    configuration: { properties: {
      'chatgpt.commentCodeLensEnabled': { type: 'boolean', default: true },
      'chatgpt.openOnStartup': { type: 'boolean', default: false },
    } },
    viewsContainers: {
      activitybar: [{ id: 'codexViewContainer', title: 'Codex' }],
      secondarySidebar: [{ id: 'codexSecondaryViewContainer', title: 'Codex' }],
    },
    views: {
      codexViewContainer: [{ id: 'chatgpt.sidebarView', type: 'webview' }],
      codexSecondaryViewContainer: [{ id: 'chatgpt.sidebarSecondaryView', type: 'webview' }],
    },
    customEditors: [{ viewType: 'chatgpt.conversationEditor', selector: [{ filenamePattern: 'openai-codex:/**/*' }] }],
    menus: {
      'editor/title': [{ command: 'chatgpt.openSidebar', group: 'navigation' }],
      'editor/context': [{ command: 'chatgpt.addToThread', when: 'resourceScheme == file' }],
      'editor/title/context': [{ command: 'chatgpt.addFileToThread', when: 'resourceScheme == file' }],
      'webview/context': [{ command: 'chatgpt.newChat', when: "webviewId == 'chatgpt.sidebarView'" }],
      'chatSessions/newSession': [{ command: 'chatgpt.newCodexPanel', when: 'chatSessionType == openai-codex' }],
    },
    chatSessions: [{ type: 'openai-codex', name: 'Codex' }],
    grammars: [{ language: 'codex-rules', scopeName: 'source.codex-rules', path: './syntaxes/starlark.tmLanguage.json' }],
    languages: [{ id: 'codex-rules', extensions: ['.rules'], configuration: './syntaxes/starlark.configuration.json' }],
  },
});

describe('patchCodexPackageJson', () => {
  it('removes every way of opening, starting or listing a chat, and keeps the chat tab', () => {
    const input = miniPkg();
    const before = JSON.stringify(input);
    const out = patchCodexPackageJson(input);
    expect(JSON.stringify(input)).toBe(before); // input untouched
    for (const gone of ['extensionPack', 'enabledApiProposals']) expect(out).not.toHaveProperty(gone);
    // only these are left; the .rules language (and its grammar) would activate it on any *.rules file
    expect(Object.keys(out.contributes).sort()).toEqual(['commands', 'configuration', 'customEditors', 'menus']);
    expect(out.contributes.menus).toEqual({ commandPalette: COMMANDS.map((command) => ({ command, when: 'false' })) });
    expect(out.contributes.customEditors).toEqual(miniPkg().contributes.customEditors);
    expect(out.contributes.commands).toEqual(miniPkg().contributes.commands);
    // no "Implement with Codex" CodeLens; the other settings as they were
    expect(out.contributes.configuration.properties).toEqual({ ...miniPkg().contributes.configuration.properties, 'chatgpt.commentCodeLensEnabled': { type: 'boolean', default: false } });
    // it never activates on its own (activation starts codex.exe): only its commands and chat tab activate it
    expect(out.activationEvents).toEqual([]);
    expect(out.main).toBe('./out/extension.js');
    expect(patchCodexPackageJson(miniPkg())).toEqual(out);
  });

  it('hides a command that already has a palette entry, and drops a walkthrough', () => {
    const pkg = miniPkg();
    pkg.contributes.menus.commandPalette = [{ command: 'chatgpt.newChat', when: 'true' }];
    pkg.contributes.walkthroughs = [{ id: 'w' }];
    const out = patchCodexPackageJson(pkg);
    expect(out.contributes.menus.commandPalette.filter((e: Pkg) => e.command === 'chatgpt.newChat')).toEqual([{ command: 'chatgpt.newChat', when: 'false' }]);
    expect(out.contributes.menus.commandPalette).toHaveLength(COMMANDS.length);
    expect(out.contributes).not.toHaveProperty('walkthroughs');
  });

  it("adds the helper as Codex's only extension dependency", () => {
    expect(HELPER_EXTENSION).toBe('mindstack.agent-hub-helper');
    expect(patchCodexPackageJson(miniPkg()).extensionDependencies).toEqual(['mindstack.agent-hub-helper']);
    const same = miniPkg();
    same.extensionDependencies = [HELPER_EXTENSION]; // a pin that already depends on it
    expect(patchCodexPackageJson(same).extensionDependencies).toEqual([HELPER_EXTENSION]);
  });

  it('throws when a listed entry is missing', () => {
    const fails = (edit: (p: Pkg) => void, msg: RegExp) => {
      const pkg = miniPkg();
      edit(pkg);
      expect(() => patchCodexPackageJson(pkg)).toThrow(msg);
    };
    fails((p) => { p.contributes.commands = p.contributes.commands.filter((c: Pkg) => c.command !== 'chatgpt.newCodexPanel'); }, /no command chatgpt\.newCodexPanel/);
    fails((p) => { p.contributes.keybindings = []; }, /no keybinding for chatgpt\.newChat/);
    fails((p) => { delete p.contributes.keybindings; }, /no keybinding for chatgpt\.newChat/);
    fails((p) => { p.contributes.views.codexSecondaryViewContainer = []; }, /no view chatgpt\.sidebarSecondaryView/);
    fails((p) => { p.contributes.viewsContainers.secondarySidebar = []; }, /no view container codexSecondaryViewContainer/);
    for (const menu of ['editor/title', 'editor/context', 'editor/title/context', 'webview/context', 'chatSessions/newSession']) {
      fails((p) => { delete p.contributes.menus[menu]; }, new RegExp(`no ${menu} entry`));
    }
    fails((p) => { delete p.contributes.chatSessions; }, /chatSessions is not openai-codex/);
    fails((p) => { delete p.extensionPack; }, /extensionPack is not openai\.codex-audio/);
    fails((p) => { p.enabledApiProposals = ['chatSessionsProvider']; }, /enabledApiProposals/);
    fails((p) => { p.contributes.customEditors = []; }, new RegExp(`customEditors is not ${CONVERSATION_EDITOR}`));
    fails((p) => { delete p.contributes.languages; }, /languages is not codex-rules/);
    fails((p) => { delete p.contributes.grammars; }, /grammars is not codex-rules/);
    fails((p) => { delete p.contributes; }, /no contributes/);
    fails((p) => { p.activationEvents = ['onStartupFinished', 'onUri', 'onView:chatgpt.historyView']; }, /activationEvents is not onStartupFinished, onUri/);
    fails((p) => { p.activationEvents = ['onUri']; }, /activationEvents/);
    fails((p) => { delete p.contributes.configuration.properties['chatgpt.commentCodeLensEnabled']; }, /no boolean setting chatgpt\.commentCodeLensEnabled/);
  });

  it('throws on a command, keybinding, menu, view, contribution or dependency it does not know, so a bump that adds one is reviewed', () => {
    const fails = (edit: (p: Pkg) => void, msg: RegExp) => {
      const pkg = miniPkg();
      edit(pkg);
      expect(() => patchCodexPackageJson(pkg)).toThrow(msg);
    };
    fails((p) => { p.contributes.commands.push({ command: 'chatgpt.openHistory' }); }, /new command chatgpt\.openHistory/);
    fails((p) => { p.contributes.keybindings.push({ command: 'chatgpt.openSidebar', key: 'ctrl+alt+c' }); }, /new keybinding for chatgpt\.openSidebar/);
    fails((p) => { p.contributes.menus['editor/title'].push({ command: 'chatgpt.newCodexPanel' }); }, /new editor\/title entry for chatgpt\.newCodexPanel/);
    fails((p) => { p.contributes.menus['view/title'] = [{ command: 'chatgpt.newChat' }]; }, /new menu view\/title/);
    fails((p) => { p.contributes.views.codexViewContainer.push({ id: 'chatgpt.historyView' }); }, /new view chatgpt\.historyView/);
    fails((p) => { p.contributes.viewsContainers.panel = [{ id: 'codexPanel' }]; }, /new view container codexPanel/);
    fails((p) => { p.contributes.viewsWelcome = [{ view: 'chatgpt.historyView' }]; }, /new viewsWelcome for chatgpt\.historyView/);
    fails((p) => { p.extensionDependencies = ['openai.codex-audio']; }, /new extensionDependencies openai\.codex-audio/);
    fails((p) => { p.extensionDependencies = [HELPER_EXTENSION, 'openai.codex-audio']; }, /new extensionDependencies .*openai\.codex-audio/);
    // VS Code activates an extension on its own for these (onLanguage, onCustomEditor, onAuthenticationRequest, ...)
    fails((p) => { p.contributes.languages.push({ id: 'codex-toml', configuration: './x.json' }); }, /languages is not codex-rules/);
    fails((p) => { p.contributes.customEditors.push({ viewType: 'chatgpt.diffEditor' }); }, /customEditors is not chatgpt\.conversationEditor/);
    fails((p) => { p.contributes.authentication = [{ id: 'openai', label: 'OpenAI' }]; }, /new contribution authentication/);
    fails((p) => { p.contributes.languageModelTools = [{ name: 'codex' }]; }, /new contribution languageModelTools/);
  });
});

const SNIPPET = readFileSync('test/fixtures/codex-min-snippet.js', 'utf8');
const INDEX = readFileSync('test/fixtures/codex-min-index.html', 'utf8');
const PANEL = { webview: 'webview0', uri: 'u' };
const json = (x: unknown) => JSON.parse(JSON.stringify(x));
/** Runs a script in a fresh context whose `globalThis.__agentHubCodex` is `hook` (absent when undefined). */
const load = (src: string, hook?: unknown, env: Record<string, string> = {}) => {
  const ctx = vm.createContext({ process: { env }, ...(hook === undefined ? {} : { __agentHubCodex: hook }) });
  vm.runInContext(src, ctx);
  return ctx as Record<string, any>;
};
/** An unpacked extension folder as the VSIX has it, cut down. */
const makeExt = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ah-codex-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(miniPkg()));
  mkdirSync(path.join(dir, 'out'));
  writeFileSync(path.join(dir, 'out', 'extension.js'), SNIPPET);
  mkdirSync(path.join(dir, 'webview', 'assets', 'async'), { recursive: true });
  writeFileSync(path.join(dir, 'webview', 'index.html'), INDEX);
  cpSync('test/fixtures/codex-min-catalog.js', path.join(dir, 'webview', 'assets', 'async', 'catalog.js'));
  return dir;
};

describe('patchCodexExtension', () => {
  it('rewrites the package.json of an unpacked extension', async () => {
    const dir = makeExt();
    try {
      await patchCodexExtension(dir, { minCatalogs: 1 });
      expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))).toEqual(patchCodexPackageJson(miniPkg()));
      await expect(patchCodexExtension(dir, { minCatalogs: 1 })).rejects.toThrow(/extensionPack/); // already patched: the build always starts from the VSIX
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('patches extension.js and index.html, keeps their originals, and a re-run patches the originals again', async () => {
    const dir = makeExt();
    try {
      await patchCodexExtension(dir, { minCatalogs: 1 });
      const file = (f: string) => readFileSync(path.join(dir, f), 'utf8');
      expect(file('out/extension.js')).toBe(patchCodexExtensionJs(SNIPPET));
      expect(file('out/extension.js.orig')).toBe(SNIPPET);
      expect(file('webview/index.html.orig')).toBe(INDEX);
      const html = file('webview/index.html');
      expect(html.split('</head>')).toHaveLength(2);
      expect(html.indexOf('<style id="agent-hub">')).toBeGreaterThan(-1);
      expect(html.indexOf('<style id="agent-hub">')).toBeLessThan(html.indexOf('</head>'));
      const [js, index] = [file('out/extension.js'), html];
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify(miniPkg())); // as the VSIX has it
      await patchCodexExtension(dir, { minCatalogs: 1 });
      expect([file('out/extension.js'), file('webview/index.html')]).toEqual([js, index]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists its code, the files it patches and the bundled CLI the package must hold', () => {
    expect(PATCH_FILES).toHaveLength(1);
    expect(PATCH_FILES[0].replaceAll('\\', '/').endsWith('scripts/patchesCodex.mjs')).toBe(true);
    expect(existsSync(PATCH_FILES[0])).toBe(true);
    expect(patcher).toEqual({ code: PATCH_FILES, patched: ['package.json', 'out/extension.js', 'webview/index.html'], required: ['out/extension.js', 'bin/windows-x86_64/codex.exe'], patch: patchCodexExtension });
  });
});

describe('Codex extension.js splices', () => {
  it('splices every anchor once and the result parses', () => {
    const out = patchCodexExtensionJs(SNIPPET);
    expect(() => new vm.Script(out)).not.toThrow();
    const seen: unknown[][] = [];
    const hook = {
      register: (x: unknown) => seen.push(['register', json(x)]),
      forPanel: (t: unknown, name: string, original: unknown) => { seen.push(['forPanel', t === PANEL, name, json(original)]); },
      editor: (uri: string, panel: string) => seen.push(['editor', uri, panel]),
    };
    const ctx = load(out, hook);
    ctx.activate();
    ctx.host.registerAppHostSessionForWebview(PANEL);
    expect(ctx.host.resolveCustomEditor({ uri: 'u1' }, 'webviewPanel1')).toBe('doc:u1');
    expect(seen).toEqual([
      ['register', { connection: 'connection', views: 'views' }],
      ['forPanel', true, 'appServerManagers', 'manager0'],
      ['forPanel', true, 'projectCatalog', 'catalog0'],
      ['forPanel', true, 'workspaceRoots', { client: 'client0', dir: 'storage0' }],
      ['forPanel', true, 'applicationState', 'state0'],
      ['forPanel', true, 'openIn', {}],
      ['editor', 'u1', 'webviewPanel1'],
    ]);
    expect(out.match(/__agentHubCodex/g)).toHaveLength(1 + 5 + 1 + 3); // register, 5 forPanel, editor, 3 refuse
  });

  it('throws naming a call the helper makes into Codex that the bundle lacks', () => {
    expect(EXTENSION_CALLS).toEqual(['discardConversationFromCache(t){', 'forkConversationFromLatest(t){', 'forkConversationFromTurn(t){']);
    for (const call of EXTENSION_CALLS) {
      expect(SNIPPET).toContain(call);
      expect(() => patchCodexExtensionJs(SNIPPET.replace(call, () => 'x'))).toThrow(`out/extension.js: no ${call}`);
    }
  });

  it('throws naming the anchor when one is missing or doubled', () => {
    expect(EXTENSION_ANCHORS).toHaveLength(13);
    for (const anchor of EXTENSION_ANCHORS) {
      expect(SNIPPET.split(anchor)).toHaveLength(2); // the fixture holds each once
      expect(() => patchCodexExtensionJs(SNIPPET.replace(anchor, () => 'x'))).toThrow(`expected one ${JSON.stringify(anchor)}, found 0`);
      expect(() => patchCodexExtensionJs(`${SNIPPET}\n${anchor}`)).toThrow(`expected one ${JSON.stringify(anchor)}, found 2`);
    }
  });

  it('sends a resolved file and line to the hub and keeps Explorer reveals in Codex', async () => {
    const ctx = load(patchCodexExtensionJs(SNIPPET));
    const file = String.raw`C:\repo\a.ts`;
    const request = { path: file, line: 12 };
    const seen: unknown[][] = [];
    const launch = (...args: unknown[]) => { seen.push(args); return true; };
    expect(await ctx.host.openIn.open(request, launch)).toEqual({ success: true });
    expect(await ctx.host.openIn.open({ path: file }, launch)).toEqual({ success: true });
    expect(seen).toEqual([[file, 12], [file, undefined]]);
    expect(await ctx.host.openIn.open(request, () => false)).toEqual({ success: false });
    expect([...ctx.calls]).toEqual([]);
    expect(await ctx.host.openIn.open({ ...request, target: 'fileManager' }, launch)).toEqual({ success: true });
    expect(await ctx.host.openIn.open(request)).toEqual({ success: true });
    expect([...ctx.calls]).toEqual([['revealFileInOS', file], 'split']);
  });

  it('the spliced forPanel falls back to the original when the hook is missing, returns undefined or throws', () => {
    const out = patchCodexExtensionJs(SNIPPET);
    const original = json(load(SNIPPET).host.registerAppHostSessionForWebview(PANEL));
    expect(original.options.appServerManagers).toBe('manager0');
    const throwing = () => { throw new Error('boom'); };
    const hooks = [undefined, {}, { forPanel: () => undefined }, { forPanel: throwing }, { forPanel: null }, { forPanel: () => null }];
    for (const hook of hooks) expect(json(load(out, hook).host.registerAppHostSessionForWebview(PANEL))).toEqual(original);
    // a replacement is used, for its own name only
    const ctx = load(out, { forPanel: (_t: unknown, name: string) => (name === 'workspaceRoots' ? { roots: ['folder'] } : undefined) });
    expect(json(ctx.host.registerAppHostSessionForWebview(PANEL))).toEqual({ options: { ...original.options, workspaceRoots: { roots: ['folder'] } } });
    // the other hooks never break the extension either
    for (const hook of [undefined, { register: throwing, editor: throwing }]) {
      const c = load(out, hook);
      expect(c.activate().connection).toBe('q');
      expect(c.host.resolveCustomEditor({ uri: 'u1' }, 'p')).toBe('doc:u1');
    }
  });

  it('refuse skips the case body only when the hook returns true', async () => {
    const out = patchCodexExtensionJs(SNIPPET);
    const types = ['open-vscode-command', 'navigate-in-new-editor-tab', 'codex-app-server-restart'];
    const bodies = ['command', 'new-tab', 'restart'];
    const run = async (hook: unknown, type: string) => {
      const ctx = load(out, hook);
      await ctx.host.handleMessage(PANEL, { type });
      return [...ctx.calls];
    };
    for (const [i, type] of types.entries()) {
      expect(await run({ refuse: () => true }, type)).toEqual([]);
      for (const hook of [undefined, {}, { refuse: () => false }, { refuse: () => undefined }, { refuse: () => 'yes' }, { refuse: () => { throw new Error('boom'); } }]) {
        expect(await run(hook, type)).toEqual([bodies[i]]);
      }
    }
    // the hook gets the panel and the message, and cases that are not listed never ask it
    const asked: unknown[][] = [];
    const ctx = load(out, { refuse: (t: unknown, r: { type: string }) => { asked.push([t === PANEL, r.type]); return true; } });
    await ctx.host.handleMessage(PANEL, { type: 'open-vscode-command' });
    await ctx.host.handleMessage(PANEL, { type: 'view-focused' });
    await ctx.host.handleMessage(PANEL, { type: 'open-in-browser' });
    expect(asked).toEqual([[true, 'open-vscode-command']]);
    expect([...ctx.calls]).toEqual(['focused', 'browser']);
  });

  it('the spawn environment drops AGENT_HUB_* in any case and keeps the rest', () => {
    const env = { AGENT_HUB_HELPER_TOKEN: 't', agent_hub_helper_port: '1', Agent_Hub_No_Folder: '1', AGENT_HUBX: 'kept', MY_AGENT_HUB_X: 'kept', PATH: 'p', KEEP: 'k' };
    const before = json(load(SNIPPET, undefined, env).GKe());
    expect(before.AGENT_HUB_HELPER_TOKEN).toBe('t'); // the fixture's own spawn leaks it
    const after = json(load(patchCodexExtensionJs(SNIPPET), undefined, env).GKe());
    expect(after).toEqual({ AGENT_HUBX: 'kept', MY_AGENT_HUB_X: 'kept', KEEP: 'k', CODEX_X: '1', PATH: 'path', RUST_LOG: 'warn', CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'codex_vscode' });
  });
});

describe('Codex webview style', () => {
  const withCatalogs = (files: Record<string, string>, run: (webview: string) => void) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ah-codex-cat-'));
    try {
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, 'assets', name)), { recursive: true });
        writeFileSync(path.join(dir, 'assets', name), text);
      }
      run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const catalog = readFileSync('test/fixtures/codex-min-catalog.js', 'utf8');

  it('the hidden style keeps New chat hidden and shows Recent chats', async () => {
    const dir = makeExt();
    try {
      await patchCodexExtension(dir, { minCatalogs: 1 });
      const html = readFileSync(path.join(dir, 'webview/index.html'), 'utf8');
      const style = /<style id="agent-hub">(.*)<\/style><\/head>/.exec(html);
      expect(html.split('<style id="agent-hub">')).toHaveLength(2);
      expect(style).not.toBeNull();
      expect(style![1]).toBe('[aria-label="New chat"],[aria-label="Nový chat"],[aria-label="Say \\"new\\" chat"]{display:none!important}');
      expect(style![1]).not.toMatch(/Recent chats|Nedávné|recent/);
      expect(HIDDEN_CONTROLS.map((c) => c.id)).toEqual(['header.newChatTitle']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws when a hidden control's message id is missing from the catalogs", () => {
    withCatalogs({ 'a.js': catalog }, (webview) => {
      expect(() => hideStyle(webview)).toThrow('header.newChatTitle is in 1 catalogs, expected at least 10');
      expect(hideStyle(webview, { minCatalogs: 1 })).toContain('display:none!important');
    });
    withCatalogs({ 'a.js': 'var x=1;' }, (webview) => {
      expect(() => hideStyle(webview, { minCatalogs: 1 })).toThrow('header.newChatTitle is in 0 catalogs');
    });
  });

  it('counts a catalog once however many times it holds an id, and reads its escapes', () => {
    withCatalogs({ 'a.js': catalog, 'b/c.js': catalog }, (webview) => {
      expect(collectCatalogLabels(path.join(webview, 'assets')).counts['header.newChatTitle']).toBe(2);
      expect(collectCatalogLabels(path.join(webview, 'assets')).texts['header.newChatTitle']).toEqual(['Nový chat', 'Say "new" chat']);
    });
  });
});

// The pinned extension: an unpacked `extension/` folder named by AGENT_HUB_CODEX_EXTENSION, else the VSIX as
// `npm run vendor` downloads it (named after vendor.json's URL; read with Windows' tar.exe).
const CODEX_PIN = readPins(JSON.parse(readFileSync('vendor.json', 'utf8'))).extensions.find((e) => e.key === 'codex')!;
const UNPACKED = process.env.AGENT_HUB_CODEX_EXTENSION;
const VSIX = path.join('vendor', 'downloads', path.basename(new URL(CODEX_PIN.url).pathname));
const TAR = 'C:\\Windows\\System32\\tar.exe';
const pinned = UNPACKED ? existsSync(path.join(UNPACKED, 'package.json')) : existsSync(VSIX) && existsSync(TAR);

describe.skipIf(!pinned)('pinned Codex extension', () => {
  it('applies cleanly, and the VSIX holds what the patcher requires in the folder vendor.json names', () => {
    const dir = UNPACKED ? undefined : mkdtempSync(path.join(tmpdir(), 'ah-codex-vsix-'));
    try {
      if (dir) execFileSync(TAR, ['-xf', path.resolve(VSIX), '-C', dir, 'extension/package.json', 'extension/out/extension.js', 'extension/webview/index.html', 'extension/webview/assets']);
      const root = UNPACKED ?? path.join(dir!, 'extension');
      const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
      expect(pkg.version).toBe(CODEX_PIN.version);
      expect(`${pkg.publisher}.${pkg.name}-${pkg.version}-win32-x64`.toLowerCase()).toBe(CODEX_PIN.dir);
      expect(pkg.main).toBe('./out/extension.js');
      const out = patchCodexPackageJson(pkg);
      expect(out.contributes.customEditors.map((e: Pkg) => e.viewType)).toEqual([CONVERSATION_EDITOR]);
      expect(Object.keys(out.contributes.menus)).toEqual(['commandPalette']);
      expect(out.activationEvents).toEqual([]);
      expect(out.contributes).not.toHaveProperty('languages');
      expect(out.contributes.configuration.properties['chatgpt.commentCodeLensEnabled'].default).toBe(false);
      if (UNPACKED) for (const f of patcher.required) expect(existsSync(path.join(root, f))).toBe(true);
      expect(out.extensionDependencies).toEqual([HELPER_EXTENSION]);
      // extension.js: a patched copy keeps its original beside it
      const js = path.join(root, 'out', 'extension.js');
      const patched = patchCodexExtensionJs(readFileSync(existsSync(`${js}.orig`) ? `${js}.orig` : js, 'utf8'));
      expect(() => new vm.Script(patched)).not.toThrow();
      expect(patched.match(/__agentHubCodex/g)).toHaveLength(10);
      // the hidden controls' ids are in nearly every translation catalog
      const { counts } = collectCatalogLabels(path.join(root, 'webview', 'assets'));
      for (const { id } of HIDDEN_CONTROLS) expect(counts[id], id).toBeGreaterThanOrEqual(60);
      // index.html: the style lands once, before the real file's one </head>
      const style = hideStyle(path.join(root, 'webview'));
      expect(style).toContain('[aria-label="New chat"]');
      expect(style).not.toMatch(/Recent chats|recent/i); // Recent chats stays shown: a pick opens through the hub (D47)
      const index = path.join(root, 'webview', 'index.html');
      const realHtml = readFileSync(existsSync(`${index}.orig`) ? `${index}.orig` : index, 'utf8');
      const html = patchWebviewIndex(realHtml, style);
      expect(html.split('<style id="agent-hub">')).toHaveLength(2);
      expect(html.split('</head>')).toHaveLength(2);
      expect(html.indexOf(`${style}</head>`)).toBe(html.indexOf('</head>') - style.length);
      expect(html.replace(style, '')).toBe(realHtml);
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
