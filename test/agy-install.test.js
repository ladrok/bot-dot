// The pinned Antigravity CLI's install (lib/agy-install.js, ADR 352): downloaded, checked against its SHA-256, kept in the runtime volume.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const install = require('../lib/agy-install');
const runtime = require('../lib/agy-runtime');

const scratch = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-agy-install-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// A release archive as Google's: a tar.gz of one executable (and what else the test adds).
function archive(dir, files) {
  const src = path.join(dir, 'src');
  fs.mkdirSync(src, { recursive: true });
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(src, name), content, { mode: 0o755 });
  const out = path.join(dir, 'release.tar.gz');
  const made = spawnSync('tar', ['-czf', out, '-C', src, ...Object.keys(files)]);
  assert.equal(made.status, 0, String(made.stderr));
  const bytes = fs.readFileSync(out);
  return { bytes, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}
const serving = (bytes, status = 200) => async () => new Response(status === 200 ? bytes : null, { status });

test('the pin names the two Linux releases the server image needs', () => {
  assert.equal(runtime.VERSION, '1.5.29');
  assert.equal(runtime.asset('linux', 'x64').sha256, '617ab53be8c77ad6c496ca9d3d108f569612b82785d639c69c45b0075b263555');
  assert.equal(runtime.asset('linux', 'arm64').sha256, 'b9669b72775e0fe604ae71389b2b4fd34bf4a0dc8ed4edae7806349a677a6a20');
  assert.equal(runtime.asset('linux', 'x64').file, 'agy_cli_linux_x64.tar.gz');
  assert.equal(runtime.asset('win32', 'x64'), null);
});

test('the release is downloaded, checked, put in the runtime volume once, and kept', async (t) => {
  const dir = scratch(t);
  // Of several blocks, and not a whole number of them: the file's own bytes must come out as they went in.
  const executable = `#!/bin/sh\n${crypto.randomBytes(3000).toString('base64')}\necho agy\n`;
  const { bytes, sha256 } = archive(dir, { 'README.txt': 'not the executable', antigravity: executable, 'zzz-after': 'comes after' });
  let fetches = 0;
  const fetcher = async (...args) => { fetches++; return serving(bytes)(...args); };
  const target = await install.ensure({ dir: path.join(dir, 'runtime'), asset: { file: 'x', sha256 }, url: 'https://example.invalid/x', fetcher, version: 'test' });
  assert.equal(target, path.join(dir, 'runtime', 'test', 'antigravity'));
  assert.equal(fs.readFileSync(target, 'utf8'), executable);
  assert.ok(fs.statSync(target).mode & 0o100, 'it is an executable');
  assert.equal(fs.statSync(path.dirname(target)).mode & 0o755, 0o755, 'the bots\' users may enter the folder');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'runtime')).filter((name) => name.startsWith('.download-')), []);
  await install.ensure({ dir: path.join(dir, 'runtime'), asset: { file: 'x', sha256 }, url: 'https://example.invalid/x', fetcher, version: 'test' });
  assert.equal(fetches, 1, 'a release in place is not fetched again');
});

test('an archive that is not the pinned one is never put in place', async (t) => {
  const dir = scratch(t);
  const { bytes } = archive(dir, { antigravity: 'evil' });
  await assert.rejects(install.ensure({ dir: path.join(dir, 'runtime'), asset: { file: 'x', sha256: '0'.repeat(64) }, url: 'u', fetcher: serving(bytes), version: 'test' }), /SHA-256/);
  assert.equal(fs.existsSync(path.join(dir, 'runtime', 'test', 'antigravity')), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'runtime')), [], 'nothing of the download is left');
});

test('a failed download, and an archive without the executable, fail clearly', async (t) => {
  const dir = scratch(t);
  await assert.rejects(install.ensure({ dir: path.join(dir, 'runtime'), asset: { file: 'x', sha256: '0'.repeat(64) }, url: 'u', fetcher: serving(null, 404), version: 'test' }), /status 404/);
  const { bytes, sha256 } = archive(dir, { 'other-file': 'x' });
  await assert.rejects(install.ensure({ dir: path.join(dir, 'runtime'), asset: { file: 'x', sha256 }, url: 'u', fetcher: serving(bytes), version: 'test' }), /holds no antigravity/);
  await assert.rejects(install.ensure({ dir, platform: 'win32', arch: 'x64' }), /no release/);
});

test('a file that cannot be written fails the install, and does not end the process', async (t) => {
  const dir = scratch(t);
  const { bytes } = archive(dir, { antigravity: 'x'.repeat(2000) });
  const { Readable } = require('node:stream');
  const gunzip = require('node:zlib').createGunzip();
  Readable.from([bytes]).pipe(gunzip);
  await assert.rejects(install.extractOne(gunzip, path.join(dir, 'missing-folder', 'antigravity'), 'antigravity'), /ENOENT/);
});
