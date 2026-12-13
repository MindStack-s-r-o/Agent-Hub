import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolveTheme, themeCss, windowColors } from './theme.mjs';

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
  entryPoints: { 'preload-left': 'src/preload/left.ts', 'preload-overlay': 'src/preload/overlay.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
});

await build({
  entryPoints: { left: 'src/renderer/left.ts', overlay: 'src/renderer/overlay.ts' },
  outdir: 'dist/renderer',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome140',
});

const THEMES = 'vendor/server/extensions/theme-defaults/themes';
if (!['dark_plus', 'light_plus'].every((n) => existsSync(`${THEMES}/${n}.json`))) {
  throw new Error('vendor/ is missing the theme files. Run "npm run vendor" first.');
}
const CODICON = 'vendor/server/extensions/simple-browser/media/codicon.css';
if (!existsSync(CODICON)) throw new Error('vendor/ is missing codicon.css. Run "npm run vendor" first.');
const dark = resolveTheme(`${THEMES}/dark_plus.json`);
const light = resolveTheme(`${THEMES}/light_plus.json`);

mkdirSync('dist/renderer', { recursive: true });
writeFileSync('dist/renderer/theme.css', themeCss(dark, light));
copyFileSync(CODICON, 'dist/renderer/codicon.css');
writeFileSync('dist/theme.json', JSON.stringify(windowColors(dark, light)));
for (const f of ['agents.css', 'left.css', 'overlay.html', 'overlay.css']) copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
// The engraved mark behind the editor panel is inlined (the CSP allows no images).
writeFileSync('dist/renderer/left.html', readFileSync('src/renderer/left.html', 'utf8').replace('<!-- mark -->', readFileSync('assets/mark.svg', 'utf8').replace('<svg', '<svg aria-hidden="true"'))
  .replace('<!-- logo -->', readFileSync('assets/logo.svg', 'utf8').replace('<svg', '<svg class="appicon" aria-hidden="true"')));
