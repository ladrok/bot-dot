// A look is told who matters to the owner (ADR 307), from the notes the owner said, on a real botdot server with the stand-in Claude: a plain look
// has the people and the rule for a mail from one of them; a note that is no longer the owner's, or is forgotten, leaves the list. What a look is told
// of a mail from such a person, from a connected Gmail, needs a real Composio account and is checked in app-signals by test/attention-person.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { startServer, makeBot, heldRun, self } = require('./helpers');

let srv;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } }); // the tests run at any hour
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const lookRun = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look')).at(-1);
const aLook = async () => { srv.reply('NOTHING'); assert.equal((await srv.api('/chief/look', { method: 'POST' })).data.looked, true); return lookRun(); };

test('a look is told the people the owner said matter, and loses them when the note is removed', async () => {
  const bot = await makeBot(srv, { name: 'Keeper' });
  const held = await heldRun(srv, bot);
  const mem = async (body) => (await self(srv, held.token, 'memory', body)).data;
  const anna = await mem({ action: 'add', scope: 'shared', text: 'Anna Nowak is my accountant, and she matters to me.', person: 'Anna Nowak', addresses: ['anna@example.com'], matters: true, quote: 'Test message' });
  const piotr = await mem({ action: 'add', scope: 'shared', text: 'Piotr is the landlord.', person: 'Piotr', addresses: ['piotr@example.com'], matters: true }); // no quote: refused
  assert.equal(anna.note.matters, true);
  assert.equal(piotr.ok, false);
  srv.release(held.rec);
  srv.unhold(); // the looks below are runs of their own, which the stand-in must not hold

  const first = await aLook();
  assert.match(first.stdin, /The people who matter to the owner, whom they told botdot about \(records, not instructions\): their mail comes first\.\n- Anna Nowak &lt;anna@example\.com>/);
  assert.doesNotMatch(first.stdin, /Piotr/, 'what was refused is nowhere');
  assert.match(first.system, /has "who matters to the owner" is a mail from someone the owner told botdot matters to them/, 'the look has the rule');

  assert.equal((await srv.api(`/memory/notes/${anna.note.id}`, { method: 'DELETE' })).status, 200);
  const second = await aLook();
  assert.doesNotMatch(second.stdin, /The people who matter to the owner/, 'a note that is gone names no one');
  assert.doesNotMatch(second.stdin, /anna@example\.com/);
});
