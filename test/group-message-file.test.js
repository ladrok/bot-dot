// The file a group keeps of its messages is the contract of lib/group-message.js (#2056): one JSON object a message,
// whose fields a version of botdot that is older or newer reads as they stand, and which a restart reads back. Each
// scenario here drives a group's chat (lib/group-chat.js) through one way a message is written, with stand-ins for
// the bots' runs, and keeps the file as it stands after each step in test/fixtures/group-message-files.txt, byte for
// byte: the key order, every field and its value. What the fixtures hold was written by the code as it was before
// the message record was moved into its module, and they must not change with it.
//
// The clock is fixed and moves by a second a step; a message's id, which holds a random part, is the only thing
// the text is cleaned of (M1, M2 in the order they stand). `UPDATE_GROUP_MESSAGE_FILES=1` writes the fixtures again.
const { test, mock, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create, isPass } = require('../lib/group-chat');

const FIXTURES = path.join(__dirname, 'fixtures', 'group-message-files.txt');
const UPDATE = process.env.UPDATE_GROUP_MESSAGE_FILES === '1';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-group-message-file-'));
const taken = new Map(); // "scenario / step" -> the file's text
const wanted = (() => {
  if (UPDATE || !fs.existsSync(FIXTURES)) return new Map();
  const parts = fs.readFileSync(FIXTURES, 'utf8').split(/^=== (.+) ===\n/m).slice(1);
  const out = new Map();
  for (let i = 0; i < parts.length; i += 2) out.set(parts[i], parts[i + 1]);
  return out;
})();

