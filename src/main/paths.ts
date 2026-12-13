import os from 'node:os';
import path from 'node:path';
import { buildCleanEnv, envGet } from './cleanEnv.js';

// Deliberately no electron import: usable from tests and the helper.
export function hubDataDir(): string {
  return process.env.HUB_DATA_DIR ?? process.env.APPDATA + '\\Agent Hub';
}

export function claudeDir(): string {
  return os.homedir() + '\\.claude';
}

/**
 * Codex's home: CODEX_HOME as a fresh login sees it (the registry-built environment the editor server, and so the bundled
 * codex.exe, gets: D14, D26), else `~\.codex`. Never this process's own environment, which may come from a Codex shell.
 */
export function codexHome(env: Record<string, string> = buildCleanEnv()): string {
  return envGet(env, 'CODEX_HOME') || path.join(os.homedir(), '.codex');
}
