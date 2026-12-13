import type { Patcher } from './vendorLib.mjs';
export const PATCH_FILES: string[];
export const HIDDEN_COMMANDS: string[];
export const CONVERSATION_EDITOR: string;
export function patchCodexPackageJson(pkg: Record<string, any>): Record<string, any>;
export function patchCodexExtension(dir: string): Promise<void>;
export const patcher: Patcher;
