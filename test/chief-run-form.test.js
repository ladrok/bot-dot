// A run the Chief started that has something the owner must answer (#2082): a placement test, a questionnaire. The bot
// wrote it as a form (kit:ui) in its reply; the reply goes to the Chief, and the apps fold a reply between the Chief and a
// bot to a line, "Replied to Alfred". So the owner, who looked in the bot's chat for the test, found a folded line, and the
// Chief told them the result "in a few lines" without it. A form for the owner addresses the owner (docs/api.md,
// `notificationAudience`): the reply stays open in the bot's chat, where its one Send answers it (ADR 265), the Chief says it
// waits there, and the bot is told where its reply goes. A chart, or words, are still between the Chief and the bot.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { runCounts, audience } = require('../lib/read');
const { startServer, makeBot, waitFor, writeData, readData } = require('./helpers');

const fence = (root) => `\`\`\`ui\n${JSON.stringify({ alt: 'The view.', root })}\n\`\`\``;
const FORM = fence({ type: 'stack', children: [
  { type: 'quiz', question: 'Which word means house?', options: ['huis', 'hond'], answer: 0 },
  { type: 'quiz', question: 'Ik ___ een boek.', options: ['lees', 'leest'], answer: 0 },
  { type: 'textarea', label: 'Write two sentences about your day.' },
] });
const CHART = fence({ type: 'chart', style: 'line', labels: ['a', 'b'], series: [{ label: 'x', points: [1, 2] }], source: 'the bot\'s estimate' });
const isRunOf = (bot, words = '') => (x) => x.args.includes(`${bot.emoji} ${bot.name}`) && x.stdin.includes(words);
const isChief = (x) => x.args.includes('🧭 Chief of Staff');

// The Chief started the bot's run in a chat of its own, which waits for its report as the Chief's turn does.
async function chiefRun(srv, bot, task, reply) {
  srv.hold();
  const run = (await srv.asChief(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: task } })).data;
  const rec = await srv.nextRun(isRunOf(bot, task));
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const file = path.join(srv.data, 'chief', `${chat.id}.json`);
  const saved = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  saved.messages.push({ role: 'user', text: 'start it', at: new Date().toISOString() }, { role: 'chief', text: 'Started.', at: new Date().toISOString(), actions: [{ kind: 'run', text: 'Started a bot', runId: run.id }] });
  writeData(file, saved);
  srv.reply(reply);
  srv.release(rec);
  const done = await srv.finished(run.id);
  return { rec, done, chat };
}

test('a form in the reply of a run the Chief started addresses the owner: open in the bot\'s chat, counted as new, and the Chief says it waits there', async () => {
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Flemish Tutor', emoji: '🇧🇪' });
    const { rec, done } = await chiefRun(srv, bot, 'First step of the project: give the owner a placement test.', `Here is the test.\n\n${FORM}`);
    // The bot is told where its reply goes, and what to do with a test.
    assert.match(rec.system, /Your reply goes to the Chief of Staff, who tells the owner/);
    assert.match(rec.system, /shows as a folded line/);
    assert.match(rec.system, /draw one form with kit:ui/);
    assert.equal(done.startedBy, 'chief');
    assert.equal(done.notificationAudience, 'owner', 'the apps leave it open');
    assert.equal(runCounts({ ...done, notificationAudience: undefined }), true, 'read from the reply, not from what was stored');
    assert.equal(audience({ ...done, notificationAudience: 'internal' }), 'owner');
    const turn = await srv.nextRun((x) => isChief(x) && x.stdin.includes(`run ${done.id}`), "the Chief's turn about it");
    assert.match(turn.stdin, /That reply holds a form for the user to answer/);
    assert.match(turn.stdin, /waits in Flemish Tutor's chat, where the user fills it in and sends it/);
    assert.match(turn.stdin, /Don't copy it into your reply/);
    srv.reply('Done.');
    for (const r of srv.runs().filter(isChief)) srv.release(r);
  } finally { srv.unhold(); await srv.stop(); }
});

test('a chart or words in the reply of a run the Chief started stay between the Chief and the bot: folded, not new, no form in the Chief\'s turn', async () => {
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Flemish Tutor', emoji: '🇧🇪' });
    const { done } = await chiefRun(srv, bot, 'Summarize the week.', `Sign-ups rose.\n\n${CHART}`);
    assert.equal(done.notificationAudience, 'internal');
    assert.equal(runCounts(done), false);
    const turn = await srv.nextRun((x) => isChief(x) && x.stdin.includes(`run ${done.id}`), "the Chief's turn about it");
    assert.doesNotMatch(turn.stdin, /holds a form/);
    srv.reply('Done.');
    for (const r of srv.runs().filter(isChief)) srv.release(r);
  } finally { srv.unhold(); await srv.stop(); }
});

test('a bot with kit:ui switched off is not told to draw a form for the Chief\'s test', async () => {
  const srv = await startServer();
  try {
    const bot = await makeBot(srv, { name: 'Flemish Tutor', emoji: '🇧🇪' });
    await srv.api(`/bots/${bot.id}`, { method: 'PUT', body: { disabledSkills: ['kit:ui'] } });
    const { rec } = await chiefRun(srv, bot, 'First step of the project.', 'Done.');
    assert.doesNotMatch(rec.system, /Your reply goes to the Chief of Staff, who tells the owner/);
    assert.doesNotMatch(rec.system, /draw one form/);
    srv.reply('Done.');
    for (const r of srv.runs().filter(isChief)) srv.release(r);
  } finally { srv.unhold(); await srv.stop(); }
});

test('a form in a failed or a still-open reply of the Chief\'s run does not address the owner', () => {
  const meta = { trigger: 'manual', startedBy: 'chief', status: 'success', notificationAudience: 'internal', result: `Test.\n\n${FORM}` };
  assert.equal(audience(meta), 'owner');
  assert.equal(audience({ ...meta, status: 'error' }), 'internal');
  assert.equal(audience({ ...meta, result: 'Words only.' }), 'internal');
  assert.equal(audience({ ...meta, result: `A button.\n\n${fence({ type: 'button', label: 'Go' })}` }), 'internal', 'a button is not an answer');
});
