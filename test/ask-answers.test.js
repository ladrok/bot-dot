// The ask card says what each answer does (decision 2026-12-22-the-ask-card-says-what-each-answer-does): the server words
// `answers` from the kind of card, never from a bot, and the web page draws them as three full-width buttons, label over line.
// The old fields keep coming for an app that does not read them (test/override-card-web.test.js draws those).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { KINDS } = require('../lib/cards');
const { page, titleOf, metaOf, rowsOf, BAD } = require('./need-cards');

const BOT = { id: 'scout', name: 'Competitor Pricing Scout', color: '#5a8228' };
const view = (a, lang = 'en') => ({ ...a, ...KINDS[a.kind].view(a, { botName: BOT.name, appName: (s) => s, short: false, lang, botNameOf: () => null }) });
const LIFT = { id: 'o1', kind: 'override', botId: 'scout', rule: 'Never sign up for anything.', action: 'Create a free account at pricewatch.example.', reason: 'The price history only shows after sign-in.' };
const MAIL = { id: 'c1', kind: 'connector-action', botId: 'scout', app: 'gmail', action: 'GMAIL_SEND_EMAIL', arguments: { to: 'anna@example.com', subject: 'Prices' }, runId: 'r1', fingerprint: 'f' };
const STEP = { id: 's1', kind: 'computer-step', botId: 'scout', site: 'pricewatch.example', control: 'Place order', says: 'Your card will be charged.', runId: 'r1', step: 'k' };
const WEB = { id: 'a1', kind: 'chief-action', botId: null, method: 'PUT', path: 'dashboard/layout', body: { tiles: ['a'] }, title: 'Rearrange your Board?', chatId: 'c' };
const manyArgs = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`field${i}`, `value ${i}`])); // more rows than a card shows
const draw = (a) => { const ask = { ...view(a), bot: BOT, at: '2026-12-22T12:00:00.000Z', yesOn: 'card', text: 'x' }; const p = page({ state: { asks: [ask] } }); return p.needCardHTML(p.item(`ask:${ask.id}`)); };
// "<label>|<line>" of every answer a card draws, in the order it draws them.
const answersOf = (html) => [...html.matchAll(/<button class="need-answer[^"]*" data-need-(\w+) data-label="[^"]*"><b>(.*?)<\/b>(?:<span>(.*?)<\/span>)?<\/button>/g)].map((m) => [m[1], m[2], m[3] ?? '']);

test('a rule a bot asks to lift: the action is the question, one line says the rule and why, and each answer says what it does', () => {
  const v = view({ ...LIFT, ifDeclined: 'The report covers two shops out of three.' });
  assert.equal(v.headline, 'Create a free account at pricewatch.example?');
  assert.equal(v.lead, 'Its rule: “Never sign up for anything”. The price history only shows after sign-in.');
  assert.deepEqual(v.answers, {
    yes: { label: 'Allow once', line: 'Does this once, in this run. Its rule stays.' },
    always: { label: 'Always allow', line: 'Does this in every run without asking, until you take it back in its settings.' },
    no: { label: 'Decline', line: 'The report covers two shops out of three.' },
  });
  // The old fields still come, for an app that does not read the new ones.
  assert.equal(v.title, 'Let Competitor Pricing Scout do this, though its rules say no?');
  assert.equal(v.parts.length, 2);
  assert.equal(v.always, 'Allow always for this bot');
  assert.equal(v.yes, 'Allow once');
  assert.ok(v.warning);
});

test('what a no says is the bot\'s one line, else that the bot won\'t do it; what a yes gives is never the bot\'s', () => {
  assert.equal(view(LIFT).answers.no.line, "Competitor Pricing Scout won’t do it.");
  const v = view({ ...LIFT, ifDeclined: 'Nothing is signed up. Allow once is free.' });
  assert.equal(v.answers.yes.line, 'Does this once, in this run. Its rule stays.');
  assert.equal(v.answers.always.line, 'Does this in every run without asking, until you take it back in its settings.');
});

test('an action in a connected app: once with exactly these details, always for the bot, a no that does nothing', () => {
  const v = view(MAIL);
  assert.deepEqual(v.answers, {
    yes: { label: 'Allow once', line: 'Does this once, with exactly these details.' },
    always: { label: 'Always allow', line: 'Lets Competitor Pricing Scout do this from now on, whatever the details, until you revoke it in its settings.' },
    no: { label: 'Decline', line: 'Nothing is done, and Competitor Pricing Scout is told.' },
  });
  assert.equal(view({ ...MAIL, items: [{ label: 'one', arguments: { id: 1 } }, { label: 'two', arguments: { id: 2 } }] }).answers.yes.line, 'Does all 2 once, with exactly these details.');
  assert.equal(view({ ...MAIL, botId: null, chief: true, chatId: 'c' }).answers.always.line, 'Lets the Chief do this from now on, whatever the details, until you revoke it in the Chief’s settings.');
  // Too long to show in full, it can't be allowed once: no yes to say what it does.
  const long = view({ ...MAIL, arguments: manyArgs });
  assert.equal(long.answers.yes, undefined);
  assert.ok(long.answers.always && long.answers.no);
});

