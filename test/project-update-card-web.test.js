// A project update drawn as a card of the block kit on the web page (#1755, public/project-update.js): the head, the
// status pills, only the sections that have something, and the one faint line for the rest. Drawn in a browser by
// test/browser/project-updates.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, words } = require('./web-page');

const page = (extra = {}) => {
  const ctx = vm.createContext({
    ...words, esc,
    botById: (id) => (id === 'infra' ? { id, color: '#c98a2b', state: 'idle', outfit: null } : null),
    botFigure: (color, st, size, outfit, id) => `<div class="avatar head ${size}" data-bot="${id}"></div>`,
    chiefFigure: (size) => `<div class="avatar head ${size}" data-chief></div>`,
    msgTime: (iso) => `T(${iso})`,
    ProjectOverview: { head: (x) => (x.chatId ? '<div class="avatar head sm" data-chief></div>' : x.botId ? `<div class="avatar head sm" data-bot="${x.botId}"></div>` : '<span class="cf-you sm"></span>') },
    ...extra,
  });
  vm.runInContext(`${cut('function md(', '// Link bare web addresses after rendering')}\nthis.mdPreview = mdPreview;`, ctx);
  vm.runInContext(`${read('project-update.js')}\nthis.ProjectUpdate = ProjectUpdate;`, ctx);
  return ctx.ProjectUpdate;
};
const since = '2026-11-24T09:00:00.000Z';
const quiet = {
  project: { id: 'p1', name: 'Qwotz Development' }, since, summary: 'Nothing needs you, 2 in progress',
  pills: [{ level: 'ok', text: 'Nothing needs you' }, { level: 'ok', text: 'No blockers' }, { level: 'info', text: '2 in progress' }],
  needs: [], blockers: [], goals: [], done: [], decisions: [],
  work: [{ botId: 'infra', name: 'Infra Admin', text: 'Plan the **database** copy', state: 'working' }, { name: 'Mail', text: 'Decide on Brevo', state: 'planned' }],
  replies: [{ botId: 'infra', runId: 'r9', name: 'Infra Admin', text: 'Three new issues', at: '2026-11-25T08:41:00.000Z' }],
  quiet: 'Nothing marked done, no goal figures, no new decisions.',
};
const busy = {
  ...quiet, summary: '1 needs you, 1 blocker, 2 done, 2 in progress',
  pills: [{ level: 'warn', text: '1 needs you' }, { level: 'err', text: '1 blocker' }, { level: 'ok', text: '2 done' }, { level: 'info', text: '2 in progress' }],
  needs: [{ botId: 'infra', cardId: 'ask9', name: 'Infra Admin', text: 'May I sign in to staging?' }],
  blockers: [{ botId: 'infra', runId: 'r5', name: 'Infra Admin', text: 'No access to OVH' }],
  goals: [{ id: 'v1', name: 'Version 1.0', value: '4', of: 'of 6 steps', ratio: 4 / 6, level: 'ok' }, { id: 'i', name: 'Open issues', value: '19', of: '/ 10', ratio: 1, level: 'warn' }],
  done: [{ id: 'a', text: 'Groq removed (PR #708)' }, { id: 'b', text: 'QA tests written up' }],
  decisions: [{ id: 'd1', text: 'Mail goes through Brevo' }], quiet: undefined,
  work: [{ botId: 'infra', name: 'Infra Admin', text: 'Plan the copy', state: 'asks' }, { chatId: 'c1', name: 'Chief', text: 'Reading', state: 'working' }],
};

