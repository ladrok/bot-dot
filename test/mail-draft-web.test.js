// A mail draft in the Chief's chat on the web page (#415): the page's own chiefBubble, cut out of public/chief.js.
// The card has its header, state, text and actions; the run's chip moves into its footer; an earlier version and a
// sent mail fold. `ui/MailDraftTest` holds Android's side.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, esc, noDrafts, words } = require('./web-page');

const page = vm.createContext({ ...noDrafts, ...words,
  esc, state: { features: [], bots: [{ id: 'mail', name: 'E-mail Assistant', computer: 'linux' }, { id: 'web', name: 'Web Surfer', computer: 'none' }], runs: [] }, CHIEF_COLOR: '#d85a30',
  msgTime: () => '07:31', copyBtn: () => '', choicesHTML: (c) => (c?.length ? `<choices:${c.join('|')}>` : ''), questionsHTML: () => '', botLabel: (b) => b.name,
});
vm.runInContext(read('unread.js'), page);
vm.runInContext(read('ratings.js'), page);
vm.runInContext(`${cut('function md(src, botId, tables = false)', '// Link bare web addresses after rendering')}
  ${cut('const fmtSize = ', '// Files botdot already has')}
  ${cut('function actionBot(a)', '// What Approve sends to answer')}
  Object.assign(this, { chiefBubble });`, page);
const { chiefBubble } = page;

const draft = { to: 'Stefan <stefan@clinic.example>', subject: 'Online?', text: 'Hello <Stefan>', state: 'draft', botId: 'mail', runId: 'r1', bot: 'E-mail Assistant' };
const reply = (d, extra = {}) => ({ role: 'chief', text: 'Send it before 9:00.', at: '2026-10-23T07:00:00Z', choices: ['Send now', 'Not now'], actions: [{ kind: 'run', text: 'Started E-mail Assistant', botId: 'mail', runId: 'r1' }, { kind: 'run', text: 'Started Web Surfer', botId: 'web', runId: 'r2' }], draft: d, ...extra });
const buttons = (html) => [...html.matchAll(/data-choice="([^"]+)"/g)].map((m) => m[1]);

test('web: a draft is a labelled card with Send now and Not now, and the run chip in its footer', () => {
  const html = chiefBubble(reply(draft), true);
  assert.match(html, /<section class="mail-card" aria-label="Mail draft">/);
  assert.match(html, /<dt>To<\/dt><dd>Stefan &lt;stefan@clinic\.example&gt;<\/dd><dt>Subject<\/dt><dd class="mail-subject">Online\?<\/dd>/);
  assert.match(html, /<i><\/i>In Drafts · not sent/);
  assert.match(html, /<div class="mail-text">Hello &lt;Stefan&gt;<\/div>/, 'the text is the page\'s, escaped');
  assert.deepEqual(buttons(html), ['Send now', 'Not now']);
  assert.match(html, /class="btn primary" data-choice="Send now"/);
  assert.doesNotMatch(html, /<choices:/, 'no second row of buttons under the reply');
  assert.match(html, /data-mail-bot="mail">E-mail Assistant<\/button> · <button type="button" class="mail-link" data-mail-screen="mail">Screen<\/button>/);
  assert.doesNotMatch(html, /Started E-mail Assistant/, 'its chip is in the footer');
  assert.match(html, /Started Web Surfer/, 'another bot\'s chip stays');
});

test('web: kept keeps Send now, an earlier version and a sent mail fold', () => {
  const kept = chiefBubble(reply({ ...draft, state: 'kept' }), true);
  assert.match(kept, /Kept in Drafts · not sent/);
  assert.deepEqual(buttons(kept), ['Send now']);

  const earlier = chiefBubble(reply({ ...draft, earlier: true }), false);
  assert.match(earlier, /<button type="button" class="mail-old" data-mail-open>Earlier version · show<\/button>\s*<section class="mail-card" aria-label="Mail draft" hidden>/);
  assert.deepEqual(buttons(earlier), [], 'an earlier version is not sent from');

  const sent = chiefBubble(reply({ ...draft, state: 'sent', sentAt: '2026-10-23T07:31:00Z' }, { choices: undefined, text: 'Sent.' }), true);
  assert.match(sent, /<div class="mail-state sent"><i><\/i>Sent 07:31<\/div>/);
  assert.match(sent, /<div class="mail-text" hidden>/);
  assert.match(sent, /data-mail-text>Show the text<\/button>/);
  assert.deepEqual(buttons(sent), []);
});

