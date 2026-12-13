import os from 'node:os';

// Deliberately no electron import: usable from tests and the helper.
export function hubDataDir(): string {
  return process.env.HUB_DATA_DIR ?? process.env.APPDATA + '\\Agent Hub';
}

export function claudeDir(): string {
  return os.homedir() + '\\.claude';
}