test('web: a quiet update is a head, three pills, what is in progress, the latest replies and one faint line', () => {
  const html = page().html(quiet);
  assert.match(html, /<span class="pu-title">Qwotz Development<\/span>/);
  assert.match(html, /<span class="pu-sub">Update since T\(2026-11-24T09:00:00.000Z\)<\/span>/);
  assert.match(html, /data-pu-project="p1"[^>]*>Board/);
  assert.deepEqual([...html.matchAll(/<span class="kit-pill (\w+)">([^<]*)<\/span>/g)].slice(0, 3).map((m) => [m[1], m[2]]), [['ok', 'Nothing needs you'], ['ok', 'No blockers'], ['info', '2 in progress']]);
  assert.match(html, /<h3>In progress <span class="n">2<\/span><\/h3>/);
  assert.match(html, /<h3>Latest replies <span class="n">1<\/span><\/h3>/);
  assert.doesNotMatch(html, /Needs you<|Blockers<|Goals<|>Done<|Decisions</, 'an empty section has no heading');
  assert.doesNotMatch(html, /kit-callout/);
  assert.match(html, /<p class="pu-quiet">Nothing marked done, no goal figures, no new decisions\.<\/p>/);
  assert.doesNotMatch(html, /This update uses recorded activity/);
  assert.match(html, /<span class="kit-pill info">Working<\/span>/);
  assert.match(html, /<span class="kit-pill plan">To-do<\/span>/);
  assert.match(html, /<strong>database<\/strong>/, "a row's text is Markdown drawn as a reply's preview");
});

test('web: a busy update has its callouts, goals with the kit bar, a tick per done item and its decisions', () => {
  const html = page().html(busy);
  const order = ['Needs you', 'Blockers', 'Goals', 'Done', 'In progress', 'Decisions', 'Latest replies'].map((h) => html.indexOf(`<h3>${h}`));
  assert.ok(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), `the sections stand in the order of the design: ${order}`);
  assert.match(html, /<div class="kit-callout warn" data-pu-need="ask9"><b class="pu-name">Infra Admin asks<\/b><p class="pu-call">May I sign in to staging\?<\/p><button type="button" class="btn primary" data-pu-card="ask9" data-pu-bot="infra">Open card<\/button><span class="pu-gone" hidden>This no longer waits for your OK\.<\/span><\/div>/);
  assert.match(html, /<div class="kit-callout err"><b class="pu-name">Infra Admin failed<\/b>[\s\S]*data-pu-bot="infra">Open chat<\/button>/);
  assert.match(html, /<span class="pu-value">4<small>of 6 steps<\/small><\/span>/);
  assert.match(html, /<div class="kit-bar"><i style="width:67%;--c:var\(--ok\)"><\/i><\/div>/);
  assert.match(html, /<div class="kit-bar"><i style="width:100%;--c:var\(--warn\)"><\/i><\/div>/);
  assert.equal([...html.matchAll(/<li><span class="pu-tick">/g)].length, 2);
  assert.match(html, /Mail goes through Brevo/);
  assert.match(html, /<span class="kit-pill warn">Asks<\/span>/);
  assert.doesNotMatch(html, /pu-quiet/, 'nothing is empty: no faint line');
});

test('web: a row opens the chat of its bot, its group or the Chief, and the card opens the card', () => {
  const html = page().html(busy);
  assert.match(html, /data-pu-chief="c1"/);
  const grouped = page().html({ ...quiet, replies: [{ groupId: 'g1', botId: 'infra', name: 'Team', text: 'x', at: since }] });
  assert.match(grouped, /data-pu-group="g1"/);
  assert.doesNotMatch(page().html({ ...quiet, replies: [], work: [{ name: 'Mail', text: 'Decide', state: 'planned' }] }), /data-pu-bot|data-pu-chief|data-pu-group/, 'a to-do of nobody opens nothing');
});

test('web: the card starts folded to its head and pills, and a tap unfolds the rest', () => {
  const { html } = page();
  const folded = html(busy, 'key-one');
  assert.match(folded, /<button type="button" class="pu-toggle" data-pu-toggle aria-expanded="false">/);
  assert.match(folded, /<div class="pu-body" hidden>/);
  assert.match(folded, /<div class="pu-pills">[\s\S]*<div class="pu-body" hidden>/, 'the pills stand above the folded part');
  assert.ok(folded.indexOf('class="pu-pills"') < folded.indexOf('class="pu-body"'));
  assert.doesNotMatch(folded, /pu-card[^>]*\bopen\b/);
  const { html: again, unfold } = page();
  unfold('key-one', true);
  const open = again(busy, 'key-one');
  assert.match(open, /aria-expanded="true"/);
  assert.doesNotMatch(open, /<div class="pu-body" hidden>/);
  assert.match(again(busy, 'key-two'), /aria-expanded="false"/, 'another update stays folded');
  assert.doesNotMatch(html({ ...quiet, work: [], replies: [], quiet: undefined }), /pu-toggle/, 'nothing to unfold: no toggle');
});

