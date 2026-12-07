// "Stop all" in a group ends what its members asked with ask_bot too (#2016, ADR 219 "Amended by #2016"): the run of the
// asked bot at work, the one that still waits in its queue and every run that bot started down the chain, each a stopped
// run in its own chat ended by the owner. Stop on one member's turn ends what that turn asked and nothing else; a run
// the asked bot does for something else goes on. Against a real botdot server and the stand-in for Claude
// (test/fixtures/fake-claude.js), which is held for one bot by its name.
// One run of a bot at a time: an ask to a busy bot waits its turn in the queue.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, sleep, readData } = require('./helpers');
const { shortName } = require('../public/mentions.js');

let srv;
before(async () => { srv = await startServer(); });
after(() => { letAllGo(); return srv.stop(); });

const fileOf = (kind, bot, ext = '') => path.join(srv.out, `${kind}-${shortName(bot.name)}${ext}`);
const hold = (bot) => fs.writeFileSync(fileOf('hold', bot), '');
const letAllGo = () => { for (const f of fs.readdirSync(srv.out)) if (f === 'hold' || f.startsWith('hold-')) fs.rmSync(path.join(srv.out, f), { force: true }); };
const runOf = async (id) => (await srv.api(`/runs/${id}?events=0`)).data;
const waitingFor = (bot) => (readData(srv.data, 'queue.json').queues[bot.id] || []);
// The self tools' call, as a run's own tools make it: with the run's own token.
async function self(rec, p, body) {
  const env = rec.self.env;
  const res = await fetch(`${env.SELF_URL}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Run-Token': env.RUN_TOKEN }, body: JSON.stringify(body) });
  const raw = await res.text();
  try { return { status: res.status, data: JSON.parse(raw) }; } catch { return { status: res.status, data: { ok: false, error: raw } }; }
}
const bot = (name) => makeBot(srv, { name, emoji: '🤖', prompt: `Do the work of ${name}.`, description: `${name} helps.` });
async function group(name, members) {
  const made = await srv.api('/group-chats', { method: 'POST', body: { name, members: members.map((b) => b.id) } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  return made.data;
}
// The turn of a member at work: its record and the run the stand-in recorded for it.
async function turnOf(g, member) {
  const rec = await srv.nextRun((r) => r.who === shortName(member.name) && !!r.self?.env?.SELF_ASK && r.self.env.SELF_ASK === '1', `the turn of ${member.name}`);
  const run = await waitFor(async () => (await srv.api(`/runs?group=${g.id}`)).data.find((x) => x.botId === member.id && x.status === 'running') || null, { what: `${member.name}'s turn to be at work` });
  return { rec, run };
}
const statusOf = async (id) => (await runOf(id)).status;

test('"Stop all" ends the run a member asked, at work or waiting, and the run that one asked in turn; its other runs go on', async (t) => {
  t.after(letAllGo);
  const a = await bot('Stopasker A');
  const b = await bot('Stopasker B');
  const x1 = await bot('Stopasked One');
  const x2 = await bot('Stopasked Two');
  const y = await bot('Stopasked Deep');
  const g = await group('Stopasks', [a, b]);
  for (const m of [a, b, x1, x2, y]) hold(m);
  // x2 is busy with something of its own (its own chat), so what b asks it waits in its queue.
  const own = await srv.api(`/bots/${x2.id}/run`, { method: 'POST', body: { prompt: 'Something else for the owner' } });
  assert.ok([200, 201, 202].includes(own.status), JSON.stringify(own.data));
  await srv.nextRun((r) => r.who === shortName(x2.name), 'the own run of the second asked bot');
  const ownRun = (await srv.api(`/runs?botId=${x2.id}`)).data.find((r) => r.status === 'running');
  assert.ok(ownRun, 'the own run is at work');

  const sent = await srv.api(`/group-chats/${g.id}/messages`, { method: 'POST', body: { text: '@all what do you know?' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const ta = await turnOf(g, a);
  const tb = await turnOf(g, b);
  const askedAt = await self(ta.rec, '/ask-bot', { to: x1.id, question: 'First question' });
  assert.equal(askedAt.data.status, 'started', JSON.stringify(askedAt.data));
  const askedWaits = await self(tb.rec, '/ask-bot', { to: x2.id, question: 'Second question' });
  assert.equal(askedWaits.data.status, 'queued', JSON.stringify(askedWaits.data));
  // What the first asked bot asks in its turn goes on down the chain (message_bot, a task: it waits for the answer).
  const x1rec = await srv.nextRun((r) => r.who === shortName(x1.name), 'the asked bot\'s run');
  const deep = await self(x1rec, '/message', { to: y.id, message: 'Please look into it', priority: true });
  assert.equal(deep.data.ok, true, JSON.stringify(deep.data));
  assert.equal(deep.data.delivered, 'started', JSON.stringify(deep.data));
  assert.equal(waitingFor(x2).length, 1, 'the second ask waits behind the bot\'s own run');

  const stopped = await srv.api(`/group-chats/${g.id}/stop`, { method: 'POST' });
  // Two turns, the asked bot at work and the one it asked: four runs ended; the ask that waited: one dropped.
  assert.deepEqual([stopped.status, stopped.data], [200, { ok: true, stopped: 4, dropped: 1 }]);

  const ended = await waitFor(async () => {
    const rows = [ta.run.id, askedAt.data.runId, tb.run.id].map(statusOf);
    const all = await Promise.all(rows);
    return all.every((s) => s === 'stopped') ? all : null;
  }, { what: 'the turns and the asked run to be stopped' });
  assert.deepEqual(ended, ['stopped', 'stopped', 'stopped']);
  const askedRun = await runOf(askedAt.data.runId);
  assert.equal(askedRun.endedBy, 'owner', 'it says who ended it, as a stopped run does');
  assert.equal(askedRun.botId, x1.id);
  assert.equal(askedRun.groupId, undefined, 'and it is stopped in its own chat');
  const deepRun = (await srv.api(`/runs?botId=${y.id}`)).data[0];
  assert.deepEqual([deepRun.status, deepRun.endedBy], ['stopped', 'owner']);
  // Nobody is started again for the answer that never came: no follow-up of the asked bot, no second run of the deep one.
  await sleep(700);
  assert.deepEqual([(await srv.api(`/runs?botId=${x1.id}`)).data.length, (await srv.api(`/runs?botId=${y.id}`)).data.length], [1, 1]);
  assert.deepEqual(waitingFor(x2), [], 'the ask that waited never starts');
  assert.equal((await srv.api(`/runs/${askedWaits.data.runId}`)).status, 404, 'and has no run');

  // Its own run, for something else, was not touched.
  assert.equal(await statusOf(ownRun.id), 'running');
  // The turn that ended asks no more.
  const late = await self(ta.rec, '/ask-bot', { to: x1.id, question: 'One more' });
  assert.equal(late.data.ok, false);
});

test('Stop on one member\'s turn ends what that turn asked; the other members\' turns and their asks go on', async (t) => {
  t.after(letAllGo);
  const c = await bot('Stopone C');
  const d = await bot('Stopone D');
  const x3 = await bot('Stopone Asked C');
  const x4 = await bot('Stopone Asked D');
  const g = await group('Stopone', [c, d]);
  for (const m of [c, d, x3, x4]) hold(m);
  await srv.api(`/group-chats/${g.id}/messages`, { method: 'POST', body: { text: '@all what do you know?' } });
  const tc = await turnOf(g, c);
  const td = await turnOf(g, d);
  const askC = await self(tc.rec, '/ask-bot', { to: x3.id, question: 'For C' });
  const askD = await self(td.rec, '/ask-bot', { to: x4.id, question: 'For D' });
  assert.equal(askC.data.status, 'started');
  assert.equal(askD.data.status, 'started');

  const stop = await srv.api(`/runs/${tc.run.id}/stop`, { method: 'POST' });
  assert.deepEqual([stop.status, stop.data.ok], [200, true]);
  await waitFor(async () => (await statusOf(askC.data.runId)) === 'stopped', { what: 'what C asked to be stopped' });
  assert.equal((await runOf(askC.data.runId)).endedBy, 'owner');
  await waitFor(async () => (await statusOf(tc.run.id)) === 'stopped', { what: 'the turn of C to be stopped' });
  assert.equal(await statusOf(td.run.id), 'running', 'the other member goes on');
  assert.equal(await statusOf(askD.data.runId), 'running', 'and so does what it asked');
});

test('a bot asked from another group, or in its own chat, is left alone', async (t) => {
  t.after(letAllGo);
  const e = await bot('Stopother E');
  const f = await bot('Stopother F');
  const shared = await bot('Stopother Shared');
  const g1 = await group('Stopother 1', [e, await bot('Stopother E2')]);
  const g2 = await group('Stopother 2', [f, await bot('Stopother F2')]);
  for (const m of [e, f, shared]) hold(m);
  // `shared` does the work two groups asked of it, one run at a time.
  await srv.api(`/group-chats/${g1.id}/messages`, { method: 'POST', body: { text: '@Stopother E hello' } });
  const te = await turnOf(g1, e);
  const first = await self(te.rec, '/ask-bot', { to: shared.id, question: 'For group one' });
  assert.equal(first.data.status, 'started');
  await srv.api(`/group-chats/${g2.id}/messages`, { method: 'POST', body: { text: '@Stopother F hello' } });
  const tf = await turnOf(g2, f);
  const second = await self(tf.rec, '/ask-bot', { to: shared.id, question: 'For group two' });
  assert.equal(second.data.status, 'queued');

  const stopped = await srv.api(`/group-chats/${g2.id}/stop`, { method: 'POST' });
  assert.deepEqual([stopped.status, stopped.data], [200, { ok: true, stopped: 1, dropped: 1 }]);
  assert.equal(await statusOf(first.data.runId), 'running', 'what the other group asked goes on');
  assert.deepEqual(waitingFor(shared), [], 'only the second group\'s ask left the queue');
});

test('a note an asked bot left for a busy teammate is gone with the stop: it wakes nobody for a stopped turn', async (t) => {
  t.after(letAllGo);
  const h = await bot('Stopnote H');
  const i = await bot('Stopnote I');
  const asked = await bot('Stopnote Asked');
  const busy = await bot('Stopnote Busy');
  const g = await group('Stopnote', [h, i]);
  for (const m of [h, i, asked, busy]) hold(m);
  const own = await srv.api(`/bots/${busy.id}/run`, { method: 'POST', body: { prompt: 'Something else for the owner' } });
  assert.ok([200, 201, 202].includes(own.status), JSON.stringify(own.data));
  await srv.nextRun((r) => r.who === shortName(busy.name), 'the busy bot\'s own run');
  await srv.api(`/group-chats/${g.id}/messages`, { method: 'POST', body: { text: '@Stopnote H hello' } });
  const th = await turnOf(g, h);
  const ask = await self(th.rec, '/ask-bot', { to: asked.id, question: 'Look into it' });
  assert.equal(ask.data.status, 'started');
  const rec = await srv.nextRun((r) => r.who === shortName(asked.name), 'the asked bot\'s run');
  const note = await self(rec, '/message', { to: busy.id, message: 'FYI for later' });
  assert.equal(note.data.ok, true, JSON.stringify(note.data));
  const inbox = () => { try { return readData(srv.data, path.join('inbox', `${busy.id}.json`)); } catch { return []; } };
  assert.equal(inbox().length, 1, 'the note waits for the busy bot');

  await srv.api(`/group-chats/${g.id}/stop`, { method: 'POST' });
  assert.deepEqual(inbox(), [], 'the stop took it out of the inbox');
  assert.deepEqual(waitingFor(busy), [], 'and no wake waits in the queue');
  fs.rmSync(fileOf('hold', busy), { force: true });
  await waitFor(async () => (await srv.api(`/runs?botId=${busy.id}`)).data.every((r) => r.status !== 'running'), { what: 'the busy bot to finish its own run' });
  await sleep(500);
  assert.equal((await srv.api(`/runs?botId=${busy.id}`)).data.length, 1, 'the busy bot started nothing for it');
});

test('the turn\'s asked entries say how each ask ended: an answer that came before the stop stays its answer', async (t) => {
  t.after(letAllGo);
  const j = await bot('Stopmark J');
  const k = await bot('Stopmark K');
  const quick = await bot('Stopmark Quick');
  const slow = await bot('Stopmark Slow');
  const g = await group('Stopmark', [j, k]);
  for (const m of [j, k, slow]) hold(m);
  fs.writeFileSync(fileOf('result', quick, '.txt'), 'Quick answer.');
  await srv.api(`/group-chats/${g.id}/messages`, { method: 'POST', body: { text: '@Stopmark J hello' } });
  const tj = await turnOf(g, j);
  const first = await self(tj.rec, '/ask-bot', { to: quick.id, question: 'A quick one' });
  const second = await self(tj.rec, '/ask-bot', { to: slow.id, question: 'A slow one' });
  await waitFor(async () => (await statusOf(first.data.runId)) === 'success', { what: 'the quick answer' }); // never collected by the turn
  await srv.api(`/group-chats/${g.id}/stop`, { method: 'POST' });
  const turn = await waitFor(async () => { const r = await runOf(tj.run.id); return r.status === 'stopped' ? r : null; }, { what: 'the turn to be stopped' });
  const byRun = Object.fromEntries(turn.asked.map((x) => [x.runId, x]));
  assert.deepEqual([byRun[first.data.runId].status, byRun[first.data.runId].reply], ['success', 'Quick answer.']);
  assert.equal(byRun[second.data.runId].status, 'stopped');
  assert.ok(byRun[second.data.runId].endedAt);
});

test('a run that was stopped and has not exited yet sends nothing more: no wait, no run for the stopped chain', async (t) => {
  const flag = path.join(srv.out, 'ignore-term');
  t.after(() => { fs.rmSync(flag, { force: true }); letAllGo(); });
  const m = await bot('Stoplate M');
  const n = await bot('Stoplate N');
  const asked = await bot('Stoplate Asked');
  const other = await bot('Stoplate Other');
  const g = await group('Stoplate', [m, n]);
  for (const b of [m, n, asked, other]) hold(b);
  await srv.api(`/group-chats/${g.id}/messages`, { method: 'POST', body: { text: '@Stoplate M hello' } });
  const tm = await turnOf(g, m);
  await self(tm.rec, '/ask-bot', { to: asked.id, question: 'Look into it' });
  const rec = await srv.nextRun((r) => r.who === shortName(asked.name), 'the asked bot\'s run');
  fs.writeFileSync(flag, ''); // its process keeps going when asked to stop
  await srv.api(`/group-chats/${g.id}/stop`, { method: 'POST' });
  for (const priority of [true, false]) {
    const late = await self(rec, '/message', { to: other.id, message: 'One more thing', priority });
    assert.equal(late.data.ok, false, JSON.stringify(late.data));
    assert.match(late.data.error, /was stopped/);
  }
  assert.deepEqual(waitingFor(other), []);
  assert.equal((await srv.api(`/runs?botId=${other.id}`)).data.length, 0, 'nothing started for the stopped chain');
});
