// electron-builder filters every copy it makes (files and extraResources drop node_modules, *.d.ts, test folders),
// and the vendored server needs all of its files, so vendor/ is copied here, as is, except the files a run of the editor
// in development wrote into vendor/extensions (checkPackage.mjs, isRunTimeFile). Runs before the installer is built.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack({ appOutDir }) {
  const { isRunTimeFile } = await import('./checkPackage.mjs');
  const dest = path.join(appOutDir, 'resources', 'app', 'vendor');
  for (const name of ['server', 'stamp.json']) fs.cpSync(path.join('vendor', name), path.join(dest, name), { recursive: true });
  const src = path.join('vendor', 'extensions');
  const filter = (f) => !isRunTimeFile(path.relative(src, f).split(path.sep).join('/'));
  fs.cpSync(src, path.join(dest, 'extensions'), { recursive: true, filter });
};
