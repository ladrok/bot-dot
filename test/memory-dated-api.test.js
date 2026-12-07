// A bot's tools for saving and changing a note take `on`, `ahead` and `yearly` (ADR 289), through the real server and the
// bot's own MCP server; docs/api.md, "A bot's own memory".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { startServer, makeBot, heldRun, self } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const SAID = 'Test message'; // the run's task: a note is the owner's word with a quote found in it
const mem = async (held, body) => (await self(srv, held.token, 'memory', { quote: SAID, ...body })).data;

test('every bot is told to give a day when the owner states a thing that happens or ends on one, and how far ahead to choose', async (t) => {
  const bot = await makeBot(srv, { name: 'Told' });
  const held = await heldRun(srv, bot);
  t.after(() => { srv.release(held.rec); });
  const sys = held.rec.system;
  assert.match(sys, /When the owner states a thing that happens or ends on a day[^.]*give "on"[^.]*the day as a calendar day/);
  assert.match(sys, /"ahead"[^.]*what the owner would have to do[^.]*renew a passport: 90[^.]*a birthday: 2/);
  assert.match(sys, /"yearly"/);
  assert.match(sys, /"until" stays for a passing state/, '`until` keeps its one meaning');
});

test("a bot's remember and update_memory take a day, how far ahead and yearly, and say so in their words", async (t) => {
  const bot = await makeBot(srv, { name: 'Keeper' });
  const held = await heldRun(srv, bot);
  t.after(() => { srv.release(held.rec); });
  const tools = rpcClient(t, 'self-mcp.js', held.rec.self.env);
  const listed = (await tools.request('tools/list')).tools;
  for (const name of ['remember', 'update_memory']) {
    const p = listed.find((x) => x.name === name).inputSchema.properties;
    assert.equal(p.on.type, 'string', `${name}.on`);
    assert.match(p.on.description, name === 'remember' ? /happens or ends/i : /""/);
    assert.equal(p.ahead.type, 'integer', `${name}.ahead`);
    assert.match(p.ahead.description, /passport.*90/);
    assert.match(p.ahead.description, /birthday.*2/);
    assert.equal(p.yearly.type, 'boolean', `${name}.yearly`);
  }
  assert.match(listed.find((x) => x.name === 'remember').inputSchema.properties.until.description, /passing state/, '`until` keeps its meaning');

  const saved = await mem(held, { action: 'add', text: 'The passport expires on 14 March 2099.', scope: 'shared', on: '2099-03-14', ahead: 90 });
  assert.equal(saved.result, 'saved');
  assert.deepEqual([saved.note.on, saved.note.ahead, saved.note.yearly, saved.note.until], ['2099-03-14', 90, undefined, undefined]);
  assert.match(saved.say, /2099-03-14/, 'the answer names the day');
  const bday = await mem(held, { action: 'add', text: "Anna's birthday is 12 May.", scope: 'shared', on: '2099-05-12', ahead: 2, yearly: true });
  assert.equal(bday.note.yearly, true);

  const changed = await mem(held, { action: 'edit', id: saved.note.id, text: 'The passport expires on 15 March 2099.', on: '2099-03-15', ahead: 60 });
  assert.deepEqual([changed.result, changed.note.on, changed.note.ahead], ['saved', '2099-03-15', 60]);
  assert.match(changed.say, /2099-03-15.*60 days ahead/, 'a change tells the model the day and how far ahead the owner will be told, as a save does');
  assert.equal((await mem(held, { action: 'edit', id: saved.note.id, text: 'The passport expires on 15 March 2099.', on: '' })).note.on, undefined);

  // A note is listed with its day for the owner's chats and the apps.
  const shared = (await srv.api('/memory')).data.shared;
  assert.deepEqual([shared.find((n) => n.id === bday.note.id).on, shared.find((n) => n.id === bday.note.id).ahead, shared.find((n) => n.id === bday.note.id).yearly], ['2099-05-12', 2, true]);

  // A mistake is the bot's to read, and saves nothing.
  for (const [body, why] of [[{ on: '14 March' }, /calendar day/], [{ on: '2020-01-01' }, /past/], [{ on: '2099-01-01', ahead: 400 }, /0 to 365/], [{ ahead: 5 }, /"on"/], [{ yearly: true }, /"on"/]]) {
    const r = await mem(held, { action: 'add', text: `Refused ${JSON.stringify(body)}.`, scope: 'shared', ...body });
    assert.equal(r.ok, false, JSON.stringify(body));
    assert.match(r.error, why);
  }
  assert.equal((await srv.api('/memory')).data.shared.filter((n) => /^Refused/.test(n.text)).length, 0);
});
