// electron-builder filters every copy it makes (files and extraResources drop node_modules, *.d.ts, test folders),
// and the vendored server needs all of its files, so vendor/ is copied here, as is. Runs before the installer is built.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack({ appOutDir }) {
  const dest = path.join(appOutDir, 'resources', 'app', 'vendor');
  for (const name of ['server', 'extensions', 'stamp.json']) fs.cpSync(path.join('vendor', name), path.join(dest, name), { recursive: true });
};