test('web: nothing a bot wrote becomes markup', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = page().html({ ...busy, project: { id: 'p"1', name: evil }, needs: [{ botId: 'in"fra', cardId: 'a"b', name: evil, text: evil }], blockers: [{ name: evil, text: `**${evil}**` }], work: [{ botId: 'infra', name: evil, text: `[x](javascript:alert(1)) ${evil}`, state: 'working' }], done: [{ id: 'a', text: evil }], decisions: [{ id: 'd', text: evil }], goals: [{ id: 'g', name: evil, value: evil, of: evil, ratio: 9, level: 'x" onclick="1' }], pills: [{ level: 'ok" onclick="1', text: evil }] });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /onclick|onerror="/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.match(html, /style="width:100%;--c:var\(--ok\)"/, 'a ratio is held to 0..100 and a level to the kit levels');
});

test('web: an update that is missing lists still draws, and a record without one is not a card', () => {
  const { html, of } = page();
  assert.match(html({ project: { id: 'p', name: 'X' }, summary: 'Nothing needs you', pills: [] }), /pu-title/);
  assert.equal(of({ update: null, result: 'Project update: X' }), null);
  assert.equal(of({ update: 'x' }), null);
  assert.equal(of({ update: { project: { name: 'X' } } })?.project.name, 'X');
});

test('web: the list says the outcome, not "Project update: <name>"', () => {
  const { preview } = page();
  assert.equal(preview({ kind: 'project-update', result: 'Project update: Qwotz\n\nMarked done…', update: quiet }), 'Nothing needs you, 2 in progress');
  assert.equal(preview({ kind: 'project-update', result: 'Project update: Qwotz' }), null, 'an older record keeps its text');
  assert.equal(preview({ result: 'Hello', update: quiet }), null, 'a reply is no update');
});

test('web: the card is drawn in the Project Manager\'s chat and the Chief chat, and the list reads its outcome', () => {
  const bot = read('bot-chat.js'), chief = read('chief.js'), list = read('list.js'), index = read('index.html');
  assert.match(bot, /ProjectUpdate\.of\(r\)/);
  assert.match(read('app.js'), /\.pu-name/, 'the callout title is no bot link');
  assert.match(chief, /ProjectUpdate\.of\(m\)/);
  assert.match(list, /ProjectUpdate\.preview\(r\)/, 'the list says the outcome');
  assert.ok(index.indexOf('<script src="/blocks.js"></script>') < index.indexOf('<script src="/project-update.js"></script>'));
});

test('web: a blocker with nowhere to go has no button, and the notes stand at the foot', () => {
  const html = page().html({ ...busy, blockers: [{ name: 'Members', text: 'HubSpot is not connected' }], notes: ['No new recorded team report: Ops.', 'Saved report unavailable for this update: <b>Sales</b>.'] });
  assert.match(html, /<div class="kit-callout err"><b class="pu-name">Members failed<\/b><p class="pu-call">HubSpot is not connected<\/p><\/div>/);
  assert.match(html, /<p class="pu-quiet pu-note">No new recorded team report: Ops\.<\/p>/);
  assert.match(html, /unavailable for this update: &lt;b&gt;Sales&lt;\/b&gt;\./, 'a note is text, never markup');
  assert.match(page().html({ ...quiet, work: [], replies: [], quiet: undefined, notes: ['No new recorded team report: Ops.'] }), /pu-toggle/, 'a card with only notes can unfold');
});

test('web: a question with no card is Open chat, and a question that has nowhere to go has no button', () => {
  const html = page().html({ ...busy, needs: [{ botId: 'qa', name: 'QA Tester', text: 'Which staging?' }, { name: 'Nobody', text: 'Alone' }] });
  assert.match(html, /Which staging\?<\/p><button type="button" class="btn primary" data-pu-bot="qa">Open chat<\/button>/);
  assert.doesNotMatch(html, /Open card/);
  assert.match(html, /<b class="pu-name">Nobody asks<\/b><p class="pu-call">Alone<\/p><\/div>/);
});

