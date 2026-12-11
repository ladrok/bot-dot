// The image's Vibe is pinned in four places that must agree (#2244): the lock's input and the lock the Dockerfile
// installs, the Dockerfile's version check, and the version botdot asks the app-server for.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the Vibe version is the same in the lock, its input, the Dockerfile and the runtime', () => {
  const runtime = read('lib/vibe-runtime.js').match(/^const VERSION = '([^']+)';/m)[1];
  assert.match(read('deploy/vibe/requirements.in'), new RegExp(`^mistral-vibe==${runtime.replace(/\./g, '\\.')}$`, 'm'));
  assert.match(read('deploy/vibe/requirements.txt'), new RegExp(`^mistral-vibe==${runtime.replace(/\./g, '\\.')} \\\\$`, 'm'));
  assert.ok(read('Dockerfile').includes(`assert __version__ == '${runtime}'`), 'the Dockerfile checks another Vibe version');
});

test('the image installs the hashed lock, without the packages\' tests', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /source=deploy\/vibe\/requirements\.txt,target=\/tmp\/vibe-requirements\.txt/);
  assert.match(dockerfile, /uv pip install [^\n]*--require-hashes -r \/tmp\/vibe-requirements\.txt/);
  assert.match(dockerfile, /find \/opt\/vibe\/lib\/python3\.12\/site-packages [^\n]*-name tests[^\n]*-exec rm -rf/);
  assert.match(read('.dockerignore'), /^!deploy\/vibe\/requirements\.txt$/m);
  for (const block of read('deploy/vibe/requirements.txt').split(/\n(?=[a-z0-9])/i).filter((b) => /^[a-z0-9][\w.-]*==/i.test(b))) {
    assert.match(block, /--hash=sha256:[0-9a-f]{64}/, block.split('\n')[0]);
  }
});
