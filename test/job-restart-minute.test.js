// botdot restarts in the minute in which a repeating job started, as the night update does (#2634): the job is not started
// again. A run the restart cut off carries on, once, and what else is due in that minute still runs.
process.env.BOT_DOT_RESTART_CARRY_ON = 'on';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, restartServer, readData, setJobs, makeBot, waitFor, sleep } = require('./helpers');

const runsOf = async (srv, bot) => (await srv.api(`/runs?botId=${bot.id}`)).data;
const ended = (srv, bot, n) => waitFor(async () => { const r = await runsOf(srv, bot); return r.length === n && r.every((x) => x.status !== 'running') ? r : null; }, { what: `${n} ended runs` });
const addJob = async (srv, bot, fields) => {
  const r = await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { kind: 'ai', prompt: 'Do it.', assessment: 'Needs AI', cron: '0 0 29 2 *', ...fields } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const minuteNow = () => `${new Date().toISOString().slice(0, 16)}:00.000Z`;
// The restart and the scheduler's first look fall into one minute: with little of this one left, the next is waited for.
const roomInMinute = async () => { const left = 60_000 - (Date.now() % 60_000); if (left < 25_000) await sleep(left + 200); };
const dueNow = (job, more = {}) => (data) => setJobs(data, { [job.id]: { cron: '* * * * *' }, ...more });

test('a job whose run has ended is not started again in that minute; a one-time job of that minute runs', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Night', emoji: '🌙' });
    const job = await addJob(srv, bot, { name: 'Mail', prompt: 'Send the mail' });
    const other = await addJob(srv, bot, { name: 'Not started yet', prompt: 'Something else' });
    const once = await addJob(srv, bot, { name: 'Once', at: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 16), cron: undefined, prompt: 'Just once' });
    await roomInMinute();
    srv = await restartServer(srv, dueNow(job));
    await ended(srv, bot, 1);
    assert.deepEqual(readData(srv.data, 'scheduler.json').started, [job.id]);
    // The second restart finds the first job started, a job that was not, and a one-time job of this minute.
    srv = await restartServer(srv, dueNow(job, { [other.id]: { cron: '* * * * *' }, [once.id]: { at: minuteNow() } }));
    await ended(srv, bot, 3);
    // And once more: what is kept says so of both.
    srv = await restartServer(srv);
    await sleep(300);
    assert.deepEqual((await runsOf(srv, bot)).map((r) => r.jobId).sort(), [job.id, other.id, once.id].sort());
  } finally { srv.unhold(); await srv.stop(); }
});

test('a run the restart cut off carries on once, and is not started anew', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Cut', emoji: '✂️' });
    const job = await addJob(srv, bot, { name: 'Mail', prompt: 'Send the mail' });
    await roomInMinute();
    srv.hold();
    srv = await restartServer(srv, dueNow(job));
    await waitFor(async () => (await runsOf(srv, bot)).length === 1, { what: 'the job to start' });
    srv = await restartServer(srv);
    srv.unhold();
    const runs = await ended(srv, bot, 2);
    await sleep(300);
    assert.equal((await runsOf(srv, bot)).length, 2);
    assert.deepEqual(runs.map((r) => [r.status, r.trigger]), [['success', 'schedule'], ['interrupted', 'schedule']]);
    assert.equal(runs[0].continues, runs[1].id);
  } finally { srv.unhold(); await srv.stop(); }
});