// ---- the row follows its card (#1810) ----

// The page's cards as needsItems() hands them: an ask (a), a login or a payment request (r).
const ask = (id) => ({ key: `ask:${id}`, kind: 'ask', a: { id } });
const req = (id, kind = 'login') => ({ key: `req:${id}`, kind, r: { id } });
const follow = (items, asks = [{ id: 'x' }], read = true) => {
  const st = { asks }, opened = [], views = [];
  const live = { items };
  const ctx = { loginReq: { read }, document: { querySelectorAll: () => [] }, state: st, needsItems: () => live.items, openNeedInChat: (x) => opened.push(x.key), setView: (...a) => views.push(a) };
  return { ...ctx, live, opened, views, pu: page(ctx) };
};
const rowEl = (id) => {
  const hidden = { button: false, line: true }, cls = new Set(['kit-callout']);
  const button = { dataset: { puCard: id }, get hidden() { return hidden.button; }, set hidden(v) { hidden.button = v; } };
  const line = { get hidden() { return hidden.line; }, set hidden(v) { hidden.line = v; } };
  const row = { dataset: { puNeed: id }, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) }, querySelector: (q) => (q === '[data-pu-card]' ? button : q === '.pu-gone' ? line : null) };
  return { row, button, line, cls };
};

test('web: a Needs you row whose card is answered is faded, says so and has no Open card', () => {
  const { pu } = follow([ask('ask9')]);
  const waiting = pu.html(busy);
  assert.match(waiting, /<div class="kit-callout warn" data-pu-need="ask9">/);
  assert.match(waiting, /data-pu-card="ask9" data-pu-bot="infra">Open card<\/button><span class="pu-gone" hidden>/, 'the card waits: the button shows, the line is hidden');
  const gone = follow([ask('other')]).pu.html(busy);
  assert.match(gone, /<div class="kit-callout warn gone" data-pu-need="ask9">/);
  assert.match(gone, /data-pu-card="ask9" data-pu-bot="infra" hidden>Open card<\/button><span class="pu-gone">This no longer waits for your OK\.<\/span>/, 'no button, the line says it');
  assert.match(gone, /<b class="pu-name">Infra Admin asks<\/b><p class="pu-call">May I sign in to staging\?<\/p>/, 'the words stay as recorded');
  assert.match(gone, /<span class="kit-pill warn">1 needs you<\/span>/, 'the pills stay as recorded');
  assert.equal(follow([req('ask9'), ask('z')]).pu.html(busy).includes('warn gone'), false, 'a login request is a card that waits too');
  assert.equal(follow([req('ask9', 'pay')]).pu.html(busy).includes('warn gone'), false, 'and so is a payment');
  assert.equal(follow([]).pu.html(busy).includes('warn gone'), true, 'nothing waits: every card is gone');
});

test('web: before the page has read its cards the row stays as recorded, and a row without a card is unchanged', () => {
  const unread = follow([], null).pu.html(busy);
  assert.doesNotMatch(unread, /warn gone|data-pu-bot="infra" hidden|class="pu-gone">/);
  const noRequests = follow([], [{ id: 'x' }], false).pu.html(busy);
  assert.doesNotMatch(noRequests, /warn gone|data-pu-bot="infra" hidden|class="pu-gone">/, 'the login and payment requests are not read yet (or failed): a request that waits is not shown as gone');
  const noCard = follow([]).pu.html({ ...busy, needs: [{ botId: 'qa', name: 'QA Tester', text: 'Which staging?' }] });
  assert.match(noCard, /<div class="kit-callout warn"><b class="pu-name">QA Tester asks<\/b><p class="pu-call">Which staging\?<\/p><button type="button" class="btn primary" data-pu-bot="qa">Open chat<\/button><\/div>/);
});

