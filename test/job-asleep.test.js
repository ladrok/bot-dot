// The computer slept while jobs came due, as a laptop with its lid closed does (#2633): at the first look after it a
// repeating job says why it did not run, a one-time job runs late, once, and the weekly review that was missed runs.
// This file loads lib/bots.js itself and hands the scheduler's timer its clock.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-asleep-'));
const out = path.join(dir, 'fake');
fs.mkdirSync(out);
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), TZ: 'UTC',
});
fs.mkdirSync(process.env.HOME);

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./helpers');
const B = require('../lib/bots');

after(() => { B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });
B.settings.update({ quietHours: { start: 0, end: 0, timeZone: 'UTC' } });

const AI = { kind: 'ai', prompt: 'Check it' };
const jobsOf = (bot) => B.bots.get(bot.id).jobs;
const at = (time) => new Date(`2031-03-10T${time}Z`); // a Monday

test('two looks 30 minutes apart: a repeating job between them says so and does not run, a one-time job runs once', async () => {
  const bot = B.bots.create({ name: 'Laptop', emoji: '💻', prompt: 'Do the task.', jobs: [
    { ...AI, name: 'Morning', cron: '15 8 * * *' }, { ...AI, name: 'Later', cron: '0 23 * * *' }, { ...AI, name: 'Remind me', at: '2031-03-10T08:20' },
  ] });
  const [morning, later, once] = jobsOf(bot);
  const told = [];
  B.onChiefJobsMissed((...a) => told.push(a));
  B.look(at('08:00:20'));
  B.look(at('08:01:10')); // the next minute: nothing was missed
  assert.deepEqual([told, B.listRuns({ botId: bot.id })], [[], []]);
  B.look(at('08:31:10'));
  assert.deepEqual(B.jobLast(morning.id, at('08:31:10')), { status: 'missed', at: '2031-03-10T08:15:00.000Z', text: 'Did not run at 08:15: the computer was asleep.' });
  assert.equal(B.jobLast(later.id), null);
  assert.deepEqual(told, [[at('08:01:00'), at('08:31:10'), 'the computer was asleep.']], "the Chief's own jobs are told the same");
  B.look(at('08:31:40'));
  B.look(at('08:32:10'));
  const runs = await waitFor(() => { const all = B.listRuns({ botId: bot.id }); return all.length && all.every((m) => m.status !== 'running') ? all : null; }, { what: 'the one-time job to run' });
  assert.deepEqual(runs.map((r) => r.jobId), [once.id]);
  assert.deepEqual(jobsOf(bot).map((j) => j.id), [morning.id, later.id]);
  assert.equal(told.length, 1);
});

test('the weekly review whose time passed in the sleep runs once, and not when its time was not in it', () => {
  let reviews = 0;
  B.onChiefReview(() => { reviews++; });
  B.memory.setReviewSettings({ enabled: true, day: 1, time: '09:10' });
  B.look(at('08:50:10'));
  B.look(at('09:05:10'));
  assert.equal(reviews, 0);
  B.look(at('09:30:10'));
  B.look(at('09:31:10'));
  assert.equal(reviews, 1);
  B.memory.setReviewSettings({ time: '10:00' });
  B.look(at('10:00:10')); // awake again in its own minute
  assert.equal(reviews, 2);
  B.memory.setReviewSettings({ enabled: false, time: '10:10' });
  B.look(at('10:30:10'));
  assert.equal(reviews, 2, 'switched off');
});

test('on a full disk every job missed in the sleep still says so, and none from before it (#2630)', (t) => {
  const bot = B.bots.create({ name: 'Full', emoji: '💾', prompt: 'Do the task.', jobs: [{ ...AI, name: 'One', cron: '10 11 * * *' }, { ...AI, name: 'Two', cron: '15 11 * * *' }] });
  const told = [];
  B.onChiefJobsMissed((from) => told.push(from));
  B.look(at('11:00:10'));
  told.length = 0;
  t.mock.method(fs, 'writeFileSync', () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); });
  B.look(at('11:01:10'));
  B.look(at('11:02:10'));
  B.look(at('11:30:10'));
  assert.deepEqual(told, [at('11:02:00')], 'from the last look, which the disk does not have');
  assert.deepEqual(jobsOf(bot).map((j) => B.jobLast(j.id, at('11:30:10'))?.status), ['missed', 'missed']);
});
