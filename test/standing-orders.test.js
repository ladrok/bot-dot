// Standing orders (ADR 322, #1950): after three yeses to one kind of prepared action within 60 days the next look may ask once, and a yes lets
// botdot take that kind of step by itself. Only a kind that reaches no one can stand: the server refuses the rest whatever the settings say.
// The unit of it: the module, over a table of kinds the test makes, with no server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const standingLib = require('../lib/standing-orders');
const offersLib = require('../lib/offers');
const prepared = require('../lib/prepared-actions');

const DAY = 864e5;
const T0 = new Date('2026-12-07T09:00:00Z');
const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'standing-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

// The kinds of the test: one that reaches no one and says how it stands, one that reaches someone, one that does not say.
const standing = (over = {}) => ({ label: (lang) => `adding a thing (${lang})`, answer: 'add', undo: async () => {}, ...over });
const kinds = () => ({
  thing: { reachesNoOne: true, standing: standing() },
  block: { reachesNoOne: true, standing: standing({ actions: (c) => [c.action] }) },
  mail: { reachesNoOne: false },
  invite: { reachesNoOne: false, standing: standing() }, // a kind cannot stand by naming hooks alone: it must say it reaches no one
  vague: { standing: standing() }, // says nothing of whom it reaches
  half: { reachesNoOne: true, standing: { label: () => 'x' } }, // no way to take the step or to undo it
});

function make({ settings = {}, now = T0 } = {}) {
  const dir = tmp();
  let clock = now;
  let held = { ...settings };
  const store = { get: () => ({ ...held }), update: (input) => { held = { ...held, ...input }; return held; } };
  const offers = offersLib.create(dir, { now: () => clock });
  const k = kinds();
  let day = '2026-12-07';
  const orders = standingLib.create({ dataDir: dir, settings: store, offers, kinds: k, today: () => day, now: () => clock });
  return { orders, offers, store, dir, setNow: (d) => { clock = d; }, setDay: (d) => { day = d; }, kinds: k, held: () => held };
}
const yes = (offers, kind, at = T0) => offers.record({ key: offersLib.keyOf('card', kind), text: `a ${kind}`, by: { id: 'chief', name: 'Chief' }, source: 'card', kind, answer: 'yes', at: at.toISOString() });

test('only a kind that says it reaches no one, and says how it stands, can stand', () => {
  const { orders } = make();
  assert.equal(orders.can('thing'), true);
  for (const kind of ['mail', 'invite', 'vague', 'half', 'nothing-like-it', '__proto__', 'constructor', undefined, 7]) assert.equal(orders.can(kind), false, String(kind));
});

test('a standing order for a kind that reaches someone cannot be given, by the tool or by a yes', () => {
  const { orders, held } = make();
  for (const kind of ['mail', 'invite', 'vague', 'half', 'nope']) {
    assert.throws(() => orders.allow(kind), (e) => e.status === 400 && /only a step that reaches no one/.test(e.message), kind);
  }
  assert.equal(held().standingOrders, undefined, 'nothing was written');
  assert.deepEqual(orders.list(), []);
  assert.equal(orders.allow('thing'), true);
  assert.equal(orders.allow('thing'), false, 'giving it again changes nothing');
  assert.deepEqual(orders.list().map((o) => o.kind), ['thing']);
});

test('a standing order for a mail or an invitation written into the settings file does nothing', () => {
  const written = { standingOrders: { mail: { since: T0.toISOString() }, invite: { since: T0.toISOString() }, thing: { since: T0.toISOString() }, vague: {}, '': {} } };
  const { orders } = make({ settings: written });
  assert.deepEqual(orders.list().map((o) => o.kind), ['thing'], 'read through the same check');
  assert.equal(orders.stands('mail'), false);
  assert.equal(orders.stands('invite'), false);
  assert.equal(orders.takeStep('mail', {}), false);
  assert.equal(orders.takeStep('invite', {}), false);
  assert.equal(orders.stands('thing'), true);
  // and what the settings store would keep of them
  assert.deepEqual(Object.keys(standingLib.clean(written.standingOrders, kinds())), ['thing']);
  assert.deepEqual(standingLib.clean('mail', kinds()), {});
  assert.deepEqual(standingLib.clean(['thing'], kinds()), {});
});

