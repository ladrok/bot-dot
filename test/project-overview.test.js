const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the overview separates recorded work, blockers and replies without inventing progress or mixing team chats', () => {
  const { overview } = require('../lib/project-overview');
  const c = { id: 'p1', goal: 'Launch the site', bots: ['writer'], lead: 'manager', teams: [{ id: 't1', bots: ['scout'] }], todos: [{ id: 'todo', text: 'Review copy' }] };
  const result = overview(c, {
    bots: [{ id: 'writer', name: '<Writer>' }, { id: 'manager', name: 'Manager' }, { id: 'scout', name: 'Scout' }],
    groups: [{ id: 'g1', team: 't1' }, { id: 'g2', team: 'other' }],
    runs: [
      { id: 'wrong', botId: 'scout', groupId: 'g2', status: 'success', result: 'Other project', startedAt: '2026-11-13T15:00:00Z' },
      { id: 'work', botId: 'manager', status: 'running', prompt: 'Coordinate launch', startedAt: '2026-11-13T14:00:00Z' },
      { id: 'bad', botId: 'scout', groupId: 'g1', status: 'error', error: 'Cannot connect', startedAt: '2026-11-13T13:00:00Z' },
      { id: 'reply', botId: 'writer', status: 'success', result: '<b>Draft ready</b>', endedAt: '2026-11-13T12:00:00Z' },
      { id: 'unfinished', botId: 'writer', status: 'running', result: 'Still writing', startedAt: '2026-11-13T11:00:00Z' },
    ],
    asks: new Map([['writer', { text: 'Which headline?', runId: 'reply', at: '2026-11-13T12:00:00Z' }]]),
    now: '2026-11-13T16:00:00Z',
  });
  assert.equal('goal' in result, false); // the overview has no Goal section (2026-11-15)
  assert.ok(result.work.some((x) => x.id === 'work' && x.state === 'working' && x.text === '')); // an original request is not a recorded action line
  assert.ok(result.work.some((x) => x.id === 'todo' && x.state === 'planned'));
  assert.ok(result.blockers.some((x) => x.id === 'bad' && x.state === 'failed'));
  assert.ok(result.blockers.some((x) => x.text === 'Which headline?'));
  assert.deepEqual(result.replies.map((x) => x.id), ['reply']);
  assert.equal(result.replies[0].text, '<b>Draft ready</b>'); // text, never markup
  assert.equal(JSON.stringify(result).includes('Other project'), false);
});

test('the owner reads the overview over the API without changing the saved Board or creating a Chief chat', async () => {
  const path = require('node:path');
  const { startServer, makeBot, writeData, heldRun } = require('./helpers');
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Writer' });
    writeData(path.join(srv.data, 'company.json'), { id: 'overview', name: 'Launch', start: 'A launch', phase: 'running', goal: 'Publish the site', bots: [bot.id], board: ['goals'], layout: { 'goal:g1': [0, 0, 400, 200] }, objectives: [{ id: 'g1', name: 'Draft', current: 0, target: 1 }] });
    const before = (await srv.api('/company')).data.company;
    const response = await srv.api('/company/overview?project=overview');
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.projectId, 'overview');
    assert.equal('goal' in response.data, false);
    assert.deepEqual(response.data.work, []);
    assert.deepEqual(response.data.replies, []);
    assert.ok((await srv.api('/version')).data.features.includes('project-overview'));
    const after = (await srv.api('/company')).data.company;
    assert.deepEqual(after.board, before.board);
    assert.deepEqual(after.layout, before.layout);
    assert.equal(after.chiefChat, before.chiefChat);
    assert.equal((await srv.asChief('/company/overview?project=overview')).status, 403);
    assert.equal((await srv.api('/company/overview?project=gone')).status, 404);
    const running = await heldRun(srv, bot, 'Draft the launch');
    const active = (await srv.api('/company/overview?project=overview')).data;
    assert.ok(active.work.some((x) => x.id === running.run.id && x.state === 'working'));
    assert.equal(active.replies.some((x) => x.id === running.run.id), false);
    srv.unhold(); srv.release(running.rec); await srv.finished(running.run.id);
    const finished = (await srv.api('/company/overview?project=overview')).data;
    assert.ok(finished.replies.some((x) => x.id === running.run.id && x.state === 'reply'));

  } finally { await srv.stop(); }
});