test('web: a look\'s draft is in no mailbox yet', () => {
  const html = chiefBubble(reply({ ...draft, unsaved: true, botId: undefined, bot: undefined }, { unasked: true }), true);
  assert.match(html, /<i><\/i>Not sent<\/div>/);
  assert.deepEqual(buttons(html), ['Send now', 'Not now']);
  assert.match(chiefBubble(reply({ ...draft, unsaved: true, state: 'kept' }), true), /<i><\/i>Not sent<\/div>/);
});

test('web: a reply without a draft is as before', () => {
  const html = chiefBubble({ role: 'chief', text: 'Hi', at: '2026-10-23T07:00:00Z', choices: ['Yes', 'No'], actions: [{ kind: 'run', text: 'Started E-mail Assistant', botId: 'mail' }] }, true);
  assert.doesNotMatch(html, /mail-card/);
  assert.match(html, /<choices:Yes\|No>/);
  assert.match(html, /Started E-mail Assistant · View live screen/);
});

test('web: the files the mail carries are chips on the card, opened as the chat opens them', () => {
  page.state.features = ['document-viewer', 'chat-attachments'];
  page.state.chatId = 'c1';
  try {
    const files = [{ name: 'Scan.pdf', file: 'uploads/123-ab-Scan.pdf', size: 5800000 }, { name: 'chart.png', file: 'r9/chart.png', size: 300 }, { name: 'made-by-bot.pdf' }];
    const html = chiefBubble(reply({ ...draft, attachments: files }), true);
    assert.match(html, /<div class="mail-text">[^]*<\/div>\s*<div class="bubble-files mail-files">/, 'under the text, above the buttons');
    assert.match(html, /<a class="file-chip link" href="\/api\/chief\/chats\/c1\/uploads\/123-ab-Scan\.pdf" download="Scan\.pdf" data-view="\/chief\/chats\/c1\/uploads\/123-ab-Scan\.pdf" data-view-name="Scan\.pdf" title="Scan\.pdf · 5\.5 MB">📕 <span class="fname">Scan\.pdf<\/span><\/a>/, 'the owner\'s upload opens in the viewer');
    assert.match(html, /<a class="file-chip link" href="\/api\/files\/r9\/chart\.png" download="chart\.png" data-view="\/files\/r9\/chart\.png"/, 'a bot\'s file as under its reply');
    assert.match(html, /<span class="file-chip " title="made-by-bot\.pdf">📕 <span class="fname">made-by-bot\.pdf<\/span><\/span>/, 'a name alone');
    const sent = chiefBubble(reply({ ...draft, attachments: files, state: 'sent', sentAt: '2026-10-23T07:31:00Z' }, { choices: undefined }), true);
    assert.match(sent, /<div class="bubble-files mail-files" hidden>/, 'a sent mail folds its files with its text');
    assert.doesNotMatch(chiefBubble(reply(draft), true), /mail-files/, 'a mail without files has no row');
  } finally {
    page.state.features = [];
  }
});

// The tap on a card whose action the server keeps (ADR 291, #1922): the card's own route, never a message to the Chief.
const prep = (p) => ({ id: 'p1', kind: 'mail', state: 'ready', lines: [], ...p });
const taps = (html) => [...html.matchAll(/data-prepared="(yes|no)" data-index="(\d+)"/g)].map((m) => `${m[1]}@${m[2]}`);
function withFeature(fn) {
  page.state.features = ['prepared-actions'];
  page.state.chatId = 'c1';
  try { fn(); } finally { page.state.features = []; }
}

