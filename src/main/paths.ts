import os from 'node:os';
import path from 'node:path';

// Deliberately no electron import: usable from tests and the helper.
export function hubDataDir(): string {
  return process.env.HUB_DATA_DIR ?? process.env.APPDATA + '\\Agent Hub';
}

export function claudeDir(): string {
  return os.homedir() + '\\.claude';
}

/**
 * Where the ponytail plugin writes its task board, worked out from the chats' env as ponytail does (5.3.3,
 * hooks/band/register.tsx: `home`, `ledgerDir`), `??` included. Undefined without any home; existence is not checked.
 */
export function ponytailBoard(env: Record<string, string>): string | undefined {
  const get = (name: string) => env[Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ''];
  const home = get('HOME') ?? get('USERPROFILE');
  const config = get('XDG_CONFIG_HOME') ?? (home === undefined ? undefined : `${home}/.config`);
  return config === undefined ? undefined : path.win32.normalize(`${config}/ponytail/band/board.html`);
}
