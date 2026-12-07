// The whole prompt a member's turn reaches Claude with, pinned byte for byte (#2058, the last step of #2029): the
// appended system prompt and the message on stdin, as the stand-in for Claude (test/fixtures/fake-claude.js) is given
// them, for the turns lib/bots.js starts for a group: in a group of the owner's and in a team's chat, a first turn,
// one handed on by a member, and one that carries on after the owner's OK. It runs against lib/bots.js itself, so the
// words of what a turn is told (the turn's note, the chat, the group's notes, the bots outside the group a member may
// ask) are checked where they are put together, whichever file that is: they must not change when the code that
// puts them together moves. Kept in test/fixtures/group-turn-prompts.json.
//
// What differs from run to run is made the same first: the ids of bots, groups, messages and runs, the mark of the
// chat (ADR 020), the workspace and data folders, and every moment. `BOT_DOT_UPDATE_FIXTURES=1` writes the
// fixture again, and then only a change to what a turn is told belongs in the diff. Its lines are kept once each, as
// in test/fixtures/group-turn-notes.json, so that a changed word shows once.
process.env.BOT_DOT_RUNS_MAX = '1';
process.env.TZ = 'UTC'; // the prompts say what the time is where the server is
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-group-turn-prompts-'));
const out = path.join(dir, 'fake');
fs.mkdirSync(out);
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), BOT_DOT_GROUP_ROUTER: 'off', BOT_DOT_GROUP_NOTES: 'off',
});
fs.mkdirSync(process.env.HOME);

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./helpers');
const B = require('../lib/bots');

const FIXTURE = path.join(__dirname, 'fixtures', 'group-turn-prompts.json');
const UPDATE = process.env.BOT_DOT_UPDATE_FIXTURES === '1';
const taken = {}; // scenario -> the prompt's lines
const wanted = UPDATE || !fs.existsSync(FIXTURE) ? null : JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
after(() => {
  B.stopAllRuns();
  fs.rmSync(dir, { recursive: true, force: true });
  if (!UPDATE) return;
  const lines = [...new Set(Object.values(taken).flat())];
  const at = new Map(lines.map((l, i) => [l, i]));
  const prompts = Object.fromEntries(Object.entries(taken).map(([key, text]) => [key, text.map((l) => at.get(l))]));
  fs.writeFileSync(FIXTURE, `${JSON.stringify({ lines, prompts }, null, 1).replace(/\[\n\s+(\d[\d,\s]*)\n\s+\]/g, (_, nums) => `[${nums.replace(/\s+/g, ' ').trim()}]`)}\n`);
});

