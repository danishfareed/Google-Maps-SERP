/**
 * electron-builder afterSign hook — macOS ad-hoc signing.
 *
 * Runs after the signing step (which we skip via identity: null).
 * Ad-hoc signing with "-" lets macOS show "unidentified developer"
 * instead of "app is damaged" — users can right-click → Open.
 * No Apple Developer account required.
 *
 * Failures stop the build: an app with a broken signature does not start at all
 * on Apple silicon.
 */

const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  console.log(`[after-sign] Ad-hoc signing: ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log('[after-sign] Done.');
};
