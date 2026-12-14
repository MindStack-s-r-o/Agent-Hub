import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCleanEnv, dropServerVars, parseRegQuery } from '../../src/main/cleanEnv.js';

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

describe('dropServerVars', () => {
  it('drops the markers of a parent session in any case and keeps your own NODE_* and CLAUDE_CODE_* settings', () => {
    const keep = {
      Path: 'C:/x', USERPROFILE: 'C:/u', NODEJS_HOME: 'keep', NODE: 'keep',
      NODE_EXTRA_CA_CERTS: 'C:/ca.pem', NODE_OPTIONS: '--max-old-space-size=4096', node_path: 'C:/n',
      CLAUDE_CODE_GIT_BASH_PATH: 'C:/git/bash.exe', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_ENTRYPOINT_X: 'keep',
    };
    const drop = {
      VSCODE_PID: '1', vscode_ipc_hook: '1', CLAUDECODE: '1', claudecode: '1', CLAUDE_CODE_ENTRYPOINT: 'x', Claude_Code_Sse_Port: '1',
      ELECTRON_RUN_AS_NODE: '1', Electron_Foo: '1',
    };
    expect(dropServerVars({ ...keep, ...drop })).toEqual(keep);
  });

  it('drops SHELL and the Codex session markers, keeps CODEX_HOME and OPENAI_API_KEY', () => {
    const keep = { CODEX_HOME: 'C:/c', OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'u', HTTPS_PROXY: 'p', CODEX_FOO: 'keep', MYSHELL: 'keep' };
    const drop = {
      SHELL: '/bin/bash', shell: 'x', CODEX_THREAD_ID: '1', CODEX_SESSION_ID: '1', CODEX_TOOL_CALL_ID: '1', CODEX_PERMISSION_PROFILE: 'p',
      CODEX_SANDBOX: 'seatbelt', CODEX_SANDBOX_NETWORK_DISABLED: '1', CODEX_CI: '1', CODEX_VERSION: '1', CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'x',
      CODEX_APPLY_PATCH_MODE: 'x', codex_thread_id: '1',
    };
    expect(dropServerVars({ ...keep, ...drop })).toEqual(keep);
  });
});
