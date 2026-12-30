// A one-time job whose moment passes while it waits for the owner's yes runs after the yes, once, however late (#2641).
// The first test loads lib/bots.js itself, with a bot whose job already waits days late, and hands the scheduler its clock.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-late-yes-'));
const out = path.join(dir, 'fake');
const past = new Date(Date.now() - 3 * 864e5).toISOString(); // more than the day that the catch-up after a restart goes back
for (const d of ['data', 'fake', 'home']) fs.mkdirSync(path.join(dir, d));
fs.writeFileSync(path.join(dir, 'data', 'bots.json'), JSON.stringify([{ id: 'late-bot', name: 'Late', emoji: '🧪', prompt: 'Do the task.', jobs: [
  { id: 'job-late', name: 'Once', kind: 'ai', prompt: 'Check it', script: '', cron: '0 0 1 1 *', at: past, enabled: true, approved: false, changedBy: 'bot' },
] }]));
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), TZ: 'UTC',
});

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, restartServer, setJobs, makeBot, waitFor } = require('./helpers');
const B = require('../lib/bots');

after(() => { B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 16); // the test server runs on UTC

test('a job approved late while Claude is signed out waits for the sign-in, up to a day from the yes', async () => {
  const inHours = (h) => new Date(Date.now() + h * 3600e3);
  B.claudeIs(false);
  B.bots.approveJob('late-bot', 'job-late');
  B.tick(inHours(0));
  B.tick(inHours(23));
  assert.deepEqual(B.listRuns({ botId: 'late-bot' }), []);
  B.claudeIs(true);
  B.tick(inHours(23.5));
  const [run] = await waitFor(() => { const all = B.listRuns({ botId: 'late-bot' }); return all.length && all.every((r) => r.status !== 'running') ? all : null; }, { what: 'the job to run after the sign-in' });
  assert.deepEqual([run.jobId, run.oneTime, B.bots.get('late-bot').jobs], ['job-late', true, []]);
});

test('a one-time job approved days after its moment runs once; one approved before it, or with no new moment, does not', async () => {
  let srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Late Yes', emoji: '⏰' });
    const add = async (name) => {
      const r = await srv.asChief(`/bots/${bot.id}/jobs`, { method: 'POST', body: { kind: 'script', name, script: `echo ${name}`, aiWhen: 'never', at: inDays(3), assessment: 'A script' } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.approved, false);
      return r.data;
    };
    const [late, ahead, old, moved, edited] = [await add('late'), await add('ahead'), await add('old'), await add('moved'), await add('edited')];
    srv = await restartServer(srv, (data) => setJobs(data, {
      [late.id]: { at: past }, [old.id]: { at: past, approved: true },
      // A change waits beside an approved job: one gives it a moment that has passed since, one only another script.
      [moved.id]: { approved: true, change: { job: { at: past }, by: 'chief', at: past } },
      [edited.id]: { at: past, approved: true, change: { job: { at: past, script: 'echo other' }, by: 'chief', at: past } },
    }));
    for (const job of [late, ahead, old, moved, edited]) assert.equal((await srv.api(`/bots/${bot.id}/jobs/${job.id}/approve`, { method: 'POST', body: { approve: true } })).status, 200);
    await srv.tick();
    const runs = async () => (await srv.api(`/runs?botId=${bot.id}`)).data;
    await waitFor(async () => { const r = await runs(); return r.length === 2 && r.every((x) => x.status !== 'running'); }, { what: 'the two late jobs to run' });
    await srv.tick();
    assert.deepEqual((await runs()).map((r) => r.jobId).sort(), [late.id, moved.id].sort());
    assert.deepEqual((await srv.api(`/bots/${bot.id}`)).data.jobs.map((j) => j.id).sort(), [ahead.id, old.id, edited.id].sort());
  } finally { await srv.stop(); }
});
