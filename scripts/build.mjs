import { build } from 'esbuild';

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
