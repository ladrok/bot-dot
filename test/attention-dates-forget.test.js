// A note with a day that is forgotten, removed or reworded leaves the agenda at once, not at the next look (ADR 016, ADR 289):
// a look may not come for hours (writing first off, quiet hours, a busy botdot), and the agenda file holds the note's words.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, heldRun, self, serverDay } = require('./helpers');

let srv;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const agenda = () => { try { return fs.readFileSync(path.join(srv.data, 'agenda.json'), 'utf8'); } catch { return ''; } };
const tomorrow = () => new Date(Date.parse(`${serverDay()}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

test('a dated note that is removed or reworded leaves the agenda file now, with writing first off and no look to come', async () => {
  const bot = await makeBot(srv, { name: 'Keeper' });
  const held = await heldRun(srv, bot);
  const mem = async (body) => (await self(srv, held.token, 'memory', { quote: 'Test message', ...body })).data;
  const gone = await mem({ action: 'add', text: 'ZEBRAPASSPORT expires tomorrow.', scope: 'shared', on: tomorrow(), ahead: 3 });
  const kept = await mem({ action: 'add', text: 'QUOKKAVISA ends tomorrow.', scope: 'shared', on: tomorrow(), ahead: 3 });
  assert.equal(gone.result, 'saved');
  srv.release(held.rec);
  srv.unhold(); // the look below is a run of its own, which the stand-in must not hold
  srv.reply('NOTHING');
  assert.equal((await srv.api('/chief/look', { method: 'POST' })).data.looked, true);
  assert.match(agenda(), /ZEBRAPASSPORT/, 'the look noticed the dated note');
  assert.match(agenda(), /QUOKKAVISA/);

  // The owner turns writing first off: no look will run (and none would refresh the agenda).
  await srv.api('/settings/writing-first', { method: 'PUT', body: { perDay: 0 } });
  assert.equal((await srv.api(`/memory/notes/${gone.note.id}`, { method: 'DELETE' })).status, 200);
  assert.doesNotMatch(agenda(), /ZEBRAPASSPORT/, 'a removed note takes its words with it at once');
  assert.match(agenda(), /QUOKKAVISA/, 'a note that stays keeps its item');

  assert.equal((await srv.api(`/memory/notes/${kept.note.id}`, { method: 'PUT', body: { text: 'QUOKKAVISA now ends the day after.' } })).status, 200);
  assert.doesNotMatch(agenda(), /QUOKKAVISA ends tomorrow/, 'a reworded note does not leave its old words behind');
  assert.match(agenda(), /QUOKKAVISA now ends the day after/);
});

test('a date item whose note is gone while botdot was stopped leaves the agenda file at start, with no look', async () => {
  // A forget that began before a stop is finished at the next start, and a note can leave in other ways while botdot is down:
  // nothing tells the agenda then, so the start itself takes stock of the dates.
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'botdot-test-agenda-'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const item = (kind, text) => ({ firstAt: '2026-12-05T10:00:00.000Z', kind, weight: 1, text, closedAt: null });
  fs.writeFileSync(path.join(dir, 'data', 'agenda.json'), JSON.stringify({ items: { 'date:gone:2099-01-01': item('date', 'A date in the owner\'s notes [gone]: NARWHALPASSPORT'), 'card:k': item('card', 'A card waits: KEPTCARD') } }));
  const s = await startServer({ dir, env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  try {
    const text = fs.readFileSync(path.join(s.data, 'agenda.json'), 'utf8');
    assert.doesNotMatch(text, /NARWHALPASSPORT/, 'the words of a note that is no more are not kept');
    assert.match(text, /KEPTCARD/, 'what is not a date is left alone');
  } finally { await s.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
