// A card's question in Needs you on the web page (#1885, ADR 245/252): the project's snapshot has an asks row for each
// board card that waits for the owner; Needs you draws it with the card's choices as chips that post the owner's answer
// to the card (owner-only, ADR 123), and a tap on the row goes to the card's tile and rings it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const row = { id: 'card:c1', cardId: 'c1', name: 'Open PRs', state: 'asks', text: 'Which repository?', choices: ['acme/api', 'acme/web'], at: '2026-12-01T11:00:00.000Z' };

function load(extra = {}) {
  const calls = [];
  const ctx = {
    botById: () => undefined, botFigure: (_c, st) => `<div class="avatar" data-st="${st}"></div>`, CHIEF_COLOR: '#d85a30', Figure: { CHIEF: {} }, state: { features: [], company: null },
    tr: (s) => s, esc: (s) => String(s), mdPreview: (s) => String(s), ago: () => 'now', setInterval: () => 0, setTimeout, document: { querySelector: () => null }, Dock: {}, Files: {},
    Company: { at: (p) => `${p}?project=p1`, changed: (x) => calls.push(['changed', x]), redraw: () => calls.push(['redraw']), place: () => '' },
    api: (p, o) => { calls.push(['api', p, o]); return Promise.resolve({ id: 'p1' }); },
    toast: (m, err) => calls.push(['toast', m, err]), CSS: { escape: (s) => s },
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(`${read('public', 'project-overview.js')}\nthis.ProjectOverview = ProjectOverview;`, ctx);
  return { PO: ctx.ProjectOverview, calls, ctx };
}

test("web: a card's question is a Needs you row with the Chief's head, its choices as chips and no chat to open", () => {
  const { PO } = load();
  const html = PO.rows([row]);
  assert.match(html, /data-po-card="c1"/);
  assert.match(html, /data-st="idle"/, "the Chief's head: it is the Chief's question");
  assert.match(html, /Open PRs/);
  assert.match(html, /Which repository\?/);
  assert.match(html, /data-po-pick="acme\/api"[^>]*>acme\/api</);
  assert.match(html, /data-po-pick="acme\/web"/);
  assert.doesNotMatch(html, /data-po-chat|data-po-bot|data-po-chief/);
  // With no choice there are no chips: the owner types the answer on the card.
  assert.doesNotMatch(PO.rows([{ ...row, choices: [] }]), /data-po-pick/);
});

test('web: a card\'s question comes out of Blockers into Needs you with the other questions', () => {
  const { PO, ctx } = load({ api: () => new Promise(() => {}) });
  assert.equal(typeof PO.questions, 'function');
  const src = read('public', 'project-overview.js');
  assert.match(src, /rows\(d\.blockers\.filter\(\(x\) => x\.state !== 'asks'\)/);
  assert.ok(ctx);
});

// A tap on a chip answers the card: POST /company/cards/:id/answer with the choice; the row's own tap shows the card.
test('web: a chip posts the owner\'s answer to the card, and a tap on the row rings the card\'s tile', async () => {
  const ringed = [];
  const tile = { scrollIntoView: (o) => ringed.push(['scroll', o]), setAttribute: (k) => ringed.push(['set', k]), removeAttribute: () => {}, classList: { add: (c) => ringed.push(['add', c]), remove: () => {} } };
  const { PO, calls } = load({ document: { querySelector: (sel) => (/c1/.test(sel) ? tile : null) } });
  const chip = { dataset: { poPick: 'acme/api' }, disabled: false };
  const el = { dataset: { poCard: 'c1' }, querySelectorAll: (sel) => (sel === '[data-po-pick]' ? [chip] : []) };
  const root = { querySelectorAll: (sel) => (sel === '[data-po-card]' ? [el] : []), querySelector: () => null };
  PO.wire(root, { id: 'p1' });
  await chip.onclick({ stopPropagation() {} });
  assert.equal(chip.disabled, true);
  const post = calls.find((x) => x[0] === 'api');
  assert.equal(post[1], '/company/cards/c1/answer?project=p1');
  assert.equal(post[2].method, 'POST');
  assert.equal(JSON.stringify(post[2].body), '{"text":"acme/api"}');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(calls.some((x) => x[0] === 'changed'), 'the project as it is now draws again');
  // The row itself shows the card.
  el.onclick({ target: { closest: () => null } });
  assert.ok(ringed.some((x) => x[0] === 'scroll'));
  assert.ok(ringed.some((x) => x[1] === 'po-ringed' || x[1] === 'data-po-ring'));
});

test('web: a refused answer is said in the server\'s words and the row is drawn again', async () => {
  const { PO, calls } = load({ api: () => Promise.reject(new Error('That card asks nothing now.')) });
  const chip = { dataset: { poPick: 'x' }, disabled: false };
  const el = { dataset: { poCard: 'c1' }, querySelectorAll: () => [chip] };
  PO.wire({ querySelectorAll: (sel) => (sel === '[data-po-card]' ? [el] : []), querySelector: () => null }, { id: 'p1' });
  await chip.onclick({ stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(JSON.stringify(calls.find((x) => x[0] === 'toast')), '["toast","That card asks nothing now.",true]');
  assert.ok(calls.some((x) => x[0] === 'redraw'));
});

// The snapshot is up to 30 s old: right after an answer the row follows the project's own cards, so a chip never answers a question that moved on.
test("web: right after an answer the card's row says the next question, or is gone, though the snapshot is old", async () => {
  const snapshot = { projectId: 'p1', at: 'x', work: [], replies: [], blockers: [row, { id: 'r1', botId: 'b1', name: 'Coder', state: 'asks', text: 'Go ahead?', at: 'x' }] };
  const { PO } = load({ api: (p) => Promise.resolve(p.startsWith('/company/overview') ? snapshot : { files: [] }), Company: { at: (p) => p, changed() {}, redraw() {}, place: () => '' } });
  const asking = (answers) => ({ id: 'c1', state: 'asking', questions: [{ q: 'Which repository?', choices: ['acme/api', 'acme/web'] }, { q: 'Which period?', choices: ['week', 'month'] }], answers });
  const c = { id: 'p1', goal: '', cards: [asking([])] };
  PO.html(c);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(JSON.stringify(PO.questions(c).map((x) => [x.id, x.text, x.choices])), '[["card:c1","Which repository?",["acme/api","acme/web"]],["r1","Go ahead?",null]]');
  // Answered the first: the row is the second question, with its own choices, and a chip's tap would answer that one.
  const next = PO.questions({ ...c, cards: [asking([{ q: 'Which repository?', a: 'acme/api' }])] });
  assert.equal(JSON.stringify(next.map((x) => [x.id, x.text, x.choices])), '[["card:c1","Which period?",["week","month"]],["r1","Go ahead?",null]]');
  assert.match(PO.rows(next), /data-po-pick="week"/);
  assert.doesNotMatch(PO.rows(next), /data-po-pick="acme\/api"/);
  // Every question answered (built), no longer asking, or gone: the row is gone; the others stay.
  for (const cards of [[{ id: 'c1', state: 'building', answers: [] }], [{ ...asking([]), state: 'ready' }], [asking([{ q: 'a', a: 'x' }, { q: 'b', a: 'y' }])], []]) {
    assert.equal(JSON.stringify(PO.questions({ ...c, cards }).map((x) => x.id)), '["r1"]');
  }
});
