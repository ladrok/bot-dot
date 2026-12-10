// A question in Needs you opens the chat at the message it is: the chat goes to it and marks it for a moment, the way
// a search match does (state.jump), also when that chat is already open beside the board.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const at = '2026-12-01T09:00:00Z';

test('server: the Chief\'s question names its place in the whole chat, however many messages the update left out', () => {
  const { overview } = require('../lib/project-overview');
  const c = { id: 'p', bots: [] };
  const ask = { role: 'chief', text: 'Delete the test bots?', questions: ['Delete the test bots?'], at };
  const messages = [{ role: 'owner', text: 'Hi', at }, { role: 'chief', text: 'Hello', at }, ask];
  const of = (chief) => overview(c, { bots: [], chief: { chatId: 'c1', name: 'Chief', messages, ...chief } }).blockers.find((x) => x.state === 'asks');
  assert.equal(of({}).index, 2, 'the message\'s place, as the chat\'s own offset counts');
  assert.equal(of({ indexes: [0, 4, 6] }).index, 6, 'with messages left out, the place they had in the chat');
  assert.equal(of({ messages: [...messages, { role: 'chief', projectUpdate: 'k', text: 'Update', at }] }).index, 2, 'a project update is no message of the question');
});

test('server: a bot\'s and a team chat\'s question are their run, which the chats go to', () => {
  const { overview } = require('../lib/project-overview');
  const r = overview({ id: 'p', bots: ['b'], teams: [{ id: 't', bots: ['b'] }] }, {
    bots: [{ id: 'b', name: 'Manager' }],
    asks: new Map([['b', { text: 'Clean up?', runId: 'run-1', at }]]),
    groups: [{ id: 'g', team: 't', asks: { runId: 'run-2', botId: 'b', botName: 'Manager', text: 'Publish?', at } }],
  });
  assert.deepEqual(r.blockers.map((x) => [x.id, x.botId, x.groupId]), [['run-1', 'b', undefined], ['run-2', 'b', 'g']]);
});

test('server: the project snapshot gives the overview the place each message had before an update left some out', () => {
  const src = read('lib', 'routes', 'company.js');
  assert.match(src, /indexes: \(chat\?\.messages \|\| \[\]\)\.map\(\(m, i\) => i\)\.filter\(\(i\) => !excluded\.has\(i\)\)/);
});

function page() {
  const ctx = {
    state: { jump: null }, botById: () => undefined, botFigure: () => '', CHIEF_COLOR: '#d85a30', Figure: { CHIEF: {} }, tr: (s) => s,
    esc: (s) => String(s), mdPreview: (s) => String(s), ago: () => 'now', setInterval: () => 0, document: {}, Company: {}, Files: {},
    opened: [], Dock: { openChief(id) { ctx.opened.push(['chief', id, ctx.state.jump]); } },
    setView(v, id) { ctx.opened.push([v, id, ctx.state.jump]); },
  };
  vm.createContext(ctx);
  vm.runInContext(`${read('public', 'project-overview.js')}\nthis.ProjectOverview = ProjectOverview;`, ctx);
  return ctx;
}
// The rows of an HTML string as the clicks find them: each tag with a data-po-* attribute becomes an element.
function rowsOf(html) {
  return [...html.matchAll(/<div class="po-row[^>]*>/g)].map((m) => {
    const dataset = {};
    for (const [, k, v] of m[0].matchAll(/data-po-([a-z]+)(?:="([^"]*)")?/g)) dataset[`po${k[0].toUpperCase()}${k.slice(1)}`] = v ?? '';
    return { dataset, closest: () => null };
  });
}
function click(ctx, html) {
  const rows = rowsOf(html);
  const key = (sel) => sel.replace(/^\[data-po-/, 'po').replace(/\]$/, '').replace(/^po(.)/, (_, c) => `po${c.toUpperCase()}`);
  const root = { querySelector: () => null, querySelectorAll: (sel) => rows.filter((r) => key(sel) in r.dataset) };
  ctx.ProjectOverview.wire(root, { folder: null });
  rows.forEach((r) => r.onclick?.({ target: { closest: () => null } }));
}

test('web: a question\'s row carries its message, and a tap sets state.jump before the chat opens', () => {
  const ctx = page();
  const PO = ctx.ProjectOverview;
  assert.match(PO.rows([{ id: 'run-1', botId: 'b1', name: 'Manager', state: 'asks', text: 'Clean up?' }]), /data-po-bot="b1" data-po-run="run-1"/);
  assert.match(PO.rows([{ id: 'run-2', groupId: 'g1', botId: 'b1', name: 'Team', state: 'asks' }]), /data-po-group="g1" data-po-run="run-2"/);
  assert.match(PO.rows([{ id: 'chief', chatId: 'c1', name: 'Chief', state: 'asks', index: 0 }]), /data-po-chief="c1" data-po-index="0"/);
  assert.doesNotMatch(PO.rows([{ id: 'chief', chatId: 'c1', name: 'Chief', state: 'asks' }]), /data-po-index/, 'an older server sends no place: the chat only opens');
  assert.doesNotMatch(PO.rows([{ id: 'r', botId: 'b1', name: 'Coder', state: 'failed' }]), /data-po-run/, 'only a question stands for one message');

  click(ctx, PO.rows([{ id: 'run-1', botId: 'b1', name: 'Manager', state: 'asks', text: 'Clean up?' }]));
  click(ctx, PO.rows([{ id: 'run-2', groupId: 'g1', botId: 'b1', name: 'Team', state: 'asks' }]));
  click(ctx, PO.rows([{ id: 'chief', chatId: 'c1', name: 'Chief', state: 'asks', index: 4 }]));
  click(ctx, PO.rows([{ id: 'chief', chatId: 'c2', name: 'Chief', state: 'asks' }]));
  const seen = ctx.opened.map(([view, id, jump]) => [view, id, jump && { ...jump, bot: jump.bot && { ...jump.bot }, group: jump.group && { ...jump.group } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [
    ['bot', 'b1', { runId: 'run-1', bot: { id: 'b1' }, boardQuestion: true }],
    ['group', 'g1', { runId: 'run-2', group: { id: 'g1' } }],
    ['chief', 'c1', { chatId: 'c1', index: 4 }],
    ['chief', 'c2', null],
  ]);
});

test('web: a bot\'s chat that is open already goes to the run, as one that opens does', () => {
  const src = read('public', 'bot-chat.js');
  const draw = src.slice(src.indexOf('function renderBotChat('), src.indexOf('// What was typed and not sent'));
  const sig = draw.indexOf('if (root.dataset.sig !== sig) {');
  const jump = draw.indexOf('state.jump?.runId && state.jump.bot?.id === bot.id');
  assert.ok(sig > 0 && jump > sig);
  // The block drawn only when the chat changed ends before the jump: an unchanged chat is the same case.
  const between = draw.slice(sig, jump);
  const depth = [...between].reduce((d, ch) => d + (ch === '{') - (ch === '}'), 0);
  assert.equal(depth, 0, 'the jump is outside the block that draws a changed chat');
  assert.ok(src.includes('From a search match or a question in Needs you'));
});

test('Android: a question\'s row sets the jump the bot\'s and the Chief\'s chat consume', () => {
  assert.match(read('android', 'app', 'src', 'main', 'java', 'dev', 'botdot', 'app', 'ui', 'ProjectOverview.kt'), /ui\.app\.jump = x\.jump\(\)/);
  assert.match(read('android', 'shared', 'src', 'commonMain', 'kotlin', 'dev', 'botdot', 'app', 'data', 'ProjectOverview.kt'), /val index: Int\? = null/);
});