test('web: sync follows the card as the list changes, in both directions', () => {
  const f = follow([ask('ask9')]);
  const { row, button, line, cls } = rowEl('ask9');
  const root = { querySelectorAll: (sel) => (sel.split(', ').includes('[data-pu] [data-pu-need]') ? [row] : []) };
  f.pu.sync(root);
  assert.deepEqual([cls.has('gone'), button.hidden, line.hidden], [false, false, true]);
  f.live.items = [];
  f.pu.sync(root);
  assert.deepEqual([cls.has('gone'), button.hidden, line.hidden], [true, true, false], 'answered: faded, no button, the line');
  f.live.items = [req('ask9')];
  f.pu.sync(root);
  assert.deepEqual([cls.has('gone'), button.hidden, line.hidden], [false, false, true], 'back (a request that arrived late): the button again');
  assert.doesNotThrow(() => f.pu.sync(null));
});

test('web: Open card opens that card where it stands, and a card that is gone opens nothing', () => {
  const f = follow([ask('ask9')]);
  const b = { dataset: { puCard: 'ask9', puBot: 'infra' }, closest: () => null, onclick: null };
  f.pu.wire({ querySelectorAll: (sel) => (/data-pu-card/.test(sel) && !/data-pu-project|toggle/.test(sel) ? [b] : []) });
  b.onclick({ target: b });
  assert.deepEqual(f.opened, ['ask:ask9'], 'openNeedInChat of its item, not the Needs you page');
  assert.deepEqual(f.views, []);
  f.live.items = [req('ask9')];
  b.onclick({ target: b });
  assert.deepEqual(f.opened, ['ask:ask9', 'req:ask9'], 'a login request opens as well');
  f.live.items = [];
  b.onclick({ target: b });
  assert.equal(f.opened.length, 2);
  assert.deepEqual(f.views, [], 'gone: not even the Needs you page');
  f.live.items = [ask('ask9')];
  f.pu.wire({ querySelectorAll: () => [] });
});