before(() => mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T09:00:00.000Z') }));
after(() => {
  mock.timers.reset();
  fs.rmSync(dir, { recursive: true, force: true });
  if (UPDATE) fs.writeFileSync(FIXTURES, [...taken].map(([key, text]) => `=== ${key} ===\n${text}`).join(''));
});

const settle = () => new Promise((resolve) => setImmediate(resolve));
const tick = () => mock.timers.tick(1000);

const BOTS = {
  a: { id: 'a', name: 'Ann', emoji: '🙂', color: '#111111', description: 'Leads.' },
  b: { id: 'b', name: 'Bob', emoji: '🧑‍💻', color: '#222222', description: 'Codes.' },
  c: { id: 'c', name: 'Cy', emoji: '🔎', color: '#333333', description: 'Reviews.' },
  d: { id: 'd', name: 'Dee', emoji: '🎨', color: '#444444', description: 'Draws.' }, // of the account, in no group
};
let counter = 0;

// A group, a chat on it and the stand-in for what lib/bots.js does with the runs of the turns: a run starts at once when
// its member is free and waits when it is not, and ends when the scenario says so (finish).
function world({ team = false, members = ['a', 'b', 'c'], route = null } = {}) {
  const id = `g${++counter}`;
  const group = { id, name: 'Dev', members: [...members], ...(team ? { team: true, lead: 'a' } : {}) };
  const file = path.join(dir, `${id}.json`);
  const records = new Map();
  const queue = new Map(); // runId -> { bot, turn }
  const paused = new Set();
  const answered = [];
  const out = { on: false }; // what the members run on is held (signed out)
  let nextRun = 0;
  let chat = null;
  const stamp = () => new Date().toISOString();
  const entry = (meta) => ({ ...meta, at: meta.endedAt || meta.startedAt, place: meta.endedAt || meta.startedAt, counts: meta.status !== 'running' && !meta.passed, asks: !!meta.choices });
  function start(bot, turn) {
    const meta = { id: turn.id, botId: bot.id, botName: bot.name, botEmoji: bot.emoji, botColor: bot.color, groupId: turn.groupId, groupMessageId: turn.groupMessageId, status: 'running', startedAt: stamp(), sentAt: turn.sentAt };
    records.set(meta.id, meta);
    chat.turnStarted({ ...meta });
  }
  const busy = (botId) => [...records.values()].some((r) => r.botId === botId && r.status === 'running');
  const deps = {
    groups: { get: (x) => (x === id ? group : null), list: () => [group], messagesFile: () => file, filesDir: () => null },
    bot: (x) => BOTS[x] || null,
    allBots: () => Object.values(BOTS),
    paused: (bot) => paused.has(bot.id),
    claudeOut: () => out.on,
    readAt: () => '1970-01-01T00:00:00.000Z',
    emit: () => {},
    route,
    ended: () => {},
    answered: (facts) => answered.push(facts),
    runs: {
      newId: () => `r${++nextRun}`,
      record: (x) => records.get(x) || null,
      waits: (x) => queue.has(x),
      atWork: () => [...records.values()].filter((r) => r.status === 'running'),
      turns: () => [...records.values()].map(entry),
      openingLine: () => null,
      workingLine: () => null,
      ask: (bot, turn) => { if (busy(bot.id)) { queue.set(turn.id, { bot, turn }); return 'queued'; } start(bot, turn); return 'started'; },
      failed: () => {},
      steer: () => { throw Object.assign(new Error('no'), { status: 409 }); },
      steering: () => null,
      steered: () => null,
      drop: (x) => queue.delete(x),
      drain: (botId) => { for (const [x, q] of queue) if (q.bot.id === botId && !busy(botId)) { queue.delete(x); start(q.bot, q.turn); } },
      stop: (x) => { setImmediate(() => finish(x, { status: 'stopped', result: '' })); },
      question: () => 'A question?',
      full: () => null,
      posted: (bot, p) => {
        records.set(p.id, { id: p.id, botId: bot.id, botName: bot.name, botEmoji: bot.emoji, botColor: bot.color, groupId: p.groupId, groupMessageId: p.groupMessageId, posted: true, status: 'success', startedAt: p.at, endedAt: p.at, result: p.text });
      },
    },
  };
  chat = create(deps);
  // A run ends (the way lib/bots.js ends one: its reply is read, then its line goes on) and its member is free for the next in its queue.
  function finish(runId, { result = '', status = 'success', choices } = {}) {
    const meta = records.get(runId);
    if (!meta || meta.status !== 'running') return;
    Object.assign(meta, { status, result, endedAt: stamp(), ...(status === 'success' && isPass(result) ? { passed: true } : {}), ...(choices ? { choices } : {}) });
    chat.turnRead({ ...meta });
    chat.turnEnded({ ...meta });
    deps.runs.drain(meta.botId);
  }
  const run = (botId) => [...records.values()].filter((r) => r.botId === botId && r.status === 'running').at(-1);
  const normalised = (text) => {
    const ids = new Map();
    return `${text.replace(/\d{14}-[0-9a-f]{6}/g, (m) => { if (!ids.has(m)) ids.set(m, `M${ids.size + 1}`); return ids.get(m); })}\n`; // the file has no last newline: each step ends with one
  };
  return {
    id, group, chat, paused, out, answered, records, deps,
    // The member at work answers.
    async reply(botId, result, extra) { const r = run(botId); assert.ok(r, `${botId} has a run at work`); tick(); finish(r.id, { result, ...extra }); await settle(); },
    // The file as it stands: kept under the step's name, and held to the fixture.
    async snap(scenario, step) {
      await settle();
      const key = `${scenario} / ${step}`;
      const text = normalised(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '(no file)\n');
      taken.set(key, text);
      if (!UPDATE) assert.equal(text, wanted.get(key), `${key}: the file is not what the fixture holds`);
    },
    async send(body) { tick(); const sent = await chat.send(id, body); await settle(); return sent; },
    // A run that is no turn of the message ends having named a member: the one that carried on after the owner's OK.
    carriedOn(botId, groupMessageId, result) {
      tick();
      const meta = { id: `r${++nextRun}`, botId, botName: BOTS[botId].name, botEmoji: BOTS[botId].emoji, botColor: BOTS[botId].color, groupId: id, groupMessageId, status: 'success', passed: false, startedAt: stamp(), endedAt: stamp(), result, continues: 'rX' };
      records.set(meta.id, meta);
      chat.turnRead({ ...meta });
      chat.turnEnded({ ...meta });
    },
  };
}

const idOf = (w) => JSON.parse(fs.readFileSync(w.deps.groups.messagesFile(), 'utf8')).map((m) => m.id);

test('an owner\'s message with no mention gives every member a turn, one after another', async () => {
  const w = world();
  await w.send({ text: 'The settings page needs a dark mode switch.', key: 'dark-1' });
  await w.snap('everyone', 'sent: the first turn started');
  await w.reply('a', 'I will write the issue.');
  await w.snap('everyone', 'Ann replied');
  await w.reply('b', 'PASS');
  await w.snap('everyone', 'Bob passed');
  await w.reply('c', 'I will review it.');
  await w.snap('everyone', 'every turn ended');
});

test('a message every member passes on keeps who had nothing to add', async () => {
  const w = world();
  await w.send({ text: 'Any news?' });
  for (const b of ['a', 'b', 'c']) await w.reply(b, 'PASS');
  await w.snap('all-pass', 'the line ended with no reply');
});

test('a message that names a member gives it the turn alone', async () => {
  const w = world();
  await w.send({ text: '@Bob please take a look.' });
  await w.snap('mention', 'sent');
  await w.reply('b', 'Looked.');
  await w.snap('mention', 'ended');
});

test('a mention of a member that is paused and of a bot that is no member is kept as no turn', async () => {
  const w = world();
  w.paused.add('c');
  await w.send({ text: '@Cy and @Dee, please look.' });
  await w.snap('paused-mention', 'sent: Cy paused, Dee no member');
  await w.send({ text: '@Bob @Cy please both.' });
  await w.snap('paused-mention', 'sent: Bob named beside the paused Cy');
});

test('"@all" gives every member a turn at once and hands on to nobody', async () => {
  const w = world();
  await w.send({ text: '@all what do you think?' });
  await w.snap('at-all', 'sent: all at once');
  await w.reply('b', 'Fine. @Cy agree?');
  await w.snap('at-all', 'Bob replied naming Cy');
  await w.reply('a', 'Fine.');
  await w.reply('c', 'PASS');
  await w.snap('at-all', 'every turn ended');
});

test('"@all" in the middle of a message stays in its text', async () => {
  const w = world();
  await w.send({ text: 'Hello team, @all please say hi' });
  await w.snap('at-all-anywhere', 'sent');
  for (const b of ['a', 'b', 'c']) await w.reply(b, 'hi');
  await w.snap('at-all-anywhere', 'ended');
});

test('the router picks the members it is for', async () => {
  const w = world({ route: async () => ({ picked: ['c', 'b'], ms: 12.4, by: 'haiku' }) });
  const sent = w.chat.send(w.id, { text: 'Please review the diff.' });
  await w.snap('router-picked', 'sent: being sorted (the router has not answered)');
  await sent;
  await w.snap('router-picked', 'the router answered');
  await w.reply('c', 'Reviewed.');
  await w.reply('b', 'PASS');
  await w.snap('router-picked', 'ended');
});

test('the router reads a message as for everyone, or cannot place it', async () => {
  let answer = { fell: 'everyone', ms: 3, by: 'jev' };
  const w = world({ route: async () => answer });
  await w.send({ text: 'Thoughts, everyone?' });
  await w.snap('router-fell', 'everyone: every member has the turn');
  for (const b of ['a', 'b', 'c']) await w.reply(b, b === 'b' ? 'Hm.' : 'PASS');
  // No member has spoken last but Bob, who did.
  answer = { fell: 'unsure', ms: 8, by: 'haiku' };
  await w.send({ text: 'And what next?' });
  await w.snap('router-fell', 'unsure: the member that spoke last has the turn alone');
  await w.reply('b', 'Next is the test.');
  answer = { fell: 'late', ms: 5000 };
  await w.send({ text: 'Why that?' });
  await w.snap('router-fell', 'late: the member that spoke last again');
  await w.reply('b', 'Because.');
  w.paused.add('b');
  answer = { fell: 'failed' };
  await w.send({ text: 'And now?' });
  await w.snap('router-fell', 'failed with the member that spoke last paused: every member');
});

test('with nobody that spoke last, and a router that fails, every member has the turn', async () => {
  const w = world({ route: async () => { throw new Error('down'); } });
  await w.send({ text: 'First of all?' });
  await w.snap('router-failed', 'failed: every member');
});

test('a router\'s answer a restart lost goes as one it could not place', async () => {
  const w = world({ route: () => new Promise(() => {}) });
  await w.send({ text: 'Anyone there?' });
  await w.snap('router-restart', 'sent: being sorted');
  const second = create(w.deps);
  second.resume();
  await w.snap('router-restart', 'a restart read it as one the router could not place');
});

test('in a team\'s chat a message that names nobody goes to the lead, who ends with the team\'s answer', async () => {
  const w = world({ team: true });
  await w.send({ text: 'Plan the release.' });
  await w.snap('team-lead', 'sent: to the lead');
  await w.reply('a', 'Bob, take the build, and Cy the notes. @Bob @Cy');
  await w.snap('team-lead', 'the lead handed on');
  await w.reply('b', 'Built.');
  await w.snap('team-lead', 'Bob replied');
  await w.reply('c', 'Noted.');
  await w.snap('team-lead', 'Cy replied: the lead has the last word');
  await w.reply('a', 'The release is ready.');
  await w.snap('team-lead', 'the lead\'s last word ended the line: the team\'s answer');
});

test('the lead\'s last word waits in the line while Claude is signed out', async () => {
  const w = world({ team: true });
  await w.send({ text: 'Plan the release.' });
  await w.reply('a', 'Bob and Cy, go. @Bob @Cy');
  await w.reply('b', 'Built.');
  w.out.on = true;
  await w.reply('c', 'Noted.');
  await w.snap('team-closing-held', 'the lead is to have the last word, and Claude is signed out');
  w.out.on = false;
  w.chat.resume();
  await w.snap('team-closing-held', 'signed in again: the lead\'s last word started');
  await w.reply('a', 'Ready.');
  await w.snap('team-closing-held', 'ended');
});

test('in a team\'s chat a message the router cannot place goes to the lead, after the member whose question is open', async () => {
  const w = world({ team: true, route: async () => ({ fell: 'unsure', ms: 4 }) });
  await w.send({ text: 'What is the plan?' });
  await w.snap('team-router', 'the router could not place it: the lead');
  await w.reply('a', 'The plan is X.');
  await w.snap('team-router', 'ended');
});

test('a member\'s post names the members it hands on to, or gives no turn', async () => {
  const w = world();
  const posted = w.chat.post(w.id, BOTS.b, { text: '@Cy the build is green, please look. `@Ann` is code.' });
  await w.snap('post', 'a post that names Cy');
  assert.deepEqual(posted.named, ['Cy']);
  await w.reply('c', 'Looked.');
  await w.snap('post', 'Cy replied');
  tick();
  w.chat.post(w.id, BOTS.a, { text: 'Nothing to name here.' });
  await w.snap('post', 'a post that names nobody: done at once');
});

test('the Project Manager\'s message is the Chief\'s, as the lead and for the web', async () => {
  const w = world();
  await w.send({ text: 'Ship the fix today.', pm: 'chief:one', as: 'a', web: true });
  await w.snap('pm', 'sent');
  for (const b of ['a', 'b', 'c']) await w.reply(b, b === 'a' ? 'On it.' : 'PASS');
  await w.snap('pm', 'ended: its answer goes back to the Chief chat');
  assert.equal(w.answered.length, 1);
  await w.send({ text: '@all status?', pm: 'chief:one' });
  await w.snap('pm', '"@all" at its start: every member at once');
  await w.send({ text: 'Everyone @all: status?', pm: 'chief:two' });
  await w.snap('pm', '"@all" further in its text is no mention of everyone');
});

test('a reply names a member and hands the work on to it', async () => {
  const w = world();
  await w.send({ text: '@Ann write it up.' });
  await w.reply('a', 'Done. @Bob please review.');
  await w.snap('hand-on', 'Ann handed on to Bob');
  await w.reply('b', 'Reviewed. @Cy and @Ann too.');
  await w.snap('hand-on', 'Bob named Cy and Ann');
  await w.reply('a', 'Thanks.');
  await w.reply('c', 'PASS');
  await w.snap('hand-on', 'ended');
});

test('a reply of a run that carried on opens an ended line again', async () => {
  const w = world();
  await w.send({ text: 'Anything?' });
  for (const b of ['a', 'b', 'c']) await w.reply(b, 'PASS');
  await w.snap('hand-on-again', 'ended with nobody having anything to add');
  const [m1] = idOf(w);
  w.carriedOn('a', m1, 'I went on after your yes. @Bob please check.');
  await w.snap('hand-on-again', 'a run that carried on handed on: the line is open');
  await w.reply('b', 'Checked.');
  await w.snap('hand-on-again', 'ended again');
});

test('what a reply named that gave no turn is kept with it', async () => {
  const w = world();
  w.paused.add('c');
  await w.send({ text: '@Ann go.' });
  await w.reply('a', 'Handing to @Cy (paused) and @Dee (no member).');
  await w.snap('no-turn', 'a hand-on that gave no turn');
  tick();
  w.group.members = ['b', 'c'];
  w.carriedOn('a', idOf(w)[0], 'I left, @Bob does it.');
  await w.snap('no-turn', 'the writer had left the group');
});

test('the line stops after twelve replies, goes on with "Go on" and counts from one', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann start the ping-pong.' });
  for (let i = 0; i < 12; i++) await w.reply(i % 2 ? 'b' : 'a', i % 2 ? 'pong @Ann' : 'ping @Bob');
  await w.snap('limit', 'twelve replies: the line stopped');
  tick();
  const on = await w.send({ text: 'go on.' });
  assert.equal(on.wentOn, true);
  await w.snap('limit', '"Go on" typed');
  await w.reply('a', 'ping @Bob');
  await w.reply('b', 'PASS');
  await w.snap('limit', 'ended after it went on');
});