test('web: a card the server keeps the action of taps its own route, and says how it ended', () => withFeature(() => {
  const ready = chiefBubble(reply({ ...draft, unsaved: true }, { prepared: prep({}) }), true, 4);
  assert.deepEqual(taps(ready), ['yes@4', 'no@4']);
  assert.deepEqual(buttons(ready), [], 'no words sent to the Chief');
  assert.match(ready, /class="btn primary" data-prepared="yes"[^>]*>Send now<\/button><button type="button" class="btn" data-prepared="no"[^>]*>Not now<\/button>/);

  const sending = chiefBubble(reply(draft, { prepared: prep({ state: 'sending' }) }), true, 4);
  assert.match(sending, /<i><\/i>Sending…<\/div>/);
  assert.deepEqual(taps(sending), []);

  const failed = chiefBubble(reply(draft, { prepared: prep({ state: 'failed', error: 'Gmail is busy. Try again in a minute.' }) }), true, 4);
  assert.match(failed, /<div class="mail-error" role="alert">Gmail is busy\. Try again in a minute\.<\/div>/);
  assert.deepEqual(taps(failed), ['yes@4', 'no@4'], 'a failed one can be tapped again');
  assert.match(failed, /<i><\/i>In Drafts · not sent<\/div>/, 'it is not sent');

  const unknown = chiefBubble(reply(draft, { prepared: prep({ state: 'unknown', error: 'botdot did not get a clear answer from Gmail, so the mail may or may not have been sent.' }) }), true, 4);
  assert.match(unknown, /<div class="mail-error" role="alert">botdot did not get a clear answer from Gmail, so the mail may or may not have been sent\.<\/div>/);
  assert.match(unknown, /<i><\/i>Maybe sent<\/div>/, 'the card does not say Not sent');
  assert.deepEqual([taps(unknown), buttons(unknown)], [[], []], 'no tap that could send it twice');

  const sent = chiefBubble(reply({ ...draft, state: 'sent', sentAt: '2026-10-23T07:31:00Z' }, { choices: undefined, prepared: prep({ state: 'sent' }) }), true, 4);
  assert.match(sent, /Sent 07:31/);
  assert.deepEqual(taps(sent), []);

  const away = chiefBubble(reply({ ...draft, state: 'kept' }, { choices: undefined, prepared: prep({ state: 'declined' }) }), true, 4);
  assert.match(away, /<i><\/i>Not sent<\/div>/);
  assert.match(away, /<div class="mail-text" hidden>/, 'put away: folded like a sent one');
  assert.match(away, /data-mail-text>Show the text<\/button>/);
  assert.deepEqual([taps(away), buttons(away)], [[], []]);

  const handed = chiefBubble(reply(draft, { prepared: prep({ state: 'handed' }) }), true, 4);
  assert.deepEqual([taps(handed), buttons(handed)], [[], []], 'the Chief does it: no second tap');
}));

test('web: without the feature, or without the message\'s place, or for a kind it does not draw, the card is as it was', () => {
  const p = prep({});
  assert.deepEqual(buttons(chiefBubble(reply(draft, { prepared: p }), true, 4)), ['Send now', 'Not now'], 'a server without prepared-actions');
  withFeature(() => {
    assert.deepEqual(buttons(chiefBubble(reply(draft, { prepared: p }), true)), ['Send now', 'Not now'], 'no index to tap');
    assert.deepEqual(buttons(chiefBubble(reply(draft, { prepared: prep({ kind: 'payment' }) }), true, 4)), ['Send now', 'Not now'], 'a kind the page does not draw is the card as it was, with its text');
    assert.deepEqual(buttons(chiefBubble(reply(draft), true, 4)), ['Send now', 'Not now'], 'a draft the server cannot send as shown');
  });
});

test('web: a card the server sends names the Gmail account it goes from, above To, when the server says it', () => withFeature(() => {
  const named = chiefBubble(reply(draft, { prepared: prep({ from: 'home@example.com' }) }), true, 3);
  assert.match(named, /<dl class="mail-head"><dt>From<\/dt><dd class="mail-from">home@example\.com<\/dd><dt>To<\/dt>/);
  assert.doesNotMatch(chiefBubble(reply(draft, { prepared: prep({}) }), true, 3), /mail-from/, 'one account: nothing to say');
  assert.match(chiefBubble(reply(draft, { prepared: prep({ from: '<b>x</b>@example.com' }) }), true, 3), /<dd class="mail-from">&lt;b&gt;x&lt;\/b&gt;@example\.com<\/dd>/, 'the account is the page\'s text, escaped');
}));