test('current team questions and file-only replies are visible, while internal or unfinished output is not a result', () => {
  const { overview } = require('../lib/project-overview');
  const result = overview({ id: 'p', bots: ['b'], teams: [{ id: 't', bots: ['b'] }] }, {
    bots: [{ id: 'b', name: 'Writer' }],
    groups: [{ id: 'g', team: 't', asks: { runId: 'q', botId: 'b', botName: 'Writer', text: 'Publish it?', at: '2026-11-13T12:00:00Z' } }],
    runs: [
      { id: 'file', botId: 'b', status: 'success', files: [{ name: 'report.pdf' }], endedAt: '2026-11-13T12:00:00Z' },
      { id: 'internal', botId: 'b', status: 'success', result: 'Internal note', notificationAudience: 'internal' },
      { id: 'quiet', botId: 'b', status: 'success', result: 'Quiet check', reporting: 'quiet' },
    ],
    chief: { chatId: 'chief-p', name: 'Chief', messages: [{ role: 'chief', pending: true, text: 'Still writing' }] },
  });
  assert.deepEqual(result.replies.map((r) => r.text), ['report.pdf']);
  assert.ok(result.blockers.some((r) => r.groupId === 'g' && r.text === 'Publish it?'));
});

test('an entry keeps the Markdown and lines the bot wrote, cut at 600 characters never inside a link or an open code block', () => {
  const { overview } = require('../lib/project-overview');
  const at = '2026-11-13T12:00:00Z';
  const of = (result) => overview({ id: 'p', bots: ['b'] }, { bots: [{ id: 'b', name: 'B' }], runs: [{ id: 'r', botId: 'b', status: 'success', result, endedAt: at }], now: at }).replies[0].text;
  const list = 'Done:\r\n- close [#252](https://github.com/o/r/issues/252)   \n\n\n\n- review **PR #374**';
  assert.equal(of(list), 'Done:\n- close [#252](https://github.com/o/r/issues/252)\n\n- review **PR #374**');
  const link = `${'word '.repeat(115)}[#23](https://github.com/o/r/issues/23) after`;
  assert.equal(of(link), `${'word '.repeat(114)}word…`, 'a link that does not fit is left out whole');
  const fence = `${'word '.repeat(100)}\n\`\`\`\n${'code '.repeat(40)}\n\`\`\``;
  assert.equal(of(fence), `${'word '.repeat(99)}word…`, 'a code block that does not fit is left out whole');
  assert.equal(of(`${'word '.repeat(118)}**bold text here** end`), `${'word '.repeat(117)}word…`, 'an open bold is left out');
  assert.equal(of(`${'word '.repeat(118)}\`code here\` end`), `${'word '.repeat(117)}word…`, 'an open code is left out');
  const block = '```\nls src/**/*.js `x\n```';
  assert.equal(of(`${block}\n${'word '.repeat(120)}`), `${block}\n${'word '.repeat(113)}word…`, 'a mark inside a closed code block is no open mark');
  const log = `\`\`\`\n${'error at line 12\n'.repeat(60)}\`\`\``;
  const cut = of(log);
  assert.match(cut, /^```\nerror at line 12\n[\s\S]*error at line 12…\n```$/, 'a reply that opens with a long code block keeps its lines, closed');
  assert.ok(cut.length <= 605);
  assert.ok(of('x'.repeat(700)).length <= 601);
});