const ended = (id) => waitFor(() => { const m = B.readMeta(id); return m && m.status !== 'running' ? m : null; }, { what: `run ${id} to end` });
const reply = (bot, text) => fs.writeFileSync(path.join(out, `result-${bot.name}.txt`), text);
const runsOf = (bot) => fs.readdirSync(out).filter((f) => /^run-.*\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'))).filter((r) => r.who === bot.name).sort((a, b) => a.at - b.at);

// Every bot, group and run is told apart by the name it is given here, the rest of what differs is cut out.
const ids = new Map();
const known = (id, name) => ids.set(id, name);
function plain(text) {
  let s = String(text);
  for (const [id, name] of ids) s = s.split(id).join(`<${name}>`);
  return s
    .split(dir).join('<dir>')
    .replace(/\b\d{14}-[0-9a-f]{6}\b/g, '<run>')
    .replace(/^- \[[0-9a-f]{8}\] /gm, '- [<note>] ')
    .replace(/\[botdot [0-9a-f]{16} /g, '[botdot <mark> ')
    .replace(/\b[0-9a-f]{16}\b/g, '<mark>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, '<at>')
    .replace(/\bNow: \w+ \d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g, 'Now: <now>')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '<day>')
    .replace(/<day> \d{2}:\d{2}\b/g, '<day> <time>');
}
// What a run was given, as the stand-in kept it: the system prompt and the message.
const promptOf = (run) => `--- system ---\n${plain(run.system)}\n--- stdin ---\n${plain(run.stdin)}\n`;
function pin(key, run) {
  const text = promptOf(run).split('\n');
  taken[key] = text;
  if (UPDATE) return;
  // The lines that differ, not the two prompts: each is long.
  const was = wanted.prompts[key].map((i) => wanted.lines[i]);
  const differ = [];
  for (let i = 0; i < Math.max(was.length, text.length) && differ.length < 6; i++) if (was[i] !== text[i]) differ.push(`line ${i + 1}\n  was: ${was[i]}\n  now: ${text[i]}`);
  assert.deepEqual(differ, [], `the prompt of "${key}" is not what it was`);
}

const nameBots = (names) => names.map((name) => { const bot = B.bots.create({ name, emoji: '🤖', description: `${name} does its part.`, prompt: `Do the work of ${name}.` }); known(bot.id, name); return bot; });
const lastIn = (bot, n) => waitFor(() => (runsOf(bot).length >= n ? runsOf(bot)[n - 1] : null), { what: `run ${n} of ${bot.name}` });
const turnsOf = (groupId) => B.listRuns({ groupId, limit: 100 });
const settled = (group, id) => waitFor(() => {
  const m = B.groupChat.get(group.id, id);
  return m && !B.groupChat.working(group.id).length && !m.next?.length && !m.waitsFor?.length ? m : null;
}, { what: `the line of message ${id} to end` });

// The bot outside both groups, which the members may ask (ADR 219): the part of a turn's prompt that names it is
// among the words that move.
let outsider;
test('the turns of a group of the owner\'s: a first turn, a handed-on one and one that carries on after the owner\'s OK', async () => {
  const [ann, bob, cy] = nameBots(['Ann', 'Bob', 'Cy']);
  outsider = nameBots(['Outsider'])[0];
  B.bots.update(ann.id, { mayMessage: [outsider.id] });
  const group = B.groups.create({ name: 'Dev', members: [ann.id, bob.id, cy.id] });
  known(group.id, 'group');
  // What was settled earlier in the chat (ADR 139): a turn reads it above the chat.
  B.groupNotes.add(group.id, { kind: 'decision', text: 'The switch is in the settings page, not in the header.' });
  B.groupNotes.add(group.id, { kind: 'open', text: 'Does the switch need a keyboard shortcut?', by: 'bot', bot: bob.id });
  reply(ann, 'The switch goes in the settings page. @Bob please write the change.');
  reply(bob, 'Written. Nothing more to add.');
  const sent = B.groupChat.send(group.id, { text: '@Ann the settings page needs a dark mode switch' });
  known(sent.id, 'message');
  await settled(group, sent.id);
  pin('a group of the owner\'s / a first turn', await lastIn(ann, 1));
  pin('a group of the owner\'s / a handed-on turn', await lastIn(bob, 1));

  // A message for everyone at once, and one that names nobody and goes to the member that spoke last.
  reply(ann, 'PASS');
  reply(bob, 'PASS');
  reply(cy, 'PASS');
  const all = B.groupChat.send(group.id, { text: '@all where does this stand?' });
  known(all.id, 'message-all');
  await settled(group, all.id);
  pin('a group of the owner\'s / a turn of a message for everyone', await lastIn(cy, 1));

  // The run that carries on after the owner's OK is a turn of the same group, for the same message.
  const stopped = turnsOf(group.id).find((r) => r.botId === bob.id && r.groupMessageId === sent.id);
  assert.ok(stopped, "Bob's turn");
  reply(bob, 'Written again. Nothing more to add.');
  const asked = new Date().toISOString();
  assert.equal(B.carryOn({ run: B.readMeta(stopped.id), who: 'owner', at: asked, asked }, { allowed: ['web access'] }), 'started');
  const carried = await waitFor(() => turnsOf(group.id).find((r) => r.continues === stopped.id && r.status !== 'running'), { what: 'the run that carries on' });
  known(carried.id, 'carried');
  const n = runsOf(bob).length;
  pin('a group of the owner\'s / a turn that carries on after the owner\'s OK', await lastIn(bob, n));
});

test('the turns of a team\'s chat: a first turn, a handed-on one and one that carries on after the owner\'s OK', async () => {
  const [lead, coder] = nameBots(['Lead', 'Coder']);
  B.groups.syncTeams([{ id: 'team-prompts', name: 'Ops', bots: [lead.id, coder.id], lead: lead.id }]);
  const team = B.groups.list().find((g) => g.team === 'team-prompts');
  known(team.id, 'team');
  reply(lead, 'Splitting it. @Coder the change is yours.');
  reply(coder, 'Done. Nothing more to add.');
  const sent = B.groupChat.send(team.id, { text: 'Please add a dark mode switch to the settings page.' });
  known(sent.id, 'message');
  await settled(team, sent.id);
  pin("a team's chat / a first turn, for the lead", await lastIn(lead, 1));
  pin("a team's chat / a handed-on turn", await lastIn(coder, 1));

  const stopped = turnsOf(team.id).find((r) => r.botId === coder.id && r.groupMessageId === sent.id);
  assert.ok(stopped, "Coder's turn");
  reply(coder, 'Done again. Nothing more to add.');
  const asked = new Date().toISOString();
  assert.equal(B.carryOn({ run: B.readMeta(stopped.id), who: 'owner', at: asked, asked }, { allowed: ['web access'] }), 'started');
  await waitFor(() => turnsOf(team.id).find((r) => r.continues === stopped.id && r.status !== 'running'), { what: 'the run that carries on' });
  pin("a team's chat / a turn that carries on after the owner's OK", await lastIn(coder, runsOf(coder).length));
});
