import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE_SETTINGS, USER_SETTINGS_SEED, mergeUserSettings, writeMachineSettings } from '../../src/main/embeddedSetup.js';

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-setup-')); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const file = () => path.join(tmp, 'data', 'Machine', 'settings.json');

describe('writeMachineSettings', () => {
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
    expect(JSON.parse(mergeUserSettings('{"a":1,"extensions.autoUpdate":"on"}'))).toEqual({ a: 1, ...USER_SETTINGS_SEED });
  });
  it('handles null and invalid input', () => {
    expect(JSON.parse(mergeUserSettings(null))).toEqual(USER_SETTINGS_SEED);
    expect(JSON.parse(mergeUserSettings('nope'))).toEqual(USER_SETTINGS_SEED);
  });
});