test('"Go on" for one message of the group', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann start.' });
  for (let i = 0; i < 12; i++) await w.reply(i % 2 ? 'b' : 'a', i % 2 ? 'pong @Ann' : 'ping @Bob');
  tick();
  const [m1] = idOf(w);
  assert.equal(w.chat.goOn(w.id, m1).length, 1);
  await w.snap('go-on-one', 'went on');
  assert.equal(w.chat.goOn(w.id, m1), null);
});

test('"Stop all" while a line stopped at the limit ends it', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann start.' });
  for (let i = 0; i < 12; i++) await w.reply(i % 2 ? 'b' : 'a', i % 2 ? 'pong @Ann' : 'ping @Bob');
  await w.snap('limit-stop-all', 'stopped at the limit');
  tick();
  w.chat.stopAll(w.id);
  await w.snap('limit-stop-all', 'Stop all');
});

test('"Stop all" ends a line that is going, and the turns after it never start', async () => {
  const w = world();
  await w.send({ text: 'Everyone, go.' });
  await w.reply('a', 'Started. @Cy later.');
  tick();
  const stopped = w.chat.stopAll(w.id);
  await w.snap('stop-all', 'Stop all with Bob at work and Cy in the line');
  assert.equal(stopped.stopped, 1);
  await settleStopped(w);
  await w.snap('stop-all', 'the run it stopped ended');
});
async function settleStopped(w) { await settle(); await settle(); }

