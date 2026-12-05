import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLOSE_UNBINDINGS, MACHINE_SETTINGS, USER_SETTINGS_SEED, mergeUserKeybindings, mergeUserSettings, writeMachineSettings } from '../../src/main/embeddedSetup.js';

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

  it('keeps other keys and adds the chat-only settings', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{"editor.fontSize": 15}');
    await writeMachineSettings(tmp);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({ 'editor.fontSize': 15, ...MACHINE_SETTINGS });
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

describe('mergeUserKeybindings', () => {
  const unbound = (json: string) => (JSON.parse(json) as { key: string; command: string }[]).filter((e) => e.command.startsWith('-')).map((e) => e.key + ' ' + e.command);
  it('unbinds the Ctrl+K close chords, Ctrl+W and Ctrl+F4 when there are no keybindings yet', () => {
    expect(unbound(mergeUserKeybindings(null)!)).toEqual(expect.arrayContaining([
      'ctrl+k w -workbench.action.closeEditorsInGroup', 'ctrl+k u -workbench.action.closeUnmodifiedEditors',
      'ctrl+k ctrl+w -workbench.action.closeAllEditors', 'ctrl+k ctrl+shift+w -workbench.action.closeAllGroups',
      'ctrl+w -workbench.action.closeActiveEditor', 'ctrl+f4 -workbench.action.closeActiveEditor',
    ]));
  });
  it('keeps the own bindings of the user and adds each unbinding once', () => {
    const mine = { key: 'ctrl+alt+x', command: 'my.command' };
    const once = mergeUserKeybindings(JSON.stringify([mine, CLOSE_UNBINDINGS[0]]))!;
    expect(JSON.parse(once)[0]).toEqual(mine);
    expect(JSON.parse(once)).toHaveLength(1 + CLOSE_UNBINDINGS.length);
    expect(mergeUserKeybindings(once)).toBe(once);
  });
  it('leaves keybindings that are not a plain JSON array (JSONC, object) alone by returning null', () => {
    expect(mergeUserKeybindings('[ // mine\n]')).toBeNull();
    expect(mergeUserKeybindings('{}')).toBeNull();
    expect(mergeUserKeybindings('nope')).toBeNull();
  });
});