test('an order ends by chat: the kind is gone and its card comes again', () => {
  const { orders } = make();
  orders.allow('thing');
  assert.equal(orders.end('thing'), true);
  assert.equal(orders.stands('thing'), false);
  assert.equal(orders.takeStep('thing', {}), false);
  assert.equal(orders.end('thing'), false, 'there was none');
});

test('after the third yes to one kind within 60 days the next look may ask, and not before', () => {
  const { orders, offers } = make();
  yes(offers, 'thing');
  yes(offers, 'thing');
  assert.deepEqual(orders.askable(), [], 'two are not three');
  yes(offers, 'thing');
  assert.deepEqual(orders.askable().map((o) => [o.kind, o.count]), [['thing', 3]]);
  assert.equal(orders.askable()[0].label('en'), 'adding a thing (en)');
  // another kind's yeses are another count
  yes(offers, 'block');
  yes(offers, 'block');
  assert.deepEqual(orders.askable().map((o) => o.kind), ['thing']);
});

test('yeses older than 60 days do not count, and a kind that reaches someone is never asked about', () => {
  const { orders, offers } = make();
  for (let i = 0; i < 3; i++) yes(offers, 'thing', new Date(T0.getTime() - 61 * DAY));
  for (let i = 0; i < 5; i++) yes(offers, 'mail');
  assert.deepEqual(orders.askable(), []);
  yes(offers, 'thing', new Date(T0.getTime() - 59 * DAY));
  yes(offers, 'thing', new Date(T0.getTime() - 10 * DAY));
  assert.deepEqual(orders.askable(), [], 'two of them are inside the 60 days');
  yes(offers, 'thing');
  assert.deepEqual(orders.askable().map((o) => o.kind), ['thing']);
});

test('the question is asked once: not again while it waits, and not after a no for 90 days', () => {
  const { orders, offers, setNow } = make();
  for (let i = 0; i < 3; i++) yes(offers, 'thing');
  assert.equal(orders.askable().length, 1);
  orders.asked('thing');
  assert.deepEqual(orders.askable(), [], 'asked once, and unanswered: not again');
  setNow(new Date(T0.getTime() + 1000));
  for (let i = 0; i < 3; i++) yes(offers, 'thing', new Date(T0.getTime() + 2000));
  setNow(new Date(T0.getTime() + 5000));
  assert.equal(orders.askable().length, 1, 'three more yeses since it was asked');
  // A no: the record holds it for 90 days (ADR 292), under the question's own key
  offers.record({ key: offersLib.keyOf('You keep saying yes'), keys: [standingLib.keyOf('thing')], text: 'Shall I do this by myself from now on?', by: { id: 'chief', name: 'Chief' }, source: 'look', answer: 'no', at: new Date(T0.getTime() + 5000).toISOString() });
  assert.deepEqual(orders.askable(), []);
  setNow(new Date(T0.getTime() + 89 * DAY));
  assert.deepEqual(orders.askable(), [], 'it holds 89 days on');
  for (let i = 0; i < 3; i++) yes(offers, 'thing', new Date(T0.getTime() + 89 * DAY));
  assert.deepEqual(orders.askable(), []);
  setNow(new Date(T0.getTime() + 96 * DAY));
  for (let i = 0; i < 3; i++) yes(offers, 'thing', new Date(T0.getTime() + 95 * DAY));
  assert.equal(orders.askable().length, 1, 'after the 90 days, with three yeses since');
});

test('a kind that stands is not asked about again', () => {
  const { orders, offers } = make();
  for (let i = 0; i < 3; i++) yes(offers, 'thing');
  orders.allow('thing');
  assert.deepEqual(orders.askable(), []);
});

