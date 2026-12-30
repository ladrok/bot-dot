// A new version the machine doesn't run yet (#2668): what the front door tells the admin's account and when
// (lib/front-door/new-version.js), and how the account says it (lib/new-version.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, waitFor } = require('./helpers');
const { look, took } = require('../lib/front-door/new-version');

const HOUR = 3600_000, DAY = 24 * HOUR;
const NOON = Date.parse('2026-11-05T12:00:00Z'), NIGHT = Date.parse('2026-11-05T23:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const status = (version, newest, more = {}) => ({ version, newest: newest && { version: newest, at: iso(NOON) }, asked: false, update: null, ...more });
const SAY = 'A new version of botdot is available. To update this server, open Admin → Update on the web.';

// The front door over time: each look as front-door.js makes it, with an account that answers or not.
function door() {
  let kept = null;
  const told = [];
  return {
    told,
    kept: () => kept,
    look(st, now, { answers = true } = {}) {
      const r = look(kept && JSON.parse(JSON.stringify(kept)), st, now);
      kept = r.state;
      if (!r.tell) return null;
      told.push(r.tell);
      if (answers) kept = took(kept, r.tell, now);
      return r.tell;
    },
  };
}

test('front door: told at the first look behind, then no sooner than 7 days later, whatever is released meanwhile', () => {
  const d = door();
  assert.equal(d.look(status('aaaaaaa', 'aaaaaaa'), NOON), null);
  assert.deepEqual(d.look(status('aaaaaaa', 'bbbbbbb'), NOON), { available: true, since: iso(NOON) });
  assert.equal(d.look(status('aaaaaaa', 'bbbbbbb'), NOON + HOUR), null);
  assert.equal(d.look(status('aaaaaaa', 'ccccccc'), NOON + DAY), null, 'a newer release');
  assert.equal(d.look(status('aaaaaaa', 'ccccccc'), NOON + 7 * DAY - 1), null);
  assert.deepEqual(d.look(status('aaaaaaa', 'ccccccc'), NOON + 7 * DAY), { available: true, since: iso(NOON) }, 'since the first of them');
});

test('front door: an update ends it, and the 7 days hold across it while the days behind count anew', () => {
  const d = door();
  d.look(status('aaaaaaa', 'bbbbbbb'), NOON);
  assert.deepEqual(d.look(status('bbbbbbb', 'bbbbbbb'), NOON + DAY), { available: false });
  assert.equal(d.look(status('bbbbbbb', 'bbbbbbb'), NOON + DAY + HOUR), null, 'said once');
  assert.equal(d.look(status('bbbbbbb', 'ccccccc'), NOON + 2 * DAY), null, 'within the 7 days');
  assert.deepEqual(d.look(status('bbbbbbb', 'ccccccc'), NOON + 7 * DAY), { available: true, since: iso(NOON + 2 * DAY) });
  // Updated to a version that is behind already.
  assert.deepEqual(d.look(status('ccccccc', 'ddddddd'), NOON + 8 * DAY), { available: false });
  assert.equal(d.kept().since, iso(NOON + 8 * DAY));
});

test('front door: nothing new is said while an update is asked for or runs, and one that waits is dropped', () => {
  for (const busy of [{ asked: true }, { update: { state: 'updating' } }]) {
    const d = door();
    assert.equal(d.look(status('aaaaaaa', 'bbbbbbb', busy), NOON), null);
    assert.deepEqual(d.look(status('aaaaaaa', 'bbbbbbb'), NOON + HOUR), { available: true, since: iso(NOON) });
    assert.deepEqual(d.look(status('aaaaaaa', 'bbbbbbb', busy), NOON + 2 * HOUR), { available: false });
    assert.equal(d.look(status('aaaaaaa', 'bbbbbbb', busy), NOON + 3 * HOUR), null);
  }
});

test('front door: a call that failed is made again, also the one that says there is none', () => {
  const d = door(), behind = status('aaaaaaa', 'bbbbbbb'), current = status('bbbbbbb', 'bbbbbbb');
  d.look(behind, NOON, { answers: false });
  assert.equal(d.kept().toldAt, null);
  d.look(behind, NOON + HOUR, { answers: false });
  // The account may have taken it though its answer was lost: it is told that there is none.
  d.look(current, NOON + 2 * HOUR, { answers: false });
  d.look(current, NOON + 3 * HOUR);
  assert.deepEqual(d.told.map((t) => t.available), [true, true, false, false]);
  assert.equal(d.look(current, NOON + 4 * HOUR), null);
});

test('front door: a drop that failed is made again when the machine was updated to a version that is behind too', () => {
  const d = door(), next = status('bbbbbbb', 'ccccccc');
  d.look(status('aaaaaaa', 'bbbbbbb'), NIGHT);
  assert.deepEqual(d.look(next, NIGHT + HOUR, { answers: false }), { available: false });
  assert.deepEqual(d.look(next, NIGHT + 2 * HOUR), { available: false });
  assert.equal(d.look(next, NIGHT + 3 * HOUR), null);
});

test('front door: images built on the machine, or a version not known, are never behind', () => {
  const d = door();
  assert.equal(d.look(status('aaaaaaa', null), NOON), null);
  assert.equal(d.look(status(null, 'bbbbbbb'), NOON), null);
  assert.deepEqual(d.told, []);
});

function account(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-version-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const posted = [];
  let at = NOON;
  const start = () => require('../lib/new-version').create({ dataDir, post: (m) => posted.push(m), quietHours: () => ({ start: 22, end: 7, timeZone: 'UTC' }), now: () => at });
  return { start, posted, set: (ms) => { at = ms; } };
}

test('account: says it at once, a retry says it no second time, and a later one says for how many days', (t) => {
  const a = account(t), since = iso(NOON);
  a.start().tell({ available: true, since });
  a.set(NOON + HOUR);
  a.start().tell({ available: true, since }); // the front door never got our answer
  a.start().check();
  assert.deepEqual(a.posted, [SAY]);
  a.set(NOON + 7 * DAY);
  a.start().check();
  assert.equal(a.posted.length, 2);
  assert.equal(a.posted[1], 'A new version of botdot has been available for 7 days. To update this server, open Admin → Update on the web.');
});

test('account: waits through quiet hours and a restart, and is dropped when the machine is updated meanwhile', (t) => {
  const a = account(t), since = iso(NIGHT);
  a.set(NIGHT);
  a.start().tell({ available: true, since });
  assert.deepEqual(a.posted, []);
  a.set(NIGHT + 9 * HOUR);
  a.start().check();
  a.start().check();
  assert.deepEqual(a.posted, [SAY]);

  const b = account(t);
  b.set(NIGHT);
  b.start().tell({ available: true, since });
  b.start().tell({ available: false });
  b.set(NIGHT + 9 * HOUR);
  b.start().check();
  assert.deepEqual(b.posted, []);
});

test('the route is the front door\'s alone, and the Chief says it in a chat', async (t) => {
  const a = await startServer();
  t.after(() => a.stop());
  await a.api('/settings', { method: 'PUT', body: { quietHours: { start: 0, end: 0, timeZone: 'UTC' } } }); // no quiet hours
  const room = { 'x-botdot-room': '1' };
  const body = { available: true, since: iso(Date.now()) };
  assert.equal((await a.api('/update/available', { method: 'POST', body })).status, 403, 'not the owner');
  assert.equal((await a.api('/update/available', { headers: room })).status, 405);
  for (const bad of [{}, { available: 'yes' }, { available: true }, { available: true, since: 'soon' }]) assert.equal((await a.api('/update/available', { method: 'POST', headers: room, body: bad })).status, 400, JSON.stringify(bad));
  assert.equal((await a.api('/update/available', { method: 'POST', headers: room, body })).status, 200);
  await waitFor(async () => {
    for (const c of (await a.api('/chief')).data.chats || []) {
      if (((await a.api(`/chief/chats/${c.id}`)).data.messages || []).some((m) => m.text === SAY)) return true;
    }
    return false;
  }, { what: "the Chief's message" });
});
