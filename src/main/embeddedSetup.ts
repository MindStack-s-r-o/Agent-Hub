import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomicWrite.js';

export const MACHINE_SETTINGS = {
  'workbench.activityBar.location': 'hidden', 'workbench.statusBar.visible': false, 'workbench.layoutControl.enabled': false,
  'workbench.editor.showTabs': 'single', 'breadcrumbs.enabled': false, 'window.commandCenter': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden', 'chat.disableAIFeatures': true,
  'claudeCode.preferredLocation': 'panel', 'claudeCode.hideOnboarding': true,
};

export const USER_SETTINGS_SEED = { 'extensions.autoUpdate': 'off', 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none' };

// shortcut: plain JSON.parse, so a settings.json with comments counts as invalid and is replaced; upgrade if VS Code-written JSONC shows up here.
function parseObject(json: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json ?? '');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}

export function mergeUserSettings(existingJson: string | null): string {
  return JSON.stringify({ ...parseObject(existingJson), ...USER_SETTINGS_SEED }, null, 2);
}

export async function writeMachineSettings(dataDir: string): Promise<void> {
  const file = path.join(dataDir, 'data', 'Machine', 'settings.json');
  const existing = await fs.readFile(file, 'utf8').catch(() => null);
  await writeFileAtomic(file, JSON.stringify({ ...parseObject(existing), ...MACHINE_SETTINGS }, null, 2));
}