test('web: the rows follow their cards in the Chief\'s chat, the dock and the Project Manager\'s chat', () => {
  assert.match(read('needs.js'), /function drawChatCards\(\) \{\s*\n\s*if \(typeof ProjectUpdate === 'object'\) ProjectUpdate\.sync\(document\)/, 'whenever the list of cards is drawn, everywhere the card stands');
  assert.match(read('login-requests.js'), /list = await api\('\/vault\/requests'\)[\s\S]*loginReq\.read = true/, 'a poll that read the requests says so');
  assert.match(read('chief.js'), /ProjectUpdate\.wire\(root\)/);
  assert.match(read('bot-chat.js'), /ProjectUpdate\.wire\(thread\)/);
});

// ---- a button that opens the chat already open (the owner: "not working when I click on it and already in this chat") ----

// A button or a row of the card as wire() finds it: its data, and the text it carries.
const pick = (dataset, isButton = true) => ({ dataset, textContent: 'Open chat', closest: () => null, matches: () => isButton, onclick: null });
const wired = (inView, buttons) => {
  const calls = [], views = [], chief = [];
  const ctx = { chatOnScreen: () => inView, replyHere: () => calls.push('reply'), setView: (...a) => views.push(a), Dock: { openChief: (id) => chief.push(id) }, document: { querySelectorAll: () => [] }, state: {} };
  page(ctx).wire({ querySelectorAll: (sel) => (/data-pu-bot/.test(sel) && !/data-pu-project|toggle/.test(sel) ? buttons : []) });
  return { calls, views, chief };
};

test('web: in the chat it points to, Open chat reads Reply and goes to the newest message and the box', () => {
  const b = pick({ puBot: 'pm' });
  const { calls, views } = wired('bot:pm', [b]);
  assert.equal(b.textContent, 'Reply');
  b.onclick({ target: b });
  assert.deepEqual(calls, ['reply'], 'not setView of the chat that is open already');
  assert.deepEqual(views, []);
});

test('web: a row of In progress or Latest replies for the open chat does the same and keeps its text', () => {
  const row = pick({ puBot: 'pm' }, false);
  const { calls, views } = wired('bot:pm', [row]);
  assert.equal(row.textContent, 'Open chat', 'a row has no label to change');
  row.onclick({ target: row });
  assert.deepEqual(calls, ['reply']);
  assert.deepEqual(views, []);
});

test('web: the team\'s chat and a Chief chat count as open the same way, by their own id', () => {
  const team = pick({ puGroup: 'g1' }), chief = pick({ puChief: 'c1' });
  const a = wired('group:g1', [team, chief]);
  assert.equal(team.textContent, 'Reply');
  assert.equal(chief.textContent, 'Open chat', 'another chat of the Chief is another chat');
  team.onclick({ target: team });
  chief.onclick({ target: chief });
  assert.deepEqual(a.calls, ['reply']);
  assert.deepEqual(a.chief, ['c1']);
  const c = pick({ puChief: 'c1' });
  const b = wired('chief:c1', [c]);
  assert.equal(c.textContent, 'Reply');
  c.onclick({ target: c });
  assert.deepEqual([b.calls, b.chief], [['reply'], []]);
});

test('web: a row for another chat, or a page with no chat in front, still opens that chat', () => {
  const other = pick({ puBot: 'infra' });
  const a = wired('bot:pm', [other]);
  assert.equal(other.textContent, 'Open chat');
  other.onclick({ target: other });
  assert.deepEqual([a.calls, a.views], [[], [['bot', 'infra']]]);
  const none = pick({ puBot: 'pm' });
  const b = wired(null, [none]);
  none.onclick({ target: none });
  assert.deepEqual([b.calls, b.views], [[], [['bot', 'pm']]], 'covered by a panel, or on the Chief\'s own page: the chat opens');
});

test('web: the chat that was open when the card was drawn is decided again at the click', () => {
  const b = pick({ puBot: 'pm' });
  let at = 'bot:other';
  const calls = [], views = [];
  page({ chatOnScreen: () => at, replyHere: () => calls.push('reply'), setView: (...a) => views.push(a), document: { querySelectorAll: () => [] }, state: {} })
    .wire({ querySelectorAll: (sel) => (/data-pu-bot/.test(sel) && !/data-pu-project|toggle/.test(sel) ? [b] : []) });
  assert.equal(b.textContent, 'Open chat');
  at = 'bot:pm';
  b.onclick({ target: b });
  assert.deepEqual([calls, views], [['reply'], []]);
});

test('web: replyHere scrolls the chat on screen to its end and focuses its box', () => {
  const src = cut('function threadToEnd()', '// The panel\'s head');
  assert.match(src, /function replyHere\(\) \{[\s\S]*scrollTop = t\.scrollHeight[\s\S]*form\.composer textarea[\s\S]*\.focus\(\)/);
  const thread = { scrollTop: 0, scrollHeight: 900 }, area = { focused: false, focus() { this.focused = true; } }, view = {};
  const ctx = vm.createContext({ state: { view: 'bot' }, $: (q, root) => (q === '#bot-thread' ? thread : q === 'form.composer textarea' && root === view ? area : null), chatView: () => view, scrollToNew: () => false });
  vm.runInContext(`${cut('const viewThread', '// The panel\'s head')}\nthis.replyHere = replyHere;`, ctx);
  ctx.replyHere();
  assert.deepEqual([thread.scrollTop, area.focused], [900, true]);
});

// A question of a bot or a group in a run (`runId`, no card): the row follows whether that bot or group still asks it.
const asking = (bots, groups) => page({ state: { bots, groups }, document: { querySelectorAll: () => [] } });
const questions = { ...busy, needs: [{ botId: 'mk', runId: 'r7', name: 'Launch Marketer', text: 'May I remove this job?' }, { groupId: 'g1', botId: 'infra', runId: 'r8', name: 'Infra Admin', text: 'Update on Tuesday?' }] };

test('web: a question row stays while its bot or group still asks it, and fades once it does not', () => {
  const still = asking([{ id: 'mk', asks: { text: 'May I', runId: 'r7' } }], [{ id: 'g1', asks: { botId: 'infra', runId: 'r8' } }]).html(questions);
  assert.match(still, /<div class="kit-callout warn" data-pu-ask="r7" data-pu-ask-bot="mk"><b class="pu-name">Launch Marketer asks<\/b><p class="pu-call">May I remove this job\?<\/p><button type="button" class="btn primary" data-pu-bot="mk">Open chat<\/button><span class="pu-gone" hidden>This no longer waits for you\.<\/span><\/div>/);
  assert.match(still, /<div class="kit-callout warn" data-pu-ask="r8" data-pu-ask-group="g1">/);
  const answered = asking([{ id: 'mk' }], [{ id: 'g1', asks: null }]).html(questions);
  assert.match(answered, /<div class="kit-callout warn gone" data-pu-ask="r7" data-pu-ask-bot="mk">[\s\S]*?data-pu-bot="mk" hidden>Open chat<\/button><span class="pu-gone">This no longer waits for you\.<\/span>/, 'answered: faded, no button, the line says it');
  assert.match(answered, /<div class="kit-callout warn gone" data-pu-ask="r8" data-pu-ask-group="g1">/);
  assert.match(answered, /<span class="kit-pill warn">1 needs you<\/span>/, 'the pills stay as recorded');
  assert.match(asking([{ id: 'mk', asks: { text: 'Other', runId: 'r99' } }], []).html(questions), /warn gone" data-pu-ask="r7"/, 'a newer question of the same bot is not this one');
  assert.doesNotMatch(asking([{ id: 'mk', asks: { text: 'Two', runId: 'r99', open: [{ runId: 'r99' }, { runId: 'r7' }] } }], []).html(questions), /warn gone" data-pu-ask="r7"/, 'one of its open questions: it still waits');
  assert.doesNotMatch(asking(undefined, undefined).html(questions), /warn gone/, 'the bots and groups are not read yet: the rows stay as recorded');
  assert.match(asking([], undefined).html(questions), /warn gone" data-pu-ask="r7"[\s\S]*kit-callout warn" data-pu-ask="r8"/, 'bots read, groups not: only the bot row is known');
  assert.match(asking([], []).html({ ...busy, needs: [{ chatId: 'c1', name: 'Chief', text: 'Which one?' }] }), /<div class="kit-callout warn"><b class="pu-name">Chief asks/, "a question of the Chief's is drawn as recorded");
});

test('web: sync follows a question as the bots change, and the list redraws it', () => {
  const st = { bots: [{ id: 'mk', asks: { runId: 'r7' } }] };
  const pu = page({ state: st, document: { querySelectorAll: () => [] } });
  const { row, button, line, cls } = rowEl('x');
  row.dataset = { puAsk: 'r7', puAskBot: 'mk' };
  row.querySelector = (q) => (q === 'button' ? button : q === '.pu-gone' ? line : null);
  const root = { querySelectorAll: (sel) => (sel.split(', ').includes('[data-pu] [data-pu-ask]') ? [row] : []) };
  pu.sync(root);
  assert.deepEqual([cls.has('gone'), button.hidden, line.hidden], [false, false, true]);
  delete st.bots[0].asks;
  pu.sync(root);
  assert.deepEqual([cls.has('gone'), button.hidden, line.hidden], [true, true, false], 'answered: faded, no button, the line');
  assert.match(read('list.js'), /function renderContacts\(\) \{\s*\n\s*tellTab\(\);\s*\n\s*if \(typeof ProjectUpdate === 'object'\) ProjectUpdate\.sync\(document\)/, "the feed's asks and group_asks redraw the list: the rows follow");
});

test('Reply in a project update puts the selected row in this chat only', () => {
  const b = pick({ puBot: 'pm' }, false);
  const added = [];
  b.closest = sel => sel === '.view' ? {} : { querySelector: q => ({ innerText: q.includes('pu-who') ? 'Ops' : 'Restart' }) };
  page({ chatOnScreen: () => 'bot:pm', replyHere() {}, $: () => 'the box', MessageBox: { quote: (form, ...args) => added.push([form, ...args]) }, state: {} })
    .wire({ querySelectorAll: sel => sel.includes('data-pu-bot') ? [b] : [] });
  b.onclick({ target: { closest: () => null } });
  assert.deepEqual(added, [['the box', 'Ops', 'Restart']]);
});
