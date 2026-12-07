// What a message invokes, drawn as a chip on the web page (Mentions.commandMark): a skill it runs or "/btw" at the
// start of the owner's bubble, the rest as typed. escMentions and markOf are cut out of public/app.js and run with
// public/mentions.js as the page loads it; the rules themselves are the table's (test/fixtures/mentions.json).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { cut } = require('./web-page');
const table = require('./fixtures/mentions.json');

function page(features = ['skill-commands']) {
  const ctx = vm.createContext({
    String, state: { features },
    esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    botLabel: (b) => `[${b.name}]`,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'mentions.js'), 'utf8'), ctx);
  vm.runInContext(`const mentionCtx = (chat) => (String(chat).startsWith('group:') ? { chat, ...${JSON.stringify(table.worlds.group)}, allAnywhere: state.features.includes('group-all-anywhere') } : { chat, ...${JSON.stringify(table.worlds.team)} });
    ${cut('function escMentions(text, chat, pmText = false)', '// What mentions match against')}
    this.escMentions = escMentions; this.boxMarks = boxMarks;`, ctx);
  return ctx;
}

test('web: a skill and "/btw" at the start of your bubble are chips, the rest as typed', () => {
  const draw = page().escMentions;
  assert.equal(draw('/weekly-report for May', 'fleet'), '<span class="cmd">/weekly-report</span> for May');
  assert.equal(draw('/btw check also the backups', 'fleet'), '<span class="cmd">/btw</span> check also the backups');
  assert.equal(draw('  /BTW <b>', 'chief'), '  <span class="cmd">/BTW</span> &lt;b>');
  assert.equal(draw('/btw ask @FleetDoctor', 'todo'), '<span class="cmd">/btw</span> ask <span class="mention" title="@FleetDoctor">[Fleet Doctor]</span>');
});

test('web: anything else stays plain text', () => {
  const draw = page().escMentions;
  assert.equal(draw('/tone please', 'fleet'), '/tone please', 'a skill the bot has not');
  assert.equal(draw('/digest', 'chief'), '/digest', 'the Chief chat runs no skill');
  assert.equal(draw('/btw hi', 'group:g1'), '/btw hi', 'a group');
  assert.equal(draw('hello /btw', 'fleet'), 'hello /btw');
  assert.equal(page([]).escMentions('/digest now', 'fleet'), '/digest now', 'a botdot that runs no "/"');
});

// "@all" wherever it stands in a group's chat is a message for every member at once (#2027): marked in the message
// box and tinted in your bubble; the rule itself is the table's (togethers).
test('web: "@all" is tinted in your bubble wherever it stands in a group, and nowhere else', () => {
  const draw = page(['group-all', 'group-all-anywhere']).escMentions;
  assert.equal(draw('Hey @all, where does this stand?', 'group:g1'), 'Hey <span class="mention tint">@all</span>, where does this stand?');
  assert.equal(draw('@all hi', 'group:g1'), '<span class="mention tint">@all</span> hi');
  assert.equal(draw('@Ana and @all', 'group:g1'), '<span class="mention" title="@Ana">[Ana]</span> and <span class="mention tint">@all</span>');
  assert.equal(draw('Type `@all` or mail@all.example', 'group:g1'), 'Type `@all` or mail@all.example', 'code and an address are text');
  assert.equal(draw('Hey @all', 'fleet'), 'Hey @all', 'a bot\'s own chat');
  // The Project Manager's message (ADR 217): "@all" is marked only at its very start, then a space, a line or its end, as the server reads it.
  assert.equal(draw('@all report where you stand.', 'group:g1', true), '<span class="mention tint">@all</span> report where you stand.');
  assert.equal(draw('Please check @all of the open items', 'group:g1', true), 'Please check @all of the open items');
  assert.equal(draw('@all, report', 'group:g1', true), '@all, report');
});

test('web: on a botdot with group-all but not group-all-anywhere only the "@all" at the very start is marked, in the bubble and in the box', () => {
  const p = page(['group-all']);
  assert.equal(p.escMentions('@all hi', 'group:g1'), '<span class="mention tint">@all</span> hi');
  assert.equal(p.escMentions('Hey @all, where does this stand?', 'group:g1'), 'Hey @all, where does this stand?');
  assert.equal(p.escMentions('@all, hi', 'group:g1'), '@all, hi');
  const marks = (text) => JSON.parse(JSON.stringify(p.boxMarks(text, 'group:g1'))).map(({ text: t, start, end }) => [t, start, end]);
  assert.deepEqual(marks('@all and @all'), [['@all', 0, 4]]);
  assert.deepEqual(marks('Hey @all'), []);
});

test('web: the message box marks "@all" behind its text, wherever it stands in a group', () => {
  const { boxMarks } = page(['group-all', 'group-all-anywhere']);
  const marks = (text, chat = 'group:g1') => JSON.parse(JSON.stringify(boxMarks(text, chat))).map(({ text: t, start, end }) => [t, start, end]);
  assert.deepEqual(marks('Hey @all, and @ALL'), [['@all', 4, 8], ['@ALL', 14, 18]]);
  assert.deepEqual(marks('@all, now'), [['@all', 0, 4]]);
  assert.deepEqual(marks('plain words'), []);
  assert.deepEqual(marks('Read @[project:Site/a.md] and tell @all'), [['@[project:Site/a.md]', 5, 25], ['@all', 35, 39]], 'a file mentioned stays marked too');
  assert.deepEqual(marks('Hey @all', null), [], 'no chat, no mark');
  assert.deepEqual(marks('Hey @all', 'fleet'), [], 'a bot\'s own chat');
});
