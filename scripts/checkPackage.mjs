import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_AGENTS, missingAgents, missingVendorFiles, readPins } from './vendorLib.mjs';

// electron-builder's default file filters drop things like test folders and READMEs inside node_modules; the vendored
// server has its own node_modules, so check that the unpacked app holds every vendor file.

/** Files under src (relative, forward slashes) that are not under dst. */
export function missingFiles(src, dst) {
  const have = new Set(existsSync(dst) ? list(dst) : []);
  return list(src).filter((f) => !have.has(f));
}

/**
 * What the packaged vendor/ at `vendorDir` lacks of the pinned build: an agent of BUNDLED_AGENTS that `rawPins`
 * (vendor.json) does not pin, then each extension's patched and required files (Codex's codex.exe among them).
 */
export function missingPackageParts(vendorDir, rawPins) {
  const pins = readPins(rawPins);
  return [...missingAgents(pins).map((a) => `the ${a} extension (not in vendor.json)`), ...missingVendorFiles(vendorDir, pins).map((f) => `vendor/${f}`)];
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
  // Both agents' extensions, whatever vendor/ held when the package was built (BUNDLED_AGENTS: every build has them).
  const parts = missingPackageParts(path.join(app, 'vendor'), JSON.parse(readFileSync('vendor.json', 'utf8')));
  if (parts.length) {
    console.error(`The package lacks part of the pinned build (the server and the ${BUNDLED_AGENTS.join(' and ')} extensions):\n${parts.join('\n')}`);
    process.exit(1);
  }
  // Written by electron-builder only when it builds the installer; without it the updater fails with ENOENT.
  if (!existsSync('release/win-unpacked/resources/app-update.yml')) {
    console.error('The package lacks resources/app-update.yml: build with the nsis target, not --dir or --prepackaged.');
    process.exit(1);
  }
  console.log('checkPackage: every vendor file, every pinned extension and app-update.yml is in the package.');
}