// Blockers tell the truth (ADR 236, docs/decisions/2026-12-11-blockers-are-per-job-and-the-update-reads-them.md).
const failures = (runs, c = { id: 'p', bots: ['b'] }, extra = {}) => require('../lib/project-overview').overview(c, { bots: [{ id: 'b', name: 'Writer' }], runs, ...extra }).blockers;

test('a failed nightly job stays a blocker when the same bot answers an unrelated chat message afterwards', () => {
  const blockers = failures([
    { id: 'reply', botId: 'b', status: 'success', result: 'Sure', endedAt: '2026-11-13T12:00:00Z' },
    { id: 'night', botId: 'b', jobId: 'j1', jobName: 'Nightly backup', status: 'error', error: 'Disk full', endedAt: '2026-11-13T03:00:00Z' },
  ]);
  assert.deepEqual(blockers.map((x) => [x.id, x.state, x.text]), [['night', 'failed', 'Disk full']]);
});

test('a failed job is cleared by that job succeeding later, not by another job of the bot failing or succeeding', () => {
  const fail = (id, jobId, at) => ({ id, botId: 'b', jobId, jobName: jobId, status: 'error', error: `${jobId} failed`, endedAt: at });
  const ok = (id, jobId, at) => ({ id, botId: 'b', jobId, jobName: jobId, status: 'success', result: 'done', endedAt: at });
  assert.deepEqual(failures([fail('a1', 'j1', '2026-11-13T03:00:00Z'), ok('a2', 'j1', '2026-11-14T03:00:00Z')]), [], 'its own success clears it');
  assert.deepEqual(failures([ok('a2', 'j1', '2026-11-14T03:00:00Z'), fail('a3', 'j1', '2026-11-15T03:00:00Z')]).map((x) => x.id), ['a3'], 'a later failure stands');
  assert.deepEqual(failures([fail('a1', 'j1', '2026-11-13T03:00:00Z'), ok('b2', 'j2', '2026-11-14T03:00:00Z')]).map((x) => x.id), ['a1'], 'another job does not clear it');
  assert.deepEqual(failures([fail('a1', 'j1', '2026-11-13T03:00:00Z'), fail('b1', 'j2', '2026-11-14T03:00:00Z')]).map((x) => x.id), ['b1', 'a1'], 'each failed job is one blocker');
});

test('a failure is cleared only by a later success: a later run that is stopped, running or queued neither clears it nor is one', () => {
  const run = (id, status, at, extra = {}) => ({ id, botId: 'b', jobId: 'j1', jobName: 'Nightly', status, ...(status === 'error' ? { error: 'Disk full' } : { result: 'x' }), endedAt: at, ...extra });
  const failed = run('f', 'error', '2026-11-13T01:00:00Z');
  for (const status of ['stopped', 'running', 'queued']) {
    assert.deepEqual(failures([failed, run('later', status, '2026-11-13T02:00:00Z')]).map((x) => [x.id, x.state]), [['f', 'failed']], `a later ${status} run clears nothing`);
  }
  assert.deepEqual(failures([failed, run('stop', 'stopped', '2026-11-13T02:00:00Z'), run('ok', 'success', '2026-11-13T03:00:00Z')]), [], 'a success after the stopped run clears it');
  assert.deepEqual(failures([failed, run('ok', 'success', '2026-11-13T02:00:00Z'), run('stop', 'stopped', '2026-11-13T03:00:00Z')]), [], 'a stopped run after the success does not bring it back');
  assert.deepEqual(failures([run('stop', 'stopped', '2026-11-13T02:00:00Z')]), [], 'a stopped run is not a failure');
  const chat = (id, status, at) => ({ id, botId: 'b', status, ...(status === 'error' ? { error: 'Broke' } : { result: 'x' }), endedAt: at });
  assert.deepEqual(failures([chat('c', 'error', '2026-11-13T01:00:00Z'), chat('s', 'stopped', '2026-11-13T02:00:00Z')]).map((x) => x.id), ['c'], 'the same for a run without a job');
});

