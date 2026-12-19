// The notes of a desktop release (desktop-release.yml): how to open each system's download. The Mac's Open Anyway is
// said only when its builds are not signed with the Developer ID (#1365): desktop-release.yml's mac-sign job leaves
// `<build>.signed` beside the builds of each Mac it signed and Apple notarized (#2447).
//
// Run by desktop-release.yml in the folder of the builds:
//   node desktop/notes.js <commit>
'use strict';

const fs = require('fs');
const path = require('path');

// desktop.yml's Mac builds, by name.
const MAC_BUILDS = ['mac-apple-silicon', 'mac-intel'];

// Both, or the notes say neither is: a person does not know which of the two they downloaded is.
function macSigned(dir) {
  return MAC_BUILDS.every((name) => fs.existsSync(path.join(dir, `${name}.signed`)));
}

function notes({ sha, signed }) {
  const windows = 'Windows: in the SmartScreen warning, choose More info, then Run anyway.';
  const linux = 'Linux: install the .deb or the .rpm, or make the AppImage executable (chmod +x) and open it.';
  const built = `Built from ${sha.slice(0, 7)}.`;
  if (signed) {
    return `${built} Mac: signed and notarized by Apple, it opens as any app. The Windows build is not signed yet. ${windows} ${linux}`;
  }
  return `${built} The builds are not signed yet. ${windows} Mac: open the app once, then System Settings → Privacy & Security → Open Anyway. ${linux}`;
}

module.exports = { notes, macSigned, MAC_BUILDS };

if (require.main === module) {
  const [sha] = process.argv.slice(2);
  process.stdout.write(notes({ sha, signed: macSigned(process.cwd()) }));
}
