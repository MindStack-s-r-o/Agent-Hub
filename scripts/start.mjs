import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

// Run from the repo root. vendor.mjs also builds the helper .vsix; it is idempotent and only rebuilds vendor/ when its stamp is stale.
const node = process.execPath;
execFileSync(node, ['scripts/vendor.mjs'], { stdio: 'inherit' });
execFileSync(node, ['scripts/build.mjs'], { stdio: 'inherit' });

// ELECTRON_RUN_AS_NODE (set by some parent shells) would make Electron behave as plain node.
const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
const electron = createRequire(import.meta.url)('electron');
spawn(electron, ['.'], { stdio: 'inherit', env, shell: false }).on('exit', (code) => process.exit(code ?? 0));
