import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMAND_FILTERS, MACHINE_SETTINGS, USER_SETTINGS_SEED, mergeUserSettings, writeMachineSettings } from '../../src/main/embeddedSetup.js';

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-setup-')); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const file = () => path.join(tmp, 'data', 'Machine', 'settings.json');

describe('writeMachineSettings', () => {
  it('hides the editor tabs: the hub list is the only chat switcher', () => {
    expect(MACHINE_SETTINGS['workbench.editor.showTabs']).toBe('none');
  });

  it('hides the editor-title buttons (Close would remove the chat past the key filter)', () => {
    expect(MACHINE_SETTINGS['workbench.editor.editorActionsLocation']).toBe('hidden');
  });

  it('hides the empty-editor shortcut hints (they name switched-off commands)', () => {
    expect(MACHINE_SETTINGS['workbench.tips.enabled']).toBe(false);
  });

  it('keeps other keys and adds the chat-only settings', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{"editor.fontSize": 15}');
    await writeMachineSettings(tmp);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({ 'editor.fontSize': 15, ...MACHINE_SETTINGS });
  });

  it('keeps Codex from opening on start', () => {
    expect(MACHINE_SETTINGS['chatgpt.openOnStartup']).toBe(false);
  });

  it('creates a missing file', async () => {
    await writeMachineSettings(tmp);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual(MACHINE_SETTINGS);
  });

  it('replaces an invalid file', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{ not json');
    await writeMachineSettings(tmp);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual(MACHINE_SETTINGS);
  });
});

describe('mergeUserSettings', () => {
  it('seeds over existing keys', () => {
    expect(JSON.parse(mergeUserSettings('{"a":1,"extensions.autoUpdate":"on"}')!)).toEqual({ a: 1, ...USER_SETTINGS_SEED });
  });
  it('seeds when there are no settings yet', () => {
    expect(JSON.parse(mergeUserSettings(null)!)).toEqual(USER_SETTINGS_SEED);
  });
  it('leaves unparsable existing settings (JSONC) alone by returning null', () => {
    expect(mergeUserSettings('{ // my theme\n "a": 1, }')).toBeNull();
    expect(mergeUserSettings('nope')).toBeNull();
    expect(mergeUserSettings('[1]')).toBeNull();
  });
});

describe('theme, menu bar and command filter', () => {
  it('pins the Dark+ / Light+ pair and follows the color scheme', () => {
    expect(MACHINE_SETTINGS).toMatchObject({
      'window.autoDetectColorScheme': true, 'workbench.preferredDarkColorTheme': 'Dark+',
      'workbench.preferredLightColorTheme': 'Light+', 'workbench.colorTheme': 'Dark+',
    });
  });

  it('seeds the application-scoped lockdown settings', () => {
    expect(USER_SETTINGS_SEED).toMatchObject({ 'window.menuBarVisibility': 'hidden', 'extensions.ignoreRecommendations': true, 'commands.filters': COMMAND_FILTERS });
    expect(Object.keys(MACHINE_SETTINGS)).not.toContain('window.menuBarVisibility');
    expect(Object.keys(MACHINE_SETTINGS)).not.toContain('commands.filters');
  });

  it('filters the palette, settings, extensions and terminal doors', () => {
    for (const id of ['workbench.action.showCommands', 'workbench.action.openView', 'workbench.action.openSettings', 'workbench.view.extensions',
      'workbench.action.terminal.new', 'workbench.action.terminal.newLocal', 'workbench.action.terminal.split', 'revealInExplorer']) {
      expect(COMMAND_FILTERS[id], id).toBe('off');
    }
    // Ctrl+Shift+Alt+` passes the key filter as AltGr and the bundle binds it to this command
    expect(COMMAND_FILTERS['workbench.action.terminal.newInNewWindow']).toBe('off');
    expect(Object.values(COMMAND_FILTERS).every((v) => v === 'off')).toBe(true);
  });

  it('keeps the panel to the chat terminal: no tab list, bottom dock, no door to another terminal or panel view', () => {
    expect(MACHINE_SETTINGS).toMatchObject({ 'terminal.integrated.tabs.enabled': false, 'workbench.panel.defaultLocation': 'bottom' });
    for (const id of ['switchTerminal', 'killAll', 'focusNext', 'focusAtIndex9', 'moveToEditor', 'unsplit']) {
      expect(COMMAND_FILTERS['workbench.action.terminal.' + id], id).toBe('off');
    }
    for (const id of ['workbench.action.positionPanelLeft', 'workbench.action.output.toggleOutput', 'workbench.actions.view.problems', 'workbench.action.nextPanelView', 'workbench.action.previousPanelView']) {
      expect(COMMAND_FILTERS[id], id).toBe('off');
    }
  });

  it('leaves what the hub and Claude need', () => {
    for (const id of ['workbench.action.closeSidebar', 'workbench.action.closePanel', 'workbench.action.togglePanel', 'workbench.action.terminal.kill',
      'workbench.action.toggleMaximizedPanel', 'workbench.action.focusFirstEditorGroup', 'workbench.action.reloadWindow',
      'workbench.action.terminal.selectAll', 'workbench.action.terminal.copySelection', 'claude-vscode.editor.open']) {
      expect(Object.keys(COMMAND_FILTERS), id).not.toContain(id);
    }
  });
});
