// Builds vendor/: the pinned VSCodium web server and every pinned agent extension (vendor.json), each patched by its
// patcher (scripts/patches.mjs for Claude, scripts/patchesCodex.mjs for Codex), plus the helper extension.
// Run from the repo root. Idempotent: a second run with unchanged inputs prints "up to date".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BUNDLED_AGENTS, codeFiles, computeStamp, isStale, missingAgents, missingVendorFiles, patchedFileHashes, PATCHERS, readPins, sha256File, verifyHash } from './vendorLib.mjs';

const TAR = 'C:\\Windows\\System32\\tar.exe';
const vendor = path.resolve('vendor');
const pins = readPins(JSON.parse(readFileSync('vendor.json', 'utf8')));
const lacking = missingAgents(pins);
if (lacking.length) throw new Error(`vendor.json has no ${lacking.join(', ')} extension: every build bundles ${BUNDLED_AGENTS.join(' and ')}`);
const helperPkg = JSON.parse(readFileSync('helper/package.json', 'utf8'));
const extensionsDir = path.join(vendor, 'extensions');
const helperDir = path.join(extensionsDir, `${helperPkg.publisher}.${helperPkg.name}-${helperPkg.version}`);

execFileSync(process.execPath, ['helper/build.mjs'], { stdio: 'inherit' });

// vsce stamps the zip with the build time, so hash what goes into the vsix instead of the vsix itself.
const helperVsixHash = createHash('sha256').update(readFileSync('helper/dist/extension.js')).update(readFileSync('helper/package.json')).digest('hex');
const patchCodeHash = createHash('sha256').update((await Promise.all(codeFiles().map(sha256File))).join()).digest('hex');
const stamp = async () => computeStamp({ pins, helperVsixHash, patchCodeHash, patchedFiles: await patchedFileHashes(extensionsDir, pins) });

// The stamp can match while a part is gone (antivirus quarantine of node.exe or codex.exe, a hand-deleted folder): rebuild then too.
if (!isStale(vendor, await stamp()) && !missingVendorFiles(vendor, pins).length && existsSync(helperDir)) {
  console.log(`vendor/ is up to date (stamp ${await stamp()})`);
  process.exit(0);
}

async function download(url, file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${file}.part`));
  await fs.rename(`${file}.part`, file);
}

async function fetchPinned(pin, name) {
  const file = path.join(vendor, 'downloads', name);
  if (!existsSync(file)) {
    console.log(`Downloading ${pin.url}`);
    await download(pin.url, file);
  }
  await verifyHash(file, pin.sha256);
  return file;
}

const serverTgz = await fetchPinned(pins.server, path.basename(new URL(pins.server.url).pathname));
const vsixes = [];
for (const ext of pins.extensions) vsixes.push(await fetchPinned(ext, path.basename(new URL(ext.url).pathname)));

await fs.rm(path.join(vendor, 'stamp.json'), { force: true }); // a half-built vendor/ must read as stale
const tmp = path.join(vendor, '.tmp');
await fs.rm(tmp, { recursive: true, force: true });
const extract = async (archive, name) => {
  const dir = path.join(tmp, name);
  await fs.mkdir(dir, { recursive: true });
  execFileSync(TAR, ['-xf', archive, '-C', dir], { stdio: 'inherit' });
  return dir;
};
const server = await extract(serverTgz, 'server');
const extensions = [];
for (const [i, ext] of pins.extensions.entries()) extensions.push(path.join(await extract(vsixes[i], `ext-${ext.key}`), 'extension'));
const helper = await extract(path.resolve('helper/dist/agent-hub-helper.vsix'), 'helper');

// No extension gallery: the hub installs nothing from the network.
const productFile = path.join(server, 'product.json');
const product = JSON.parse(await fs.readFile(productFile, 'utf8'));
delete product.extensionsGallery;
await fs.writeFile(productFile, JSON.stringify(product, null, 2));

// The empty editor's engraved logo: the MindStack mark in VS Code's letterpress tints. Opacity on the group, so overlaps stay even.
// Dark is fainter than VSCodium's .3: its glyph is thin strokes, our mark is solid shapes and read too bright.
const mark = readFileSync('assets/mark.svg', 'utf8');
for (const [name, color, opacity] of [['dark', '#B2B2B2', 0.06], ['light', '#B2B2B2', 0.1], ['hcDark', '#3C3C3C', 1], ['hcLight', '#B2B2B2', 1]]) {
  await fs.writeFile(path.join(server, 'out', 'media', `letterpress-${name}.svg`), mark.replaceAll('currentColor', color).replace('<g>', `<g opacity="${opacity}">`));
}

for (const [i, ext] of pins.extensions.entries()) {
  const p = PATCHERS[ext.patcher];
  await p.patch(extensions[i]);
  const gone = [...p.patched, ...p.required].filter((f) => !existsSync(path.join(extensions[i], f)));
  if (gone.length) throw new Error(`${ext.key} extension lacks ${gone.join(', ')}`);
}

await fs.rm(path.join(vendor, 'server'), { recursive: true, force: true });
await fs.rm(extensionsDir, { recursive: true, force: true });
await fs.mkdir(extensionsDir, { recursive: true });
await fs.rename(server, path.join(vendor, 'server'));
for (const [i, ext] of pins.extensions.entries()) await fs.rename(extensions[i], path.join(extensionsDir, ext.dir));
await fs.rename(path.join(helper, 'extension'), helperDir);
await fs.rm(tmp, { recursive: true, force: true });

const final = await stamp();
writeFileSync(path.join(vendor, 'stamp.json'), JSON.stringify({ stamp: final }, null, 2));
console.log(`vendor/ built (stamp ${final})`);
