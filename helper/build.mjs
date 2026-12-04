import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const helperDir = path.dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [path.join(helperDir, 'src/extension.ts')],
  outfile: path.join(helperDir, 'dist/extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // ws loads the native speedups optionally.
  external: ['vscode', 'bufferutil', 'utf-8-validate'],
});

// Run vsce's JS entry with node: no shell, no npx.
const vsce = createRequire(import.meta.url).resolve('@vscode/vsce/vsce');
execFileSync(process.execPath, [vsce, 'package', '--no-dependencies', '--allow-missing-repository', '--skip-license', '-o', 'dist/agent-hub-helper.vsix'], { cwd: helperDir, stdio: 'inherit' });