test('without a job a failure is the chat\'s: a later success in that chat clears it, one in another chat does not', () => {
  const c = { id: 'p', bots: ['b'], teams: [{ id: 't', bots: ['b'] }] };
  const groups = [{ id: 'g', team: 't' }];
  const run = (id, status, at, groupId) => ({ id, botId: 'b', status, ...(status === 'error' ? { error: 'Broke' } : { result: 'Fine' }), ...(groupId ? { groupId } : {}), endedAt: at });
  assert.deepEqual(failures([run('own', 'error', '2026-11-13T01:00:00Z'), run('own2', 'success', '2026-11-13T02:00:00Z')], c, { groups }), []);
  assert.deepEqual(failures([run('own', 'error', '2026-11-13T01:00:00Z'), run('team', 'success', '2026-11-13T02:00:00Z', 'g')], c, { groups }).map((x) => x.id), ['own']);
  assert.deepEqual(failures([run('team', 'error', '2026-11-13T01:00:00Z', 'g'), run('own2', 'success', '2026-11-13T02:00:00Z')], c, { groups }).map((x) => x.id), ['team']);
});

test('the failure of a job the bot no longer has is no blocker', () => {
  const { overview } = require('../lib/project-overview');
  const runs = [{ id: 'night', botId: 'b', jobId: 'gone', status: 'error', error: 'Disk full', endedAt: '2026-11-13T03:00:00Z' }];
  assert.equal(overview({ id: 'p', bots: ['b'] }, { bots: [{ id: 'b', name: 'Writer', jobs: [{ id: 'other' }] }], runs }).blockers.length, 0);
  assert.equal(overview({ id: 'p', bots: ['b'] }, { bots: [{ id: 'b', name: 'Writer', jobs: [{ id: 'gone' }] }], runs }).blockers.length, 1);
});

test('the failure of a one-time job stands although the job is removed as it starts, and a deleted repeating job still has none', () => {
  const { overview } = require('../lib/project-overview');
  const bots = [{ id: 'b', name: 'Writer', jobs: [] }];
  const at = (run) => overview({ id: 'p', bots: ['b'] }, { bots, runs: [{ botId: 'b', jobId: 'j-at', status: 'error', error: 'Disk full', endedAt: '2026-11-13T03:00:00Z', ...run }] }).blockers.map((x) => x.id);
  assert.deepEqual(at({ id: 'ai', oneTime: true }), ['ai'], 'a one-time AI run');
  assert.deepEqual(at({ id: 'script', kind: 'script', once: true }), ['script'], 'a one-time script run');
  assert.deepEqual(at({ id: 'gone' }), [], 'a repeating job the bot no longer has');
});

test('failures never push a waiting question out of the blockers', () => {
  const { overview } = require('../lib/project-overview');
  const runs = Array.from({ length: 25 }, (_, i) => ({ id: `f${i}`, botId: 'b', jobId: `j${i}`, status: 'error', error: 'Broke', endedAt: `2026-11-13T03:${String(i).padStart(2, '0')}:00Z` }));
  const blockers = overview({ id: 'p', bots: ['b'] }, { bots: [{ id: 'b', name: 'Writer' }], runs, asks: new Map([['b', { text: 'Which headline?', runId: 'q', at: '2026-11-13T12:00:00Z' }]]) }).blockers;
  assert.equal(blockers.filter((x) => x.state === 'failed').length, 20);
  assert.deepEqual(blockers.filter((x) => x.state === 'asks').map((x) => x.text), ['Which headline?']);
});

