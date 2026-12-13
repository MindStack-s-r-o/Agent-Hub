import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HIDDEN_COMMANDS } from '../../scripts/patches.mjs';
import { HIDDEN_COMMANDS as CODEX_HIDDEN_COMMANDS } from '../../scripts/patchesCodex.mjs';
import { COMMAND_FILTERS } from '../../src/main/embeddedSetup.js';

const doc = readFileSync('docs/lockdown.md', 'utf8');

// Adding a disabled command without writing it into docs/lockdown.md fails here.
describe('docs/lockdown.md', () => {
  it('every filtered command is documented', () => {
    expect(Object.keys(COMMAND_FILTERS).filter((id) => !doc.includes(`\`${id}\``))).toEqual([]);
  });
  it('every hidden Claude command is documented', () => {
    expect(HIDDEN_COMMANDS.filter((n) => !doc.includes(`\`claude-vscode.${n}\``))).toEqual([]);
  });
  it('every hidden Codex command is documented', () => {
    expect(CODEX_HIDDEN_COMMANDS.filter((n) => !doc.includes(`\`chatgpt.${n}\``))).toEqual([]);
  });
});
