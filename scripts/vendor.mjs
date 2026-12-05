// Builds vendor/: the pinned VSCodium web server and the D7-patched Claude extension, plus the helper extension.
// Run from the repo root. Idempotent: a second run with unchanged inputs prints "up to date".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PATCH_FILES, patchExtensionJs } from './patches.mjs';
import { computeStamp, isStale, sha256File, verifyHash } from './vendorLib.mjs';

const TAR = 'C:\\Windows\\System32\\tar.exe';
const vendor = path.resolve('vendor');
const pins = JSON.parse(readFileSync('vendor.json', 'utf8'));
const helperPkg = JSON.parse(readFileSync('helper/package.json', 'utf8'));
const claudeDir = path.join(vendor, 'extensions', pins.claude.dir);
const helperDir = path.join(vendor, 'extensions', `${helperPkg.publisher}.${helperPkg.name}-${helperPkg.version}`);

execFileSync(process.execPath, ['helper/build.mjs'], { stdio: 'inherit' });

// vsce stamps the zip with the build time, so hash what goes into the vsix instead of the vsix itself.
const helperVsixHash = createHash('sha256').update(readFileSync('helper/dist/extension.js')).update(readFileSync('helper/package.json')).digest('hex');
const patchCodeHash = createHash('sha256').update((await Promise.all(PATCH_FILES.map(sha256File))).join()).digest('hex');
// The patched file as it is on disk (empty when absent), so a damaged or hand-edited vendor/ counts as stale.
const patchedHash = async () => (existsSync(path.join(claudeDir, 'extension.js')) ? sha256File(path.join(claudeDir, 'extension.js')) : '');
const stamp = async () => computeStamp({ pins, helperVsixHash, patchCodeHash, patchedExtensionHash: await patchedHash() });

if (!isStale(vendor, await stamp())) {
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
const claudeVsix = await fetchPinned(pins.claude, path.basename(new URL(pins.claude.url).pathname));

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
const claude = await extract(claudeVsix, 'claude');
const helper = await extract(path.resolve('helper/dist/agent-hub-helper.vsix'), 'helper');

// No extension gallery: the hub installs nothing from the network.
const productFile = path.join(server, 'product.json');
const product = JSON.parse(await fs.readFile(productFile, 'utf8'));
delete product.extensionsGallery;
await fs.writeFile(productFile, JSON.stringify(product, null, 2));

const extJs = path.join(claude, 'extension', 'extension.js');
const src = await fs.readFile(extJs, 'utf8');
const patched = patchExtensionJs(src);
if (!patched.ok) throw new Error(`Patch did not fit: ${patched.missing.join(', ')}`);
await fs.writeFile(`${extJs}.orig`, src);
await fs.writeFile(extJs, patched.out);

await fs.rm(path.join(vendor, 'server'), { recursive: true, force: true });
await fs.rm(path.join(vendor, 'extensions'), { recursive: true, force: true });
await fs.mkdir(path.join(vendor, 'extensions'), { recursive: true });
await fs.rename(server, path.join(vendor, 'server'));
await fs.rename(path.join(claude, 'extension'), claudeDir);
await fs.rename(path.join(helper, 'extension'), helperDir);
await fs.rm(tmp, { recursive: true, force: true });

const final = await stamp();
writeFileSync(path.join(vendor, 'stamp.json'), JSON.stringify({ stamp: final }, null, 2));
console.log(`vendor/ built (stamp ${final})`);
