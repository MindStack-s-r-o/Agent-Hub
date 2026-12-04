import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

// ESM output (package is "type": "module"); the banner gives bundled CJS deps (ws) a require().
await build({
  entryPoints: { main: 'src/main/main.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['electron'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

// The preload must be CJS: sandboxed preloads cannot be ES modules.
await build({
  entryPoints: { 'preload-left': 'src/preload/left.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
});

await build({
  entryPoints: { left: 'src/renderer/left.ts' },
  outdir: 'dist/renderer',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome140',
});

mkdirSync('dist/renderer', { recursive: true });
for (const f of ['left.html', 'left.css']) copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
