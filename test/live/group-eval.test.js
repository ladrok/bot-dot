// An eval of a group on real Claude (#2014, ADR 019, ADR 020, ADR 081): the exchanges of ADR 019's live walk
// (test/live/group-eval-cases.js) go to a group of three real bots (the Claude CLI, signed in as you) on a scratch botdot
// server each, a fresh group for every exchange and every repeat: a question to the group, work for one member, work
// handed on between members until it ends, a follow-up that names nobody, and a member that reviews a teammate's long reply. Whether a member passes when a message is
// not its own, repeats another, hands the work on to the member it names and ends the work by itself rests on the wording
// of a turn's prompt alone (lib/group-chat.js RULES) and, for a message that names nobody, on the router (lib/group-router.js,
// on here as it is in use): this measures what comes out of it. Each exchange is scored from the group's chat and its runs
// (test/live/group-scoring.js), no model judging: who replied and who passed, whether a reply repeats one before it,
// whether a hand-on reached the member it named, whether the work ended by itself below the limit of 12, and that a member
// the owner named alone did not pass. It reports, beside that, the runs of the message and the time from the owner's
// message to the end of its line, so that a change to a turn's prompt or to who gets a turn can be compared.
//
// Not part of npm test, nor of CI (it needs a Claude login and spends real model usage: an exchange is some turns of three
// real bots, a minute or two, and each is run three times):
//
//   make group-eval
//
// It skips, saying why, when no Claude login is available (no `claude auth status` that says signed in, no
// CLAUDE_CODE_OAUTH_TOKEN, no ANTHROPIC_API_KEY). The servers' data is in the system's temporary folder (TMPDIR), which
// must lie outside any checkout, because Claude Code loads a CLAUDE.md that stands above a bot's folder.
//
// BOT_DOT_TEST_LIVE_ONLY: exchange ids, comma separated (g1-question, g2-one-member, g3-work-handed-on, g4-follow-up, g5-review-long-reply).
// BOT_DOT_TEST_LIVE_REPEAT (default 3): runs of each exchange; what a model does varies, so one run says little.
// BOT_DOT_TEST_LIVE_PARALLEL (default 3): exchanges at once.
// BOT_DOT_TEST_LIVE_OUT: folder for results.json and report.md (default: a temp folder).
//
// The checks are measured and not asserted (as in the memory suite): a check that fails is in the report, and the run
// fails only for an exchange that could not be run. A later run next to an earlier one, with a verdict per exchange:
//   node test/live/report.js --compare <earlier>/results.json <later>/results.json
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, makeBot, waitFor } = require('../helpers');
const { whyNot, liveEnv, signInRace } = require('./live-claude');
const { MEMBERS, CASES } = require('./group-eval-cases');
const { score } = require('./group-scoring');
const { groupReport } = require('./report');

