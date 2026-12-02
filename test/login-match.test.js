// One match for a save and for a card (#1818): the login a save of a site, a username and a type updates is the first
// of the whole store, whoever it is shared with (lib/login-match.js, used by both stores' upsert and by `replaces`).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

process.env.BOT_DOT_VAULT_KEY = crypto.randomBytes(32).toString('hex');
const { findLogin } = require('../lib/login-match');
const vaultLib = require('../lib/vault');

const E = (id, site, username, type) => ({ id, site, username, type });

test('findLogin: the first entry of the site and username, without regard to case, of whatever type', () => {
  const all = [E('a', 'x.com', 'Alice', 'api-token'), E('b', 'x.com', 'alice', 'login'), E('c', 'y.com', 'alice', 'login')];
  assert.equal(findLogin(all, { site: 'x.com', username: 'ALICE', type: 'login' }).id, 'a');
  assert.equal(findLogin(all, { site: 'x.com', username: 'alice' }).id, 'a');
  assert.equal(findLogin(all, { site: 'x.com', username: 'bob', type: 'login' }), undefined);
  assert.equal(findLogin(all, { site: 'z.com', username: 'alice' }), undefined);
});

test('findLogin: without a username a save that names a type matches only an item of that type with no username', () => {
  const all = [E('a', 'x.com', '', 'api-token'), E('b', 'x.com', '', 'other'), E('c', 'x.com', 'zed', 'other')];
  assert.equal(findLogin(all, { site: 'x.com', username: '', type: 'other' }).id, 'b');
  assert.equal(findLogin(all, { site: 'x.com', username: undefined, type: 'api-token' }).id, 'a');
  assert.equal(findLogin(all, { site: 'x.com', username: '', type: 'login' }), undefined, 'a login beside them is a new item');
  assert.equal(findLogin(all, { site: 'x.com', username: '' }).id, 'a', 'one that names no type: the first with no username');
  assert.equal(findLogin([E('t', 'x.com', '', undefined)], { site: 'x.com', username: '', type: 'login' }).id, 't', 'an item without a type is a login');
});

test('the built-in vault\'s upsert updates the entry findLogin names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-match-'));
  const v = vaultLib.create(dir);
  const first = v.add({ name: 'First', site: 'same.example', username: 'alice', password: 'p1', type: 'api-token' });
  const second = v.add({ name: 'Second', site: 'same.example', username: 'alice', password: 'p2', allowedBots: ['b'] });
  assert.equal(findLogin(v.list(), { site: 'same.example', username: 'alice', type: 'login' }).id, first.id);
  const saved = v.upsert({ name: 'Second', site: 'same.example', username: 'alice', password: 'p3', allowedBots: ['b'], type: 'login' });
  assert.equal(saved.id, first.id, 'the save lands on the first, though only the second is shared');
  assert.ok(second.id !== saved.id);
  fs.rmSync(dir, { recursive: true, force: true });
});
