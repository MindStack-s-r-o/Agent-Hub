import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// electron-builder's default file filters drop things like test folders and READMEs inside node_modules; the vendored
// server has its own node_modules, so check that the unpacked app holds every vendor file.

/** Files under src (relative, forward slashes) that are not under dst. */
export function missingFiles(src, dst) {
  const have = new Set(existsSync(dst) ? list(dst) : []);
  return list(src).filter((f) => !have.has(f));
}

function list(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = 'release/win-unpacked/resources/app';
  const missing = ['vendor/server', 'vendor/extensions'].flatMap((d) => missingFiles(d, path.join(app, d)).map((f) => `${d}/${f}`));
  if (missing.length) {
    console.error(`The package lacks ${missing.length} vendor file(s), e.g.:\n${missing.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  // Written by electron-builder only when it builds the installer; without it the updater fails with ENOENT.
  if (!existsSync('release/win-unpacked/resources/app-update.yml')) {
    console.error('The package lacks resources/app-update.yml: build with the nsis target, not --dir or --prepackaged.');
    process.exit(1);
  }
  console.log('checkPackage: every vendor file and app-update.yml is in the package.');
}