const ONLY = (process.env.BOT_DOT_TEST_LIVE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const PARALLEL = Math.max(1, Number(process.env.BOT_DOT_TEST_LIVE_PARALLEL) || 3);
const REPEAT = Math.max(1, Number(process.env.BOT_DOT_TEST_LIVE_REPEAT) || 3);
// How long a message may take to end its line: twelve replies at most, each a real run.
const LINE_TIMEOUT = 20 * 60_000;

// The group's messages, as botdot keeps them (data/group-messages/<group>.json): a line is over when nothing of the
// message is left (`done`), it stopped at the limit or "Stop all" ended it. The chat's own `next` is empty while the
// router is still deciding, so it cannot tell that.
const keptMessage = (srv, groupId, id) => {
  const file = path.join(srv.data, 'group-messages', `${groupId}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).find((m) => m.id === id) || null; } catch { return null; }
};

// One message of the owner's, sent and waited for to the end of its line: what its turns were and said.
async function exchange(srv, group, text, members, before, lastSpeaker) {
  const t0 = Date.now();
  const sent = await srv.api(`/group-chats/${group.id}/messages`, { method: 'POST', body: { text } });
  if (sent.status !== 201) throw new Error(`could not send the message: ${sent.status} ${JSON.stringify(sent.data)}`);
  const id = sent.data.id;
  const m = await waitFor(() => { const k = keptMessage(srv, group.id, id); return k && (k.done || k.limit || k.stopped) ? k : null; }, { timeout: LINE_TIMEOUT, every: 1000, what: 'the line of the message to end' }).catch(() => null) || keptMessage(srv, group.id, id);
  const turns = [];
  for (const t of m?.turns || []) {
    if (t.dropped) continue;
    const run = (await srv.api(`/runs/${t.runId}`)).data;
    // How many times it read a teammate's reply whole (#2025): the tool calls in its log.
    const reads = (run.events || []).filter((e) => e.type === 'assistant').flatMap((e) => e.message?.content || []).filter((c) => c.type === 'tool_use' && String(c.name).endsWith('read_teammate_reply')).length;
    turns.push({ botId: t.botId, status: run.status, passed: !!run.passed, text: run.result || '', error: run.error || null, by: t.by?.id || run.handedBy?.id || null, startedAt: run.startedAt, endedAt: run.endedAt, model: run.modelUsed || null, reads });
  }
  const ended = Math.max(0, ...turns.map((t) => Date.parse(t.endedAt) || 0));
  return {
    seen: { members, turns, before, lastSpeaker, done: !!m?.done, limit: !!m?.limit, stopped: !!m?.stopped, routed: m?.routed || null, ms: (ended || Date.now()) - t0 },
    refused: turns.find((t) => signInRace(t.text || t.error)),
  };
}

async function runCase(c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-test-group-eval-'));
  // The router is on, as in use: a message that names nobody goes to whom it picks (ADR 081). The group's notes stay off (the stand-in's tests
  // switch them on too): they are a model call after a line, no turn of it.
  const srv = await startServer({ dir, env: liveEnv({ BOT_DOT_GROUP_ROUTER: 'on', BOT_DOT_GROUP_NOTES: 'off' }) });
  try {
    const bots = [];
    for (const b of MEMBERS) bots.push(await makeBot(srv, b));
    const made = await srv.api('/group-chats', { method: 'POST', body: { name: 'Dev', members: bots.map((b) => b.id) } });
    if (made.status !== 201) throw new Error(`could not make the group: ${JSON.stringify(made.data)}`);
    const members = bots.map((b) => ({ id: b.id, name: b.name }));
    const before = [];
    let last;
    let lastSpeaker = null; // whose reply ended the message before: the follow-up is meant for it
    for (const says of c.says) {
      last = await exchange(srv, made.data, says, members, [...before], lastSpeaker);
      if (last.refused) return { retry: true, error: `a turn ended "${String(last.refused.text || last.refused.error).slice(0, 100)}"` };
      const said = last.seen.turns.filter((t) => t.status === 'success' && !t.passed);
      before.push(...said.map((t) => t.text));
      lastSpeaker = said.at(-1)?.botId || lastSpeaker;
    }
    return { seen: last.seen, score: score(c, last.seen), model: [...new Set(last.seen.turns.map((t) => t.model).filter(Boolean))].join(', ') || null };
  } finally {
    await srv.stop();
  }
}

async function runCaseRetrying(c, n) {
  const t0 = Date.now();
  const meta = { id: c.id, rep: n + 1, says: c.says };
  for (let i = 0; ; i++) {
    try {
      const r = await runCase(c);
      if (r.retry && i < 2) { await new Promise((res) => setTimeout(res, 15_000)); continue; }
      if (r.retry) return { ...meta, error: `the Claude sign-in was refused three times (${r.error})`, durationMs: Date.now() - t0 };
      return { ...meta, retries: i, durationMs: Date.now() - t0, ...r };
    } catch (e) {
      return { ...meta, error: e.message, durationMs: Date.now() - t0 };
    }
  }
}

const skip = whyNot('BOT_DOT_TEST_GROUP_EVAL', 'make group-eval');

test('a group on real Claude: who answers, who passes, what is handed on, and when it ends (#2014)', { skip: skip || false, timeout: 3 * 60 * 60_000 }, async (t) => {
  const cases = CASES.filter((c) => !ONLY.length || ONLY.includes(c.id));
  assert.ok(cases.length, `no exchange is named ${ONLY.join(', ')}`);
  const jobs = cases.flatMap((c) => Array.from({ length: REPEAT }, (_, n) => [c, n]));
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await runCaseRetrying(...jobs[i]);
      t.diagnostic(`${results[i].id} #${results[i].rep}: ${results[i].error ? `error: ${results[i].error}` : results[i].score.pass ? 'as wanted' : `not as wanted (${results[i].score.checks.filter((x) => !x.ok).map((x) => x.id).join(', ')})`}`);
    }
  }));

  const out = process.env.BOT_DOT_TEST_LIVE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-group-eval-'));
  fs.mkdirSync(out, { recursive: true });
  const models = [...new Set(results.map((r) => r.model).filter(Boolean).flatMap((m) => m.split(', ')))];
  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }
  const meta = { date: new Date().toISOString().slice(0, 10), commit, models, repeat: REPEAT };
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ ...meta, exchanges: results }, null, 2));
  const md = groupReport(results, meta);
  fs.writeFileSync(path.join(out, 'report.md'), md);
  console.log(`\n${md}\nEvidence: ${path.join(out, 'results.json')}\n`);

  // What a group did is a result, and the report counts it. An exchange that could not be run is an error.
  assert.deepEqual(results.filter((r) => r.error).map((r) => `${r.id} #${r.rep}: ${r.error}`), []);
});
