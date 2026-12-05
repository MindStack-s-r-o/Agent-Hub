import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolveTheme, themeCss, windowBackgrounds } from './theme.mjs';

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

const THEMES = 'vendor/server/extensions/theme-defaults/themes';
if (!['2026-dark', '2026-light'].every((n) => existsSync(`${THEMES}/${n}.json`))) {
  throw new Error('vendor/ is missing the theme files. Run "npm run vendor" first.');
}
const dark = resolveTheme(`${THEMES}/2026-dark.json`);
const light = resolveTheme(`${THEMES}/2026-light.json`);

mkdirSync('dist/renderer', { recursive: true });
writeFileSync('dist/renderer/theme.css', themeCss(dark, light));
writeFileSync('dist/theme.json', JSON.stringify(windowBackgrounds(dark, light)));
for (const f of ['left.html', 'left.css']) copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
