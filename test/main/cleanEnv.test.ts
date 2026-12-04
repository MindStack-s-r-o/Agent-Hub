import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCleanEnv, parseRegQuery } from '../../src/main/cleanEnv.js';

describe('parseRegQuery', () => {
  const parsed = parseRegQuery(readFileSync('test/fixtures/reg-hkcu.txt', 'utf8'));
  it('parses expand and plain values, keeping spaces', () => {
    expect(parsed.Path).toEqual({ type: 'REG_EXPAND_SZ', value: '%USERPROFILE%\\bin' });
    expect(parsed.TEMP.value).toBe('%USERPROFILE%\\AppData\\Local\\Temp');
    expect(parsed['Tools Dir']).toEqual({ type: 'REG_SZ', value: 'C:\\Program Files\\Some Tool' });
    expect(parsed.Empty).toEqual({ type: 'REG_SZ', value: '' });
  });
  it('skips other types', () => expect(parsed.Counter).toBeUndefined());
});

describe.runIf(process.platform === 'win32')('buildCleanEnv', () => {
  const env = buildCleanEnv();
  it('drops Claude/Electron/VS Code variables', () => {
    expect(Object.keys(env).filter((k) => /^CLAUDE|^ANTHROPIC|^ELECTRON_RUN_AS_NODE$|^VSCODE_/i.test(k))).toEqual([]);
  });
  it('has Path (machine + user, expanded) and USERPROFILE', () => {
    expect(env.USERPROFILE).toBeTruthy();
    expect(env.Path).toMatch(/system32/i);
    expect(env.Path).not.toMatch(/%USERPROFILE%/i);
  });
});
