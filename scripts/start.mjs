import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

// Run from the repo root: the helper .vsix must exist before the app can install it into the embedded VS Code.
const node = process.execPath;
if (!existsSync('helper/dist/agent-hub-helper.vsix')) execFileSync(node, ['helper/build.mjs'], { stdio: 'inherit' });
execFileSync(node, ['scripts/build.mjs'], { stdio: 'inherit' });

// ELECTRON_RUN_AS_NODE (set by some parent shells) would make Electron behave as plain node.
const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
const electron = createRequire(import.meta.url)('electron');
spawn(electron, ['.'], { stdio: 'inherit', env, shell: false }).on('exit', (code) => process.exit(code ?? 0));