test("a request of the Chief's after the web, and an irreversible step, say what each answer does", () => {
  assert.deepEqual(view(WEB).answers, {
    yes: { label: 'Approve', line: 'Does exactly this.' },
    always: { label: 'Always allow changes to your Board', line: 'Lets the Chief arrange and change tiles on your Board also after it read the web, without a card, until you ask it to stop.' },
    no: { label: 'Decline', line: 'Nothing changes.' },
  });
  assert.equal(view({ ...WEB, path: 'jobs', method: 'POST' }).answers.always, undefined, 'a request that may not be always allowed has no always');
  const s = view(STEP);
  assert.deepEqual(s.answers, {
    yes: { label: 'Allow once', line: 'Clicks it once, in the run that waits for it.' },
    no: { label: 'Decline', line: 'Nothing is clicked, and Competitor Pricing Scout is told.' },
  });
  assert.equal(s.lead, 'The page says this cannot be undone. Taking control of its screen counts as a no.');
  assert.ok(s.warning && s.parts.length === 3, 'the old fields stay');
});

test('the words come in the account\'s language', () => {
  assert.equal(view(LIFT, 'pl').answers.yes.line, 'Robi to raz, w tym przebiegu. Jego zasada zostaje.');
  assert.equal(view(MAIL, 'de').answers.no.line, 'Es passiert nichts, und Competitor Pricing Scout wird informiert.');
});

