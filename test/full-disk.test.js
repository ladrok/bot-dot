// The account's disk is full (#2630): botdot stays up and starts, a run that ends is recorded with its reply, and the owner is
// told. The disk is a stand-in (fixtures/full-disk.js): every write in the data folder fails with ENOSPC.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, makeBot, heldRun, waitFor } = require('./helpers');

const TOLD = /No space left on the server\./;

async function server(t) {
  const env = { FULL_DISK: '', NODE_OPTIONS: `--require ${path.join(__dirname, 'fixtures', 'full-disk.js')}`, BOT_DOT_SAVE_AGAIN_MS: '100' };
  const flag = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'botdot-full-')), 'full');
  env.FULL_DISK = flag;
  const srv = await startServer({ env });
  t.after(async () => { fs.rmSync(path.dirname(flag), { recursive: true, force: true }); await srv.stop(); });
  const spare = path.join(srv.data, '.spare');
  return {
    srv, spare, env,
    // room: what giving up the spare makes room for, in bytes; with none there is no spare either.
    fill: (room = 0) => { if (room) fs.writeFileSync(spare, 'spare'); else fs.rmSync(spare, { force: true }); fs.writeFileSync(flag, String(room)); },
    clear: () => fs.rmSync(flag, { force: true }),
    onDisk: (id) => JSON.parse(fs.readFileSync(path.join(srv.data, 'runs', `${id}.json`), 'utf8')),
    up: async () => assert.equal((await srv.api('/bots')).status, 200, srv.log.join('').slice(-2000)),
  };
}

test('a run that ends well on a full disk is recorded in the spare\'s room, and says that the disk is full', async (t) => {
  const { srv, spare, fill, onDisk, up } = await server(t);
  const bot = await makeBot(srv, { name: 'Filler' });
  srv.reply('All tidy.');
  const { run, rec } = await heldRun(srv, bot);
  fill(200_000);
  srv.release(rec);
  const done = await srv.finished(run.id);
  assert.equal(done.status, 'success');
  assert.match(done.result, /^All tidy\.\n\n_No space left on the server\._$/);
  assert.equal(onDisk(run.id).result, done.result);
  assert.ok(!fs.existsSync(spare));
  await up();
});

test('without a spare, a run that ends well, is stopped or fails is kept until there is room, one after another', async (t) => {
  const { srv, fill, clear, onDisk, up } = await server(t);
  const bots = await Promise.all(['One', 'Two', 'Three'].map((name) => makeBot(srv, { name })));
  srv.reply('All tidy.');
  fs.writeFileSync(path.join(srv.out, 'fail-Three.txt'), 'It broke');
  const runs = [];
  for (const bot of bots) runs.push(await heldRun(srv, bot));
  fill();
  srv.release(runs[0].rec);
  assert.match((await srv.finished(runs[0].run.id)).result, /^All tidy\./);
  await up();
  assert.equal((await srv.api(`/runs/${runs[1].run.id}/stop`, { method: 'POST' })).status, 200);
  assert.equal((await srv.finished(runs[1].run.id)).status, 'stopped');
  await up();
  srv.release(runs[2].rec);
  const failed = await srv.finished(runs[2].run.id);
  assert.equal(failed.status, 'error');
  assert.match(failed.problem || failed.error, TOLD);
  await up();
  assert.ok(runs.every(({ run }) => onDisk(run.id).status === 'running'), 'none could be saved yet');
  clear();
  await waitFor(() => runs.every(({ run }) => onDisk(run.id).status !== 'running'), { what: 'the records to be saved' });
  assert.deepEqual(runs.map(({ run }) => onDisk(run.id).status), ['success', 'stopped', 'error']);
  assert.match(onDisk(runs[0].run.id).result, TOLD);
  srv.unhold();
  const next = await srv.api(`/bots/${bots[0].id}/run`, { method: 'POST', body: { prompt: 'Again' } });
  assert.equal((await srv.finished(next.data.id)).status, 'success', 'the bot is free again');
});

test('a save that matters less leaves the spare for a run, and tells the owner that there is no room', async (t) => {
  const { srv, spare, fill, up } = await server(t);
  const bot = await makeBot(srv, { name: 'Keeper' });
  const run = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Hi' } })).data;
  await srv.finished(run.id);
  fill(200_000);
  const r = await srv.api(`/bots/${bot.id}`, { method: 'PUT', body: { description: 'x' } });
  assert.equal(r.status, 507);
  assert.match(r.data.error, TOLD);
  await srv.api(`/runs/${run.id}?seen=chief`); // marks an old record
  assert.ok(fs.existsSync(spare));
  await up();
});

test('the server starts on a full disk, with its spare used too, and twice in a row', async (t) => {
  const { srv, env, fill, clear, onDisk } = await server(t);
  const bot = await makeBot(srv, { name: 'Early' });
  const { run } = await heldRun(srv, bot); // cut off by the restart: its record is written as botdot starts
  fill();
  await srv.stop();
  // Another run had asked it something, and waits for the end of its run.
  fs.writeFileSync(path.join(srv.data, 'awaits.json'), JSON.stringify([{ runId: 'asked', botId: 'gone', chainId: onDisk(run.id).chainId || run.id, askedAt: new Date().toISOString(), waiting: { [bot.id]: 'pending' }, answers: [] }]));
  for (let i = 0; i < 2; i++) {
    const again = await startServer({ dir: srv.dir, env });
    t.after(() => again.stop());
    assert.equal((await again.api('/bots')).status, 200);
    assert.equal((await again.api(`/runs/${run.id}`)).data.meta?.status ?? (await again.api(`/runs/${run.id}`)).data.status, 'interrupted');
    if (i) { clear(); await waitFor(() => onDisk(run.id).status === 'interrupted', { what: 'the record to be saved' }); }
    await again.stop();
  }
});

test("the Chief's turn goes on and ends on a full disk, and its chat is saved once there is room", async (t) => {
  const { srv, fill, clear, up } = await server(t);
  srv.hold();
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Look up sourdough' } });
  const rec = await srv.nextRun((r) => r.stdin?.includes('Look up sourdough'), "the Chief's turn");
  fill();
  const events = [];
  const emit = (ev) => { events.push(ev); fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events)); };
  const now = async () => (await srv.api(`/chief/chats/${chat.id}`)).data;
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'WebFetch', input: { url: 'https://example.com' } }] } });
  await waitFor(async () => (await now()).messages.at(-1).activity?.tool === 'WebFetch', { what: 'the tool call to be read' });
  await up();
  assert.equal((await now()).webRead, true, 'what it read still counts');
  srv.reply('Mix flour and water.');
  srv.release(rec);
  await waitFor(async () => !(await now()).busy, { what: 'the Chief to finish' });
  assert.equal((await now()).messages.at(-1).text, 'Mix flour and water.\n\n_No space left on the server._');
  await up();
  clear();
  const onDisk = () => fs.readdirSync(srv.data, { recursive: true }).filter((f) => f.endsWith(`${chat.id}.json`)).some((f) => fs.readFileSync(path.join(srv.data, f), 'utf8').includes('Mix flour'));
  await waitFor(onDisk, { timeout: 40_000, what: 'the chat to be saved' });
});