test('at most 5 steps a day are taken; a sixth is a card again, and the next day starts at none', () => {
  const { orders, setDay } = make();
  orders.allow('thing');
  assert.deepEqual([1, 2, 3, 4, 5].map(() => orders.takeStep('thing', {})), [true, true, true, true, true]);
  assert.equal(orders.stepsToday(), 5);
  assert.equal(orders.takeStep('thing', {}), false, 'the sixth');
  assert.equal(orders.stepsToday(), 5, 'a refusal counts nothing');
  setDay('2026-12-08');
  assert.equal(orders.stepsToday(), 0);
  assert.equal(orders.takeStep('thing', {}), true);
  assert.equal(standingLib.MAX_A_DAY, 5);
});

test('the count of the day survives a restart', () => {
  const a = make();
  a.orders.allow('thing');
  for (let i = 0; i < 5; i++) a.orders.takeStep('thing', {});
  const again = standingLib.create({ dataDir: a.dir, settings: a.store, offers: a.offers, kinds: a.kinds, today: () => '2026-12-07', now: () => T0 });
  assert.equal(again.takeStep('thing', {}), false);
  assert.equal(again.stands('thing'), true, 'and so does the order, in the settings');
});

test("a step that calls an app's action that reaches people is refused, whatever the kind says", () => {
  const { orders } = make();
  orders.allow('block');
  assert.equal(orders.takeStep('block', { action: 'GOOGLECALENDAR_CREATE_EVENT' }), true);
  for (const action of ['GMAIL_SEND_EMAIL', 'GOOGLECALENDAR_INVITE_ATTENDEES', 'SLACK_POST_MESSAGE', 'GOOGLECALENDAR_DELETE_EVENT', 'STRIPE_CREATE_PAYMENT_TRANSFER', 'GOOGLECALENDAR_PATCH_EVENT_SHARE']) {
    assert.equal(orders.takeStep('block', { action }), false, action);
  }
  assert.equal(orders.stepsToday(), 1, 'only the step that was taken');
});

test('every kind of prepared action says whether it reaches anyone; a kind that stands has what a step needs', () => {
  for (const [name, kind] of Object.entries(prepared.KINDS)) {
    assert.equal(typeof kind.reachesNoOne, 'boolean', `${name} says whether it reaches no one`);
    if (kind.reachesNoOne) {
      assert.equal(typeof kind.standing?.label, 'function', `${name} says what it is asked as`);
      assert.equal(typeof kind.standing.answer, 'string', `${name} says which answer of its card is the step`);
      assert.ok(kind.answers.includes(kind.standing.answer), `${name}: that answer is one its card takes`);
      assert.equal(typeof kind.standing.undo, 'function', `${name} takes its step back`);
    }
  }
  assert.equal(prepared.KINDS.mail.reachesNoOne, false);
  assert.equal(prepared.KINDS.invite.reachesNoOne, false);
  assert.equal(standingLib.standable(prepared.KINDS, 'mail'), false);
  assert.equal(standingLib.standable(prepared.KINDS, 'invite'), false);
});

test("the look's [[standing: kind]] line becomes the question and its buttons, for a kind it was told of and no other", () => {
  const offered = [{ kind: 'thing', text: 'Shall I do this by myself from now on?', choices: ['Yes', 'No'] }];
  const q = standingLib.split('Something the look wrote.\n[[standing: thing]]', offered);
  assert.equal(q.ask, 'thing');
  assert.equal(q.text, 'Shall I do this by myself from now on?\n[[choices: Yes | No]]', "the look's own words are not the question");
  assert.deepEqual(standingLib.split('x [[standing: mail]] y', offered), { text: 'x y', ask: null }, 'a kind it was not told of');
  assert.deepEqual(standingLib.split('x\n[[standing: thing]]', []), { text: 'x', ask: null }, 'told of none');
  assert.deepEqual(standingLib.split('x\n[[standing: thing]]', null), { text: 'x', ask: null });
  assert.deepEqual(standingLib.split('plain', offered), { text: 'plain', ask: null });
  assert.equal(standingLib.split('[[ standing : THING ]]', offered).ask, 'thing');
});

