import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONVERSATION_EDITOR, HIDDEN_COMMANDS, PATCH_FILES, patchCodexExtension, patchCodexPackageJson, patcher } from '../../scripts/patchesCodex.mjs';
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
    // VS Code activates an extension on its own for these (onLanguage, onCustomEditor, onAuthenticationRequest, ...)
    fails((p) => { p.contributes.languages.push({ id: 'codex-toml', configuration: './x.json' }); }, /languages is not codex-rules/);
    fails((p) => { p.contributes.customEditors.push({ viewType: 'chatgpt.diffEditor' }); }, /customEditors is not chatgpt\.conversationEditor/);
    fails((p) => { p.contributes.authentication = [{ id: 'openai', label: 'OpenAI' }]; }, /new contribution authentication/);
    fails((p) => { p.contributes.languageModelTools = [{ name: 'codex' }]; }, /new contribution languageModelTools/);
  });
});

describe('patchCodexExtension', () => {
  it('rewrites the package.json of an unpacked extension', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ah-codex-'));
    try {
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify(miniPkg()));
      await patchCodexExtension(dir);
      expect(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))).toEqual(patchCodexPackageJson(miniPkg()));
      await expect(patchCodexExtension(dir)).rejects.toThrow(/extensionPack/); // already patched: the build always starts from the VSIX
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists its code, the files it patches and the bundled CLI the package must hold', () => {
    expect(PATCH_FILES).toHaveLength(1);
    expect(PATCH_FILES[0].replaceAll('\\', '/').endsWith('scripts/patchesCodex.mjs')).toBe(true);
    expect(existsSync(PATCH_FILES[0])).toBe(true);
    expect(patcher).toEqual({ code: PATCH_FILES, patched: ['package.json'], required: ['out/extension.js', 'bin/windows-x86_64/codex.exe'], patch: patchCodexExtension });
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
      if (dir) execFileSync(TAR, ['-xf', path.resolve(VSIX), '-C', dir, 'extension/package.json', 'extension/out/extension.js']);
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
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
