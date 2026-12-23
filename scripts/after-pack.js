/**
 * electron-builder afterPack hook: both database libraries come with a binary
 * for every platform, more than 100 MB together. Keep the ones this build runs
 * on, and stop the build if one is missing.
 */

const fs = require('fs');
const path = require('path');

/** Names from https://www.prisma.io/docs/orm/reference/prisma-schema-reference#binarytargets-options */
function wantedEngine(platform, arch) {
  if (platform === 'darwin') return arch === 'arm64' ? 'darwin-arm64' : 'darwin';
  if (platform === 'win32') return 'windows';
  // server.ts tells Prisma to use this one on every Linux distribution.
  return 'debian-openssl-3.0.x';
}

function keepOnly(name, dir, isBinary, isWanted) {
  const binaries = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(isBinary);
  const wanted = binaries.filter(isWanted);
  if (wanted.length !== 1) {
    throw new Error(`Expected one ${name} binary for this platform in ${dir}, found ${wanted.length}`);
  }
  for (const file of binaries) if (file !== wanted[0]) fs.rmSync(path.join(dir, file));
  console.log(`[after-pack] ${name}: kept ${wanted[0]}, removed ${binaries.length - 1} others`);
}

exports.default = async function afterPack(context) {
  const { Arch } = require('electron-builder');
  const platform = context.electronPlatformName;
  const arch = Arch[context.arch];
  const resources = context.packager.getResourcesDir(context.appOutDir);

  keepOnly('Prisma', path.join(resources, 'standalone/node_modules/.prisma/client'),
    (file) => /^(lib)?query_engine-.*\.node$/.test(file),
    (file) => file.replace(/^(lib)?query_engine-/, '').startsWith(`${wantedEngine(platform, arch)}.`));
  keepOnly('better-sqlite3', path.join(resources, 'app.asar.unpacked/node_modules/better-sqlite3/prebuilds'),
    (file) => file.endsWith('.node'),
    (file) => file === `${platform}-${arch}.node`);
};
