// An app's saved data (ADR 353): per interactive page, in botdot's own data folder, JSON of at most 256 KB, kept across
// versions and removed with the page's bot. The store alone; the routes and the Board's card have their own tests.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const appData = require('../lib/app-data');

const scratch = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-appdata-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('a page has no data until its app saves some; what is saved comes back as it was, with a revision and a time', (t) => {
  const store = appData.create(scratch(t));
  assert.equal(store.get('ops', 'groceries'), null);
  const saved = store.set('ops', 'groceries', { items: [{ text: 'milk', done: false }], n: 1 });
  assert.match(saved.rev, /^[0-9a-f]{12}$/);
  assert.ok(Date.parse(saved.at));
  const got = store.get('ops', 'groceries');
  assert.deepEqual(got.data, { items: [{ text: 'milk', done: false }], n: 1 });
  assert.equal(got.rev, saved.rev);
  assert.equal(store.get('ops', 'errands'), null, 'per page');
  assert.equal(store.get('other', 'groceries'), null, 'per bot');
  assert.equal(store.revOf('ops', 'groceries'), saved.rev);
  assert.equal(store.revOf('ops', 'errands'), null);
});

test('any JSON value is data: an array, a string, a number; the same data has the same revision, other data another', (t) => {
  const store = appData.create(scratch(t));
  for (const v of [[1, 2], 'hello', 42, false, { a: null }]) assert.deepEqual(store.set('ops', 'p', v) && store.get('ops', 'p').data, v);
  const a = store.set('ops', 'p', { x: 1 }).rev;
  assert.equal(store.set('ops', 'p', { x: 1 }).rev, a);
  assert.notEqual(store.set('ops', 'p', { x: 2 }).rev, a);
});

test('at most 256 KB of JSON, and nothing that is not JSON', (t) => {
  const store = appData.create(scratch(t));
  assert.equal(appData.MAX_BYTES, 256 * 1024);
  store.set('ops', 'p', { keep: 1 });
  const big = 'x'.repeat(appData.MAX_BYTES);
  assert.throws(() => store.set('ops', 'p', { big }), (e) => e.status === 413 && /at most 256 KB/.test(e.message));
  assert.throws(() => store.set('ops', 'p', undefined), (e) => e.status === 400 && /JSON/.test(e.message));
  assert.throws(() => store.set('ops', 'p', () => 1), (e) => e.status === 400);
  const cycle = {}; cycle.self = cycle;
  assert.throws(() => store.set('ops', 'p', cycle), (e) => e.status === 400);
  assert.throws(() => store.set('ops', 'p', Symbol('x')), (e) => e.status === 400);
  assert.deepEqual(store.get('ops', 'p').data, { keep: 1 }, 'a refused save leaves what was there');
  assert.doesNotThrow(() => store.set('ops', 'p', 'y'.repeat(appData.MAX_BYTES - 2)), 'just under the limit, quotes counted');
});

test('null clears: the app that saves nothing has no data', (t) => {
  const store = appData.create(scratch(t));
  store.set('ops', 'p', { a: 1 });
  const cleared = store.set('ops', 'p', null);
  assert.equal(store.get('ops', 'p'), null);
  assert.equal(cleared.rev, null);
});

test('reset removes one page\'s data; forgetting a bot removes all of its pages\' data and no other bot\'s', (t) => {
  const dir = scratch(t);
  const store = appData.create(dir);
  store.set('ops', 'a', 1); store.set('ops', 'b', 2); store.set('writer', 'a', 3);
  assert.equal(store.reset('ops', 'a'), true);
  assert.equal(store.reset('ops', 'a'), false, 'nothing to reset twice');
  assert.equal(store.get('ops', 'a'), null);
  assert.equal(store.get('ops', 'b').data, 2);
  store.forgetBot('ops');
  assert.equal(store.get('ops', 'b'), null);
  assert.equal(store.get('writer', 'a').data, 3);
  assert.ok(fs.existsSync(path.join(dir, 'app-data')), 'in its own folder of the data folder, which no bot writes');
});

test('a name that is not a bot id or a page slug reaches no file outside the folder', (t) => {
  const dir = scratch(t);
  const store = appData.create(dir);
  for (const [b, s] of [['..', 'x'], ['ops', '../x'], ['ops/x', 'y'], ['ops', ''], ['', 'x'], ['ops', 'a.b'], ['ops', 'A B']]) {
    assert.equal(store.get(b, s), null, `${b}/${s}`);
    assert.throws(() => store.set(b, s, 1), (e) => e.status === 404);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'x')));
});

test('a damaged file is no data, not an error', (t) => {
  const dir = scratch(t);
  const store = appData.create(dir);
  store.set('ops', 'p', { a: 1 });
  fs.writeFileSync(path.join(dir, 'app-data', 'ops', 'p.json'), '{ not json');
  assert.equal(store.get('ops', 'p'), null);
  assert.equal(store.revOf('ops', 'p'), null);
});

test('a new version of the page keeps its data, and a rolled-back one too; the bot going takes it', (t) => {
  const dir = scratch(t);
  const pages = require('../lib/pages').create(dir);
  const files = (n) => [{ path: 'index.html', data: Buffer.from(`<h1>v${n}</h1>`) }];
  pages.publish('ops', { title: 'Groceries', files: files(1) });
  pages.appData.set('ops', 'groceries', { items: ['milk'] });
  pages.publish('ops', { page: 'groceries', files: files(2) });
  assert.deepEqual(pages.appData.get('ops', 'groceries').data, { items: ['milk'] }, 'not per version');
  pages.setCurrent('ops', 'groceries', 1);
  assert.deepEqual(pages.appData.get('ops', 'groceries').data, { items: ['milk'] });
  pages.forgetBot('ops');
  assert.equal(pages.appData.get('ops', 'groceries'), null);
});