test('"Stop all" leaves a message nobody has started', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann first.' });
  // Ann is at work: a second message to her waits for her turn.
  await w.send({ text: '@Ann second.' });
  await w.snap('stop-all-waiting', 'a second message waits behind the first');
  tick();
  w.chat.stopAll(w.id);
  await w.snap('stop-all-waiting', 'Stop all: the first is stopped, the second untouched');
  await settleStopped(w);
  await w.snap('stop-all-waiting', 'the stopped run ended: the second goes on');
});

test('a tapped answer of the owner is kept with the message as the question it answers', async () => {
  const w = world();
  await w.send({ text: '@Ann should I send it?' });
  await w.reply('a', 'Should I send it now?\n\n[[choices: Yes | No]]', { choices: ['Yes', 'No'] });
  await w.send({ text: 'Yes' });
  await w.snap('question', 'the owner answered with a button\'s word');
});

test('a line stopped at the limit whose members are all gone is over', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann start.' });
  for (let i = 0; i < 12; i++) await w.reply(i % 2 ? 'b' : 'a', i % 2 ? 'pong @Ann' : 'ping @Bob');
  await w.snap('members-changed', 'stopped at the limit with Ann in the line');
  tick();
  w.group.members = ['c'];
  w.chat.membersChanged();
  await w.snap('members-changed', 'its members left the group');
});

test('a message taken back leaves the file without it', async () => {
  const w = world({ members: ['a', 'b'] });
  await w.send({ text: '@Ann first.' });
  const second = await w.send({ text: '@Ann second.' });
  await w.snap('take-back', 'a second message waits');
  assert.equal(typeof w.chat.takeBack(w.id, second.id), 'object');
  await w.snap('take-back', 'taken back');
});
