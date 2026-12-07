// "@all" in a message of the Project Manager's (#2027, ADR 019 "Amended by #2027", ADR 217): the owner's "@all" counts
// anywhere in the message, the Project Manager's only at its very start (the rule of #124), since its prose is written
// by Claude and a stray "@all" in it must not wake every member and skip the team's lead. A message of its that names
// nobody goes to the team's lead, as before. Unit-style, on a scratch data folder and the stand-in for Claude
// (test/fixtures/fake-claude.js), as test/group-runs-unit.test.js: no route sends a message as the Project Manager.
process.env.BOT_DOT_RUNS_MAX = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-group-all-pm-'));
const out = path.join(dir, 'fake');
fs.mkdirSync(out);
Object.assign(process.env, {
  BOT_DOT_DATA: path.join(dir, 'data'), BOT_DOT_VAULT_KEY_FILE: path.join(dir, 'vault.key'), BOT_DOT_SEPARATE_USERS: '0',
  CLAUDE_BIN: path.join(__dirname, 'fixtures', 'fake-claude.js'), FAKE_OUT: out, HOME: path.join(dir, 'home'), BOT_DOT_GROUP_ROUTER: 'off',
});
fs.mkdirSync(process.env.HOME);

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../lib/bots');
const { togetherText } = require('../lib/group-chat');

after(() => { B.stopAllRuns(); fs.rmSync(dir, { recursive: true, force: true }); });

test('for the Project Manager "@all" counts only at the very start, then a space, a line or its end; for the owner it counts anywhere', () => {
  const pm = { pm: true };
  assert.equal(togetherText('@all what is the status?', pm), 'what is the status?');
  assert.equal(togetherText('@All', pm), '');
  for (const t of ['Hey @all, where does this stand?', 'Thanks @ALL', '@all, look', '@allison look', 'Hello', '']) assert.equal(togetherText(t, pm), null, t);
  assert.equal(togetherText('Hey @all, where does this stand?'), 'Hey @all, where does this stand?', "the owner's");
});

test("a Project Manager's message with \"@all\" further in goes to the team's lead as before; one that starts with it goes to every member", () => {
  const [lead, coder, writer] = ['PM Lead', 'PM Coder', 'PM Writer'].map((name) => B.bots.create({ name, emoji: '🤖', prompt: `Do the work of ${name}.` }));
  B.groups.syncTeams([{ id: 'team-pm-all', name: 'Ops', bots: [lead.id, coder.id, writer.id], lead: lead.id }]);
  const team = B.groups.list().find((g) => g.team === 'team-pm-all');
  assert.ok(team, "the team's chat");
  const mid = B.groupChat.send(team.id, { text: 'Please check @all of the open items, then report.', pm: 'chat-1' });
  assert.deepEqual([mid.together, mid.to], [undefined, [lead.id]], 'a mention of everyone in prose is none: it goes to the lead');
  const first = B.groupChat.send(team.id, { text: '@all report where you stand.', pm: 'chat-1' });
  assert.deepEqual([first.together, first.to], [true, [lead.id, coder.id, writer.id]]);
  // The owner's message with "@all" further in is for every member at once.
  const owner = B.groupChat.send(team.id, { text: 'Hey @all, where does this stand?' });
  assert.deepEqual([owner.together, owner.to], [true, [lead.id, coder.id, writer.id]]);
});
