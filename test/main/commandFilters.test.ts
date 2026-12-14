import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { COMMAND_FILTERS } from '../../src/main/embeddedSetup.js';

const WORKBENCH = 'vendor/server/out/vs/code/browser/workbench/workbench.js';
const EXTENSIONS = 'vendor/extensions';
const extensionDirs = (prefix: string) => (fs.existsSync(EXTENSIONS) ? fs.readdirSync(EXTENSIONS) : []).filter((d) => d.startsWith(prefix)).map((d) => path.join(EXTENSIONS, d));
const CODEX_JS = 'out/extension.js';

describe.skipIf(!fs.existsSync(WORKBENCH))('filtered commands exist in the bundle', () => {
  // vitest runs a skipped describe's body at collection time, so the reads wait for beforeAll (no vendor/ on a fresh clone)
  let source = '';
  beforeAll(() => {
    const files = [...extensionDirs('anthropic.claude-code-').map((d) => path.join(d, 'extension.js')), ...extensionDirs('openai.chatgpt-').map((d) => path.join(d, CODEX_JS))];
    source = [WORKBENCH, ...files.filter((f) => fs.existsSync(f))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  });

  it.each(Object.keys(COMMAND_FILTERS))('%s', (id) => {
    expect(source.includes(`"${id}"`), `${id} is not a quoted string in workbench.js or an extension.js: renamed or removed?`).toBe(true);
  });
});

describe.skipIf(extensionDirs('openai.chatgpt-').length === 0)('the Codex extension', () => {
  it('filters every chatgpt.* command the Codex extension registers', () => {
    const dir = extensionDirs('openai.chatgpt-')[0];
    const js = fs.readFileSync(path.join(dir, CODEX_JS), 'utf8');
    const registered = new Set<string>((JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).contributes.commands as { command: string }[]).map((c) => c.command));
    // registerCommand("chatgpt.x", ...), and registerCommand(name, ...) where the bundle assigns name = "chatgpt.x"
    for (const [, arg] of js.matchAll(/registerCommand\(\s*("chatgpt\.[\w.]+"|[\w$]+)\s*,/g)) {
      if (arg.startsWith('"')) registered.add(arg.slice(1, -1));
      else for (const [, id] of js.matchAll(new RegExp(`[\\s,;]${arg.replace(/\$/g, '\\$')}="(chatgpt\\.[\\w.]+)"`, 'g'))) registered.add(id);
    }
    expect(registered.has('chatgpt.continueOnWindows'), 'the scan finds a command registered through a variable').toBe(true);
    expect([...registered].filter((id) => COMMAND_FILTERS[id] !== 'off')).toEqual([]);
  });

  it("filters Configure Trusted Domains, the sign-in modal's button", () => {
    expect(COMMAND_FILTERS['workbench.action.manageTrustedDomain']).toBe('off');
  });
});
