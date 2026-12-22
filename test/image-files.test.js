// What the server's code serves or requires is let into botdot's image (#1742): .dockerignore is an allowlist, so a new
// top-level folder is missing from every installed botdot until it has a line there. The folders are read out of the
// code: each path made from __dirname, and each relative require, in server.js, front-door.js and lib/.
// Not seen: a path from the working folder (fs.readFileSync('x'), process.cwd()) or from __filename, and one that leaves
// its folder in a later step (path.join(LIB, '..', 'x')).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseYaml } = require('./workflow-runners');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// What a commit can hold: tracked, or new and not ignored.
const FILES = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
// lib/i18n/keys.js is a developer's command that reads the whole checkout; nothing in the server loads it.
const CODE = FILES.filter((f) => /^(?:server|front-door|lib\/.*)\.js$/.test(f) && f !== 'lib/i18n/keys.js' && fs.existsSync(path.join(ROOT, f)));
// Where a botdot run from a checkout keeps its data: never in the image.
const DATA = ['data', 'front-door-data'];

// As Docker reads it: the last line that matches the path, or a folder above it, decides.
const IGNORE = read('.dockerignore');
function leftOut(file, ignore = IGNORE) {
  const lines = ignore.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const last = lines.findLast((l) => { const glob = l.replace(/^!/, '').replace(/\/$/, ''); return path.matchesGlob(file, glob) || path.matchesGlob(file, `${glob}/**`); });
  return Boolean(last) && !last.startsWith('!');
}

// The paths a source file names, from the repository's root. '.' is the root itself, or a step this can't read: which
// folder is opened can't be told.
function pathsNamedIn(file, source) {
  const here = path.posix.dirname(file), out = [];
  for (const m of source.matchAll(/(?<opensNothing>cwd:\s*|path\.relative\()?(?:path\.(?<call>\w+)\(\s*)?\b__dirname\b(?<parts>(?:\s*,\s*(['"`])[^'"`$]*\4)*)(?<unread>\s*[+}]|\s*,\s*`[^`]*\.\.)?/g)) {
    const { opensNothing, call, parts, unread } = m.groups;
    const rel = unread || call === 'dirname' ? '.' : path.posix.join(here, ...[...parts.matchAll(/(['"`])(.*?)\1/g)].map((a) => a[2]));
    if (!(opensNothing && rel === '.')) out.push(rel);
  }
  for (const m of source.matchAll(/\b(?:require(?:\.resolve)?|import)\(\s*(['"`])(\.\.?\/[^'"`$]*)/g)) out.push(path.posix.join(here, m[2]));
  return out;
}

// What is wrong with the paths the sources name, each path once: [text].
function problems(sources, { ignore = IGNORE, files = FILES } = {}) {
  const by = new Map(), found = [];
  for (const [file, source] of sources) for (const rel of pathsNamedIn(file, source)) {
    if (rel === '.') found.push(`${file} hides a folder's name: write path.join(__dirname, …, 'folder'), so that this test sees it`);
    else if (!DATA.includes(rel.split('/')[0]) && !by.has(rel)) by.set(rel, file);
  }
  for (const [rel, file] of by) {
    const inside = files.filter((f) => f === rel || f === `${rel}.js` || f === `${rel}.json` || f.startsWith(`${rel}/`));
    // Not in the repository: put there when the image is built, as android-app/.
    for (const f of inside.length ? inside : [rel]) if (leftOut(f, ignore)) found.push(`${f}, which ${file} needs, has no line in .dockerignore`);
  }
  return found;
}

test('what the server and the front door serve and require is let into the image', () => {
  for (const f of ['server.js', 'front-door.js', 'lib/routes/drops.js']) assert.ok(CODE.includes(f), `${f} is read`);
  assert.deepEqual(CODE.filter((f) => leftOut(f)), [], 'the code itself has a line in .dockerignore');
  assert.deepEqual(problems(CODE.map((f) => [f, read(f)])), []);
});

test('a folder with no line in .dockerignore is noticed, and so is a path that hides its folder', () => {
  const files = [...FILES, 'gallery/index.html', 'gallery/room.js'];
  const ignore = `${IGNORE}\n!gallery/\n`;
  for (const [file, code] of [
    ['server.js', "path.join(__dirname, 'gallery')"],
    ['server.js', "path.resolve(__dirname, 'gallery', name)"],
    ['server.js', "require('./gallery/room')"],
    ['lib/bots.js', "path.join(__dirname, '..', 'gallery', 'index.html')"],
    ['lib/bots.js', "run({ cwd: path.join(__dirname, '..', 'gallery') })"],
    ['lib/routes/drops.js', "require('../../gallery/room.js')"],
  ]) {
    assert.match(problems([[file, code]], { files }).join(), /^gallery\/.* has no line/, code);
    assert.deepEqual(problems([[file, code]], { files, ignore }), [], `${code}, with its line`);
  }
  assert.match(problems([['server.js', "path.join(__dirname, 'made-by-ci')"]]).join(), /^made-by-ci, .* has no line/);
  for (const code of ["path.join(__dirname, '..', name)", "__dirname + '/../gallery'", '`${__dirname}/../gallery`', 'path.join(__dirname, `../gallery/${name}`)', "path.join(path.dirname(__dirname), 'gallery')", "const TOP = path.join(__dirname, '..');"]) assert.match(problems([['lib/bots.js', code]]).join(), /hides a folder/, code);
  assert.deepEqual(problems([['server.js', "run({ cwd: __dirname }); path.relative(__dirname, f); path.join(__dirname, 'data', 'x')"]]), []);
});

test('a change to .dockerignore runs the install check', () => {
  assert.ok(parseYaml(read('.github/workflows/install.yml')).on.pull_request.paths.includes('.dockerignore'));
});
