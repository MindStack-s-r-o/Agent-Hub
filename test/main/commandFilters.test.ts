import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { COMMAND_FILTERS } from '../../src/main/embeddedSetup.js';

const WORKBENCH = 'vendor/server/out/vs/code/browser/workbench/workbench.js';
const EXTENSIONS = 'vendor/extensions';

describe.skipIf(!fs.existsSync(WORKBENCH))('filtered commands exist in the bundle', () => {
  // vitest runs a skipped describe's body at collection time, so the reads wait for beforeAll (no vendor/ on a fresh clone)
  let source = '';
  beforeAll(() => {
    const claude = fs.readdirSync(EXTENSIONS).filter((d) => d.startsWith('anthropic.claude-code-')).map((d) => path.join(EXTENSIONS, d, 'extension.js')).filter((f) => fs.existsSync(f));
    source = [WORKBENCH, ...claude].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  });

  it.each(Object.keys(COMMAND_FILTERS))('%s', (id) => {
    expect(source.includes(`"${id}"`), `${id} is not a quoted string in workbench.js or the Claude extension.js: renamed or removed?`).toBe(true);
  });
});