test('web: a rule to lift is its action, its line and three full-width answers, with no parts box and no amber box', () => {
  const html = draw({ ...LIFT, ifDeclined: 'The report covers two shops out of three.' });
  assert.equal(titleOf(html), 'Create a free account at pricewatch.example?');
  assert.equal(metaOf(html), 'Its rule: “Never sign up for anything”. The price history only shows after sign-in.');
  assert.deepEqual(answersOf(html), [
    ['yes', 'Allow once', 'Does this once, in this run. Its rule stays.'],
    ['always', 'Always allow', 'Does this in every run without asking, until you take it back in its settings.'],
    ['no', 'Decline', 'The report covers two shops out of three.'],
  ]);
  assert.match(html, /need-primary|need-answer primary/);
  assert.deepEqual(rowsOf(html), []);
  assert.doesNotMatch(html, /need-warn|⚠️|class="btn sm/);
  assert.match(html, /class="card need-card need-says/);
});

test('web: an action in a connected app keeps its rows and gains the lines; one too long to show has no Allow once', () => {
  const html = draw(MAIL);
  assert.deepEqual(rowsOf(html).map((r) => r[0]), ['To', 'Subject']);
  assert.deepEqual(answersOf(html).map((a) => a[0]), ['yes', 'always', 'no']);
  assert.equal(answersOf(html)[0][2], 'Does this once, with exactly these details.');
  const long = draw({ ...MAIL, arguments: manyArgs });
  assert.deepEqual(answersOf(long).map((a) => a[0]), ['always', 'no']);
});

test("web: the Chief's request and the irreversible step are drawn the same way", () => {
  assert.deepEqual(answersOf(draw(WEB)).map((a) => a[0]), ['yes', 'always', 'no']);
  const html = draw(STEP);
  assert.deepEqual(answersOf(html).map((a) => a[0]), ['yes', 'no']);
  assert.deepEqual(rowsOf(html).map((r) => r[0]), ['Site', 'It would click', 'The page says']);
  assert.equal(metaOf(html), 'The page says this cannot be undone. Taking control of its screen counts as a no.');
});

test('web: what a bot wrote on the card is text, and a long action or rule is in the card whole', () => {
  const html = draw({ ...LIFT, rule: BAD, action: BAD, reason: BAD, ifDeclined: BAD });
  assert.doesNotMatch(html, /<img|<script/);
  const action = `Edit /workspace/${'a'.repeat(280)}/config.json`;
  const whole = draw({ ...LIFT, action });
  assert.ok(titleOf(whole).includes(action), 'the action is in the title in full, no ellipsis');
  assert.doesNotMatch(whole, /…/);
});

test('web: an ask whose answers cannot be read is drawn as it was', () => {
  const ask = { ...view(LIFT), bot: BOT, at: '2026-12-22T12:00:00.000Z', yesOn: 'card', text: 'x', answers: { yes: { label: 5 }, no: null } };
  const p = page({ state: { asks: [ask] } });
  const html = p.needCardHTML(p.item(`ask:${ask.id}`));
  assert.equal(titleOf(html), 'Let Competitor Pricing Scout do this, though its rules say no?');
  assert.match(html, /class="btn sm/);
  assert.deepEqual(answersOf(html), []);
});

test("the question never says less than the action: one closing mark after a letter goes, any other stays", () => {
  const q = (action) => view({ ...LIFT, action }).headline;
  assert.equal(q('Create a free account at pricewatch.example.'), 'Create a free account at pricewatch.example?');
  assert.equal(q('Delete the old report!'), 'Delete the old report?');
  assert.equal(q('Run rm -rf .'), 'Run rm -rf .?');
  assert.equal(q('Copy it to ..'), 'Copy it to ..?');
  assert.equal(q('Run `git add .`'), 'Run `git add .`?');
  assert.equal(q('Open "report.pdf".'), 'Open "report.pdf"?');
});

test('web: a button that holds a label over its line comes back as it was after it said it works', async () => {
  const { whileBusy } = require('./web-page');
  const button = { dataset: {}, parentElement: null, children: [1, 2], textContent: 'Allow once Does this once.', innerHTML: '<b>Allow once</b><span>Does this once.</span>', classList: { add() {}, remove() {} } };
  const seen = [];
  await whileBusy(button, 'Approving…', async () => { seen.push(button.textContent); });
  assert.deepEqual(seen, ['Approving…']);
  assert.equal(button.innerHTML, '<b>Allow once</b><span>Does this once.</span>');
  // A plain button comes back as its words.
  const plain = { dataset: {}, parentElement: null, children: [], textContent: 'Decline', classList: { add() {}, remove() {} } };
  await whileBusy(plain, 'Declining…', async () => {});
  assert.equal(plain.textContent, 'Decline');
});

// ---------- the row of Needs you says the same (Home, a phone's home, a project's page) ----------
const rowOf = (a, over = {}) => {
  const ask = { ...view(a), bot: BOT, at: '2026-12-22T12:00:00.000Z', yesOn: 'card', text: 'x', ...over };
  const p = page({ state: { asks: [ask] } });
  const x = p.item(`ask:${ask.id}`);
  return { x, html: p.needRowHTML(x, 0, '<i class="head"></i>'), p };
};

test('a row of Needs you says the action first, its line under it, and each answer in the server\'s words; Always allow answers always', () => {
  const { x, html, p } = rowOf(LIFT);
  assert.equal(p.needLine(x), 'Create a free account at pricewatch.example?', 'the action, not "wants to…", is the row\'s words');
  assert.match(html, /^<div class="kp-need says" data-need-row="ask:o1"><i class="head"><\/i><button type="button" class="kp-need-text" data-kp-see="0" title="Competitor Pricing Scout"><b>Create a free account at pricewatch\.example\?<\/b><span>Its rule: “Never sign up for anything”\. The price history only shows after sign-in\.<\/span><\/button>/);
  assert.match(html, /<div class="kp-acts"><button type="button" class="kp-always" data-kp-always="0">Always allow<\/button><button type="button" class="kp-no" data-kp-no="0">Decline<\/button><button type="button" class="kp-allow" data-kp-yes="0">Allow once<\/button><\/div>/);
  assert.ok(p.answersInline(x));
});

test('a row keeps Review where it cannot say it all: an action too long, rows cut, no answers, or another kind of card', () => {
  for (const [name, a, over] of [['too long', LIFT, { more: true }], ['rows cut', LIFT, { rows: [{ label: 'a', value: 'b', more: true }] }], ['an older server', { ...LIFT, headline: undefined, answers: undefined }, { headline: undefined, answers: undefined }], ['a mail', MAIL, {}], ['a computer step', STEP, {}]]) {
    const { html } = rowOf(a, over);
    assert.match(html, /<button type="button" class="kp-allow" data-kp-open="0">Review<\/button>/, name);
    assert.ok(!/kp-always|kp-no/.test(html), name);
  }
});

test('a row\'s words are the escaped words of the server, wrapped, never a bot\'s markup', () => {
  const { html } = rowOf({ ...LIFT, action: `Open ${BAD}.` });
  assert.ok(!html.includes(BAD), 'escaped');
});