test('a goal whose source failed is a blocker, and the board and the update count it the same', () => {
  const { overview } = require('../lib/project-overview');
  const { card, text } = require('../lib/project-updates');
  const { clean } = require('../lib/company');
  const c = clean({ id: 'p', name: 'Garden', phase: 'running', startedAt: '2026-11-12T00:00:00Z', objectives: [{ id: 'users', name: 'Sign-ups', current: 12, target: 50, source: { app: 'stripe', what: 'Active accounts', failed: 'Analytics connection failed', triedAt: '2026-11-13T05:00:00Z' } }, { id: 'ok', name: 'Fine', current: 1, target: 2, source: { app: 'stripe', what: 'x' } }] });
  const snapshot = overview(c, { bots: [], runs: [], now: '2026-11-13T06:00:00Z' });
  assert.deepEqual(snapshot.blockers, [{ id: 'goal:users', objectiveId: 'users', name: 'Sign-ups', state: 'failed', kind: 'source', text: 'Analytics connection failed', at: '2026-11-13T05:00:00Z' }]);
  const u = card(c, snapshot, { language: 'en' });
  assert.deepEqual(u.blockers, [{ name: 'Sign-ups', text: 'Analytics connection failed' }], 'the update names it once, with no run to open');
  assert.equal(u.pills.find((p) => p.level === 'err').text, '1 blocker');
  assert.match(text(c, snapshot, { language: 'en' }), /Blockers\n• Sign-ups: Analytics connection failed\n\n/);
  assert.equal(snapshot.blockers.length, u.blockers.length, 'one reading, one count');
  assert.match(require('../lib/project-board-note').boardNote(c, { snapshot }), /Blockers tile:[^\n]*\n- Sign-ups \(failed, [^)]*\): Analytics connection failed/);
});

test('failing jobs never push a failed goal source or a question out, and the update counts what the board lists', () => {
  const { overview } = require('../lib/project-overview');
  const { card } = require('../lib/project-updates');
  const { clean } = require('../lib/company');
  const c = clean({ id: 'p', name: 'Garden', phase: 'running', startedAt: '2026-11-12T00:00:00Z', bots: ['b'], objectives: [{ id: 'users', name: 'Sign-ups', current: 12, target: 50, source: { app: 'stripe', what: 'Active accounts', failed: 'Analytics connection failed', triedAt: '2026-11-13T05:00:00Z' } }] });
  const runs = Array.from({ length: 25 }, (_, i) => ({ id: `f${i}`, botId: 'b', jobId: `j${i}`, status: 'error', error: 'Broke', endedAt: `2026-11-13T03:${String(i).padStart(2, '0')}:00Z` }));
  const snapshot = overview(c, { bots: [{ id: 'b', name: 'Writer' }], runs, asks: new Map([['b', { text: 'Which headline?', runId: 'q', at: '2026-11-13T12:00:00Z' }]]), now: '2026-11-13T13:00:00Z' });
  const failed = snapshot.blockers.filter((x) => x.state === 'failed');
  assert.equal(failed.length, 20, 'the failed rows are cut to the update\'s own cap');
  assert.ok(failed.some((x) => x.id === 'goal:users'), 'the failed source survives 25 failing jobs');
  assert.deepEqual(snapshot.blockers.filter((x) => x.state === 'asks').map((x) => x.text), ['Which headline?']);
  const u = card(c, snapshot, { language: 'en' });
  assert.equal(u.blockers.length, failed.length, 'one reading, one count');
  assert.ok(u.blockers.some((x) => x.name === 'Sign-ups'));
  assert.equal(u.pills.find((p) => p.level === 'err').text, '20 blockers');
  // The Chief's own failed reply takes a row of the same 20, so the board never lists more than the update.
  const withChief = overview(c, { bots: [{ id: 'b', name: 'Writer' }], runs, chief: { chatId: 'c', name: 'Chief', messages: [{ role: 'chief', error: 'Broke', at: '2026-11-13T12:30:00Z' }] }, now: '2026-11-13T13:00:00Z' });
  const failedWithChief = withChief.blockers.filter((x) => x.state === 'failed');
  assert.equal(failedWithChief.length, 20);
  assert.ok(failedWithChief.some((x) => x.id === 'chief') && failedWithChief.some((x) => x.id === 'goal:users'));
  assert.equal(card(c, withChief, { language: 'en' }).blockers.length, 20);
});
