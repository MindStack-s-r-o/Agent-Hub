import { execFileSync } from 'node:child_process';

type RegValue = { type: 'REG_SZ' | 'REG_EXPAND_SZ'; value: string };

// Only REG_SZ / REG_EXPAND_SZ are env-relevant; other types are skipped.
export function parseRegQuery(output: string): Record<string, RegValue> {
  const out: Record<string, RegValue> = {};
  for (const line of output.split(/\r?\n/)) {
    const m = /^ {4}(.+?) {4}(REG_SZ|REG_EXPAND_SZ)(?: {4}(.*))?$/.exec(line);
    if (m) out[m[1]] = { type: m[2] as RegValue['type'], value: m[3] ?? '' };
  }
  return out;
}

const KEEP = [
  'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'SystemRoot',
  'SystemDrive', 'ComputerName', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'CommonProgramFiles', 'PUBLIC', 'TEMP', 'TMP', 'windir', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'OS',
  'PATHEXT', 'ComSpec',
];

const HKLM = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';
const HKCU = 'HKCU\\Environment';

const readKey = (key: string) => parseRegQuery(execFileSync('reg', ['query', key], { encoding: 'utf8', windowsHide: true }));

// Windows env names are case-insensitive; these find a name in a plain-object env the way Windows would.
export const envKey = (env: Record<string, string>, name: string) => Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
export const envGet = (env: Record<string, string>, name: string) => { const k = envKey(env, name); return k === undefined ? undefined : env[k]; };

// Environment for child processes: what a fresh login would see (registry), not what this
// (Claude-launched, Electron-flavoured) process inherited.
export function buildCleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const find = (name: string) => envKey(env, name);
  const get = (name: string) => envGet(env, name);
  const set = (name: string, value: string) => { env[find(name) ?? name] = value; };
  const expand = (s: string) => s.replace(/%([^%]+)%/g, (all, n: string) => get(n) ?? all);

  for (const k of KEEP) if (process.env[k] !== undefined) set(k, process.env[k]!);
  for (const key of [HKLM, HKCU]) {
    for (const [name, { type, value }] of Object.entries(readKey(key))) {
      const v = type === 'REG_EXPAND_SZ' ? expand(value) : value;
      set(name, name.toLowerCase() === 'path' && get(name) ? get(name) + ';' + v : v);
    }
  }
  return env;
}

// What the vendored server and its extension host must not inherit: the markers of a parent editor, Claude session or
// Electron app, plus SHELL (a parent Git Bash's) and a parent Codex session's ids and sandbox flags. The user's own NODE_*
// (NODE_EXTRA_CA_CERTS, NODE_OPTIONS), CLAUDE_CODE_* configuration (git-bash path, Bedrock/Vertex switches), CODEX_HOME,
// OPENAI_* and proxies stay. Case-insensitive like Windows.
const SERVER_DROP = /^(VSCODE_|ELECTRON_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CLAUDE_CODE_SSE_PORT$|SHELL$|CODEX_(THREAD_ID|SESSION_ID|TOOL_CALL_ID|PERMISSION_PROFILE|SANDBOX\w*|CI|VERSION|INTERNAL_ORIGINATOR_OVERRIDE|APPLY_PATCH_\w*)$)/i;
export function dropServerVars(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !SERVER_DROP.test(k)));
}