test('the block a look reads names each kind and says it asks once', () => {
  assert.equal(standingLib.promptBlock([], 'en'), '');
  const block = standingLib.promptBlock([{ kind: 'thing', count: 3, label: (l) => `adding a thing (${l})` }], 'pl');
  assert.match(block, /Standing orders on offer/);
  assert.match(block, /- thing: adding a thing \(pl\)/);
  assert.match(block, /\[\[standing: kind\]\]/);
  assert.match(block, /asks only once/);
});

test('the record keeps the kind of a yes, and ignores a kind that is not a name', () => {
  const { offers } = make();
  assert.equal(yes(offers, 'todo').kind, 'todo');
  assert.equal(offers.record({ key: 'k', text: 't', by: { id: 'chief', name: 'C' }, source: 'chat', answer: 'yes', kind: 'a b; <x>' }).kind, undefined);
  assert.equal(offers.record({ key: 'k2', text: 't', by: { id: 'chief', name: 'C' }, source: 'chat', answer: 'yes' }).kind, undefined);
});

test('a card of a step botdot took by itself has one button, Undo, and says so when it was taken back', () => {
  prepared.KINDS.thing = { reachesNoOne: true, answers: ['add', 'no'], standing: standing(), named: (p) => `"${p.lines[0]}"`, card: (p) => ({ title: 'Thing', status: p.state === 'sent' ? 'Added' : 'Not added', buttons: ['ready', 'failed'].includes(p.state) ? [{ answer: 'add', label: 'Add', primary: true }] : [] }) };
  try {
    const m = (extra) => ({ role: 'chief', prepared: { id: 'p1', kind: 'thing', state: 'sent', lines: ['Send the invoice'], ...extra } });
    assert.deepEqual(prepared.shown(m({}), {}).card, { title: 'Thing', status: 'Added', buttons: [] }, 'a tapped one has none');
    const stood = prepared.shown(m({ standing: true }), {});
    assert.deepEqual(stood.card, { title: 'Thing', status: 'Added', buttons: [{ answer: 'undo', label: 'Undo' }] });
    assert.equal(stood.standing, true);
    assert.deepEqual(prepared.shown(m({ standing: true, state: 'undone' }), {}).card, { title: 'Thing', status: 'Taken back', buttons: [] });
    assert.deepEqual(prepared.shown(m({ standing: true, state: 'ready' }), {}).card.buttons.map((b) => b.answer), ['add'], 'one that has not been taken has its own button');
    assert.equal(prepared.standingLine(m({}).prepared, 'en'), 'By myself, as you allowed: "Send the invoice"');
    assert.match(prepared.standingLine(m({}).prepared, 'pl'), /Send the invoice/, 'in the owner\'s language');
    assert.equal(prepared.refusal('thing', 'undone', 'en'), 'It was taken back already.');
    // What the Chief is told of it, once
    const sent = prepared.told(m({ standing: true }), {});
    assert.match(sent, /standing order/);
    assert.match(sent, /by itself/);
    assert.match(sent, /"Send the invoice"/);
    assert.doesNotMatch(sent, /I tapped Add/, 'the owner tapped nothing');
    assert.match(prepared.told(m({ standing: true, state: 'undone' }), {}), /I tapped Undo/);
    assert.equal(prepared.told({ ...m({ standing: true }), prepared: { ...m({ standing: true }).prepared, told: true } }, {}), null, 'once');
  } finally { delete prepared.KINDS.thing; }
});

test('a step that failed is given back: the day\'s count goes down by one, never below nothing, and only for today', () => {
  const { orders } = make();
  orders.allow('block');
  assert.equal(orders.takeStep('block', { action: 'GOOGLECALENDAR_CREATE_EVENT' }), true);
  assert.equal(orders.takeStep('block', { action: 'GOOGLECALENDAR_CREATE_EVENT' }), true);
  assert.equal(orders.stepsToday(), 2);
  orders.giveBack();
  assert.equal(orders.stepsToday(), 1);
  orders.giveBack();
  orders.giveBack();
  assert.equal(orders.stepsToday(), 0);
});
