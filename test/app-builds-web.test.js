// An app the Chief builds, on the web page (#2226, ADR 354): the card of questions drawn for an app (chips, an "Other…" box,
// "Build it" and "Skip questions", each sending one plain message), and the Building card of the Board. Cut out of
// public/app.js and public/board.js and run against stand-ins, as test/failed-send-web.test.js does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, cut, element, finders, esc, words, fitHeight } = require('./web-page');

const SKIP = 'Skip the questions and build it from my ask.';
const QUESTIONS = ['What does an item hold?', 'Shared with others?'];
const PICKS = [['Just a name', 'Name and amount'], ['No', 'Yes']];

function drawn() {
  const ctx = vm.createContext({ ...words, esc });
  vm.runInContext(`${cut('// Several questions at once ([[ask: …]])', '// A run\'s reply as its bubble draws it.')}\nthis.questionsHTML = questionsHTML;`, ctx);
  return ctx.questionsHTML;
}

test('web: the questions of an app are one card with an "Other…" box under each, Build it and Skip questions', () => {
  const html = drawn()(QUESTIONS, PICKS, 'chief:c1:7', true);
  assert.match(html, /<div class="ask-card card app-ask" data-of="chief:c1:7">/);
  assert.equal((html.match(/<textarea rows="1" data-q="[^"]*" placeholder="Other…"><\/textarea>/g) || []).length, 2);
  assert.equal((html.match(/data-pick=/g) || []).length, 4, 'the ready answers are chips');
  assert.match(html, /<button type="button" class="btn sm" data-skip>Skip questions<\/button>/);
  assert.match(html, /<button class="btn primary sm" data-send>Build it<\/button>/);
  assert.doesNotMatch(html, /data-send disabled/, 'every question is optional: it builds with none answered');
  assert.doesNotMatch(drawn()(QUESTIONS, PICKS, 'r1'), /app-ask|data-skip|Build it/, 'a plain card of questions is as it was');
});

function card(send) {
  const picks = [['Just a name', 'Name and amount'], ['No', 'Yes']].map((cs) => cs.map((c) => element({}, { dataset: { pick: c } })));
  const labels = picks.map((ps) => element({ '[data-pick]': ps }));
  const boxes = QUESTIONS.map((q, i) => element({}, { dataset: { q }, value: '', offsetHeight: 0, clientHeight: 0, scrollHeight: 0, closest: () => labels[i] }));
  const build = element({}, { disabled: false });
  const skip = element({}, { disabled: false });
  const el = element({ textarea: boxes, '[data-send]': build, '[data-skip]': skip }, { classes: ['ask-card', 'app-ask'], dataset: { of: 'chief:c1:7' } });
  const ctx = vm.createContext({ ...words, fitHeight, ...finders(), Math, matchMedia: () => ({ matches: false }), crypto: globalThis.crypto });
  vm.runInContext(`${cut('const messageKey = ', '// Copy a whole message')}\n${cut('// What the owner typed or picked on a card of questions', 'const copyBtn = ')}\nthis.wireChoices = wireChoices;`, ctx);
  ctx.wireChoices(element({ '[data-choice]': [], '.ask-card': [el] }), send);
  return { el, boxes, picks, build, skip };
}

test('web: Build it sends the answers as one plain message, in the words every card of questions uses', async () => {
  const sent = [];
  const c = card(async (text, key, of) => { sent.push([text, of]); return true; });
  c.picks[0][1].onclick({ preventDefault() {} }); // a chip fills its box
  assert.equal(c.boxes[0].value, 'Name and amount');
  assert.equal(c.build.disabled, false);
  await c.build.onclick();
  assert.deepEqual(sent, [[`${QUESTIONS[0]}\n→ Name and amount\n\n${QUESTIONS[1]}\n→ –`, 'chief:c1:7']], 'a question left alone is "–"');
  assert.equal(c.el.removed, true);
});

test('web: Build it with nothing answered, and typing in the Other… box over a chip, both work', async () => {
  const sent = [];
  const c = card(async (text) => { sent.push(text); return true; });
  c.boxes[1].value = 'Only my partner';
  c.boxes[1].oninput();
  await c.build.onclick();
  assert.equal(sent[0], `${QUESTIONS[0]}\n→ –\n\n${QUESTIONS[1]}\n→ Only my partner`);
  const none = card(async (text) => { sent.push(text); return true; });
  await none.build.onclick();
  assert.equal(sent[1], `${QUESTIONS[0]}\n→ –\n\n${QUESTIONS[1]}\n→ –`);
});

test('web: Skip questions sends one plain message that is not "Build it."', async () => {
  const sent = [];
  const c = card(async (text) => { sent.push(text); return true; });
  await c.skip.onclick();
  assert.deepEqual(sent, [SKIP]);
  assert.notEqual(SKIP, 'Build it.', 'that one is the approval of a plan (ADR 265)');
  assert.equal(c.el.removed, true);
  const failed = card(async () => false);
  await failed.skip.onclick();
  assert.equal(failed.el.removed, false, 'a send that failed leaves the card to try again');
  assert.equal(failed.skip.disabled, false);
  assert.equal(failed.build.disabled, false);
});

test('web: the Board draws a Building card with the steps of the run, and a failed one with its line', () => {
  const ctx = vm.createContext({ ...words, esc });
  const src = read('board.js');
  const a = src.indexOf('// An app the Chief is building');
  const b = src.indexOf('function renderDashboard()');
  assert.ok(a >= 0 && b > a);
  vm.runInContext(`${src.slice(a, b)}\nthis.buildingHTML = buildingHTML;`, ctx);
  const going = ctx.buildingHTML({ id: 'a1', title: 'Shopping list', ask: 'x', state: 'building', steps: [{ kind: 'write', what: 'index.html' }, { kind: 'try', what: '' }] });
  assert.match(going, /data-building="a1"/);
  assert.match(going, /<span class="app-badge">Building<\/span>/);
  assert.match(going, /<li class="done">Writing index\.html<\/li><li class="now">Trying it<\/li>/);
  assert.match(going, /data-building-end aria-label="Stop"/);
  const published = ctx.buildingHTML({ id: 'a1', title: 'x', ask: 'x', state: 'building', steps: [{ kind: 'publish', what: '' }] });
  assert.match(published, /<li class="now">Putting it on the Board<\/li>/);
  const failed = ctx.buildingHTML({ id: 'a2', title: '', ask: 'a habit tracker', state: 'failed', steps: [], error: 'The build did not finish' });
  assert.match(failed, /aria-label="a habit tracker"/, 'a card with no title is named by the ask');
  assert.match(failed, /<span class="app-badge">Not built<\/span>/);
  assert.match(failed, /<p class="build-error">The build did not finish<\/p>/);
  assert.match(failed, /data-building-end aria-label="Dismiss"/);
  assert.doesNotMatch(failed, /build-steps/);
  assert.match(failed, /<button type="button" class="btn sm" data-building-again>Try again<\/button>/, 'a failed one can be built again (#2249)');
  assert.doesNotMatch(going, /data-building-again/, 'not one at work');
  assert.doesNotMatch(ctx.buildingHTML({ id: 'a3', title: '<b>x</b>', ask: 'x', state: 'building', steps: [] }), /<b>/, 'escaped');
});

test('web: a Building card says what the run does now and for how long, as it works (#2248)', () => {
  const ctx = vm.createContext({ ...words, esc, Date, ageWords: (s) => `${Math.floor(s / 60)} min` });
  const src = read('board.js');
  vm.runInContext(`${src.slice(src.indexOf('// An app the Chief is building'), src.indexOf('function renderDashboard()'))}\nthis.buildingHTML = buildingHTML;`, ctx);
  const startedAt = new Date(Date.now() - 4 * 60_000 - 5000).toISOString();
  const thinking = ctx.buildingHTML({ id: 'a1', title: 'To-do', ask: 'x', state: 'building', steps: [], startedAt, now: { kind: 'thinking', what: '', at: startedAt } });
  assert.match(thinking, /<p class="build-now"><span aria-live="polite">Thinking…<\/span><span class="build-time" data-age="\d+" data-short>4 min<\/span><\/p>/);
  const writing = ctx.buildingHTML({ id: 'a1', title: 'To-do', ask: 'x', state: 'building', steps: [{ kind: 'write', what: 'index.html' }], startedAt, now: { kind: 'write', what: 'app.js', at: startedAt } });
  assert.match(writing, /<span aria-live="polite">Writing app\.js<\/span>/);
  assert.match(writing, /<li class="done">Writing index\.html<\/li>/, 'with a live line every step is done');
  assert.match(ctx.buildingHTML({ id: 'a1', title: 'x', ask: 'x', state: 'building', steps: [], startedAt, now: { kind: 'write', what: '' } }), /<span aria-live="polite">Writing a file<\/span>/);
  assert.match(ctx.buildingHTML({ id: 'a1', title: 'x', ask: 'x', state: 'building', steps: [], startedAt, now: { kind: 'read', what: '' } }), /<span aria-live="polite">Reading the files<\/span>/);
  assert.doesNotMatch(ctx.buildingHTML({ id: 'a1', title: 'x', ask: 'x', state: 'building', steps: [] }), /build-now/, 'an older botdot: no line');
  assert.doesNotMatch(ctx.buildingHTML({ id: 'a2', title: 'x', ask: 'x', state: 'failed', steps: [], startedAt, error: 'Took too long' }), /build-now/);
});
