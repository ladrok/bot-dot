// The keypad's rules (public/keypad.js, #495): the pages, built from the list's own order, and what a key press
// does. Pure functions, run in node as the page loads them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Keypad = require('../public/keypad.js');

const bot = (name, more = {}) => ({ id: name.toLowerCase(), name, group: '', pinned: 0, order: 0, ...more });
const grp = (name, more = {}) => ({ id: `g-${name.toLowerCase()}`, name, members: ['a', 'b'], category: '', pinned: 0, order: 0, ...more });
// Each page as "name: key, key" (a group's key with a # before it).
const shape = (pages) => pages.map((p) => `${p.kind}:${p.name}: ${p.keys.map((k) => (k.members ? `#${k.name}` : k.name)).join(', ')}`);

// ---------- pages ----------

test('pages: with no categories every bot and group is on one page, Other', () => {
  assert.deepEqual(shape(Keypad.pages([bot('Writer'), bot('Coder')], [grp('Dev')])), ['other:Other: Coder, Writer, #Dev']);
});

test('pages: the pinned bots and groups are the first page, in the one order of `pinned` (#276)', () => {
  const pages = Keypad.pages(
    [bot('Coder', { group: 'Work' }), bot('Lights', { pinned: 3, group: 'Home' }), bot('News', { pinned: 1 })],
    [grp('Dev', { pinned: 4 }), grp('Evening', { pinned: 2, category: 'Home' }), grp('Ops', { category: 'Work' })],
  );
  assert.deepEqual(shape(pages), ['pinned:Pinned: News, #Evening, Lights, #Dev', 'category:Work: Coder, #Ops']);
  // A bot and a group on the same place (kept from before one order): the bot first, as the page stood then.
  assert.deepEqual(shape(Keypad.pages([bot('News', { pinned: 1 })], [grp('Dev', { pinned: 1 })])), ['pinned:Pinned: News, #Dev']);
});

test('pages: categories A to Z, whatever their case, and Other last', () => {
  const pages = Keypad.pages(
    [bot('A', { group: 'work' }), bot('B'), bot('C', { group: 'Home' }), bot('D', { group: 'money' })],
    [grp('Lab', { category: 'Lab' })],
  );
  assert.deepEqual(shape(pages), ['category:Home: C', 'category:Lab: #Lab', 'category:money: D', 'category:work: A', 'other:Other: B']);
});

test('pages: keys in the order of `order`, and A to Z where `order` is 0; groups after the bots of their category', () => {
  const pages = Keypad.pages(
    [bot('Zed', { group: 'Home', order: 1 }), bot('beta', { group: 'Home' }), bot('Alpha', { group: 'Home' }), bot('Yak', { group: 'Home', order: 2 })],
    [grp('Two', { category: 'Home', order: 2 }), grp('One', { category: 'Home', order: 1 }), grp('Free', { category: 'Home' })],
  );
  assert.deepEqual(shape(pages), ['category:Home: Zed, Yak, Alpha, beta, #One, #Two, #Free']);
});

test('pages: an empty page is left out: no pinned page without pins, no Other without loose bots', () => {
  assert.deepEqual(shape(Keypad.pages([bot('A', { group: 'Home' })], [])), ['category:Home: A']);
  assert.deepEqual(Keypad.pages([], []), []);
  // A category whose only bot is pinned has no page of its own.
  assert.deepEqual(shape(Keypad.pages([bot('A', { group: 'Home', pinned: 1 }), bot('B', { group: 'Work' })], [])), ['pinned:Pinned: A', 'category:Work: B']);
});

test('pages: a page holds every key of its category, more than nine too', () => {
  const many = Array.from({ length: 12 }, (_, i) => bot(`Bot ${String(i + 1).padStart(2, '0')}`, { group: 'Home' }));
  const [home] = Keypad.pages(many, []);
  assert.equal(home.keys.length, 12);
  assert.equal(home.keys[11].name, 'Bot 12');
});

test('pages: the list and the keypad share one order: byPlace and categoryNames are the list\'s', () => {
  assert.equal(typeof Keypad.byPlace, 'function');
  const sorted = [bot('b'), bot('A', { order: 2 }), bot('c', { order: 1 })].sort(Keypad.byPlace).map((b) => b.name);
  assert.deepEqual(sorted, ['c', 'A', 'b']);
  assert.deepEqual(Keypad.categoryNames([bot('x', { group: 'work' }), bot('y', { group: 'Home' }), bot('z')], [grp('g', { category: 'Lab' })]), ['Home', 'Lab', 'work']);
});

// ---------- keys ----------

// A press: the key, its modifiers, and whether a text field has focus. The keypad: the digits that open a key (#366).
const upTo = (n) => new Set(Array.from({ length: n }, (_, i) => i + 1));
const press = (key, more = {}, at = { digits: upTo(4) }) => Keypad.press({ key, ctrl: false, alt: false, meta: false, shift: false, inField: false, ...more }, at);

test('keys: 1 to 9 open the key that digit belongs to', () => {
  assert.deepEqual(press('1'), { action: 'open', digit: 1 });
  assert.deepEqual(press('4'), { action: 'open', digit: 4 });
  assert.deepEqual(press('9', {}, { digits: upTo(9) }), { action: 'open', digit: 9 });
  assert.deepEqual(press('7', {}, { digits: new Set([2, 7]) }), { action: 'open', digit: 7 }, 'a bot\'s own 7, with only four keys');
});

test('keys: a digit no key has, 0, or a digit with Ctrl, Alt or Meta does nothing', () => {
  assert.equal(press('5'), null);
  assert.equal(press('0'), null);
  assert.equal(press('1', {}, { digits: new Set() }), null, 'no key');
  for (const mod of ['ctrl', 'alt', 'meta']) assert.equal(press('2', { [mod]: true }), null, mod);
});

// ---------- digits (#366) ----------

test('digits: with no hotkey, the first nine shown keys get 1 to 9 in reading order', () => {
  const keys = Array.from({ length: 11 }, (_, i) => bot(`b${i}`));
  const map = Keypad.digits([{ keys }], keys);
  assert.deepEqual([...map].map(([d, x]) => [d, x.name]), keys.slice(0, 9).map((x, i) => [i + 1, x.name]));
  assert.equal(Keypad.digitOf(map, keys[9]), 0, 'the tenth has none');
});

test("digits: a bot's own hotkey is its own; the free digits go to the others in order, groups too", () => {
  const a = bot('a'), b = bot('b', { hotkey: 1 }), c = bot('c'), g = grp('g'), d = bot('d', { hotkey: 3 });
  const keys = [a, b, c, g, d];
  const map = Keypad.digits([{ keys }], keys);
  assert.deepEqual([a, b, c, g, d].map((x) => Keypad.digitOf(map, x)), [2, 1, 4, 5, 3]);
});

test('digits: a hotkey works from a folded page, whose keys take no free digit', () => {
  const a = bot('a'), hid = bot('hid', { hotkey: 2 }), other = bot('other');
  const map = Keypad.digits([{ keys: [a] }, { keys: [hid, other] }], [a]);
  assert.equal(map.get(2), hid);
  assert.equal(map.get(1), a);
  assert.equal(Keypad.digitOf(map, other), 0);
  assert.equal(map.size, 2);
});

test('digits: nine hotkeys leave none for the rest; a group never has one of its own', () => {
  const own = Array.from({ length: 9 }, (_, i) => bot(`o${i}`, { hotkey: i + 1 }));
  const g = grp('g', { hotkey: 1 }), x = bot('x');
  const keys = [g, x, ...own];
  const map = Keypad.digits([{ keys }], keys);
  assert.equal(map.get(1).name, 'o0');
  assert.equal(Keypad.digitOf(map, g), 0);
  assert.equal(Keypad.digitOf(map, x), 0);
});

test('keys: while a text field has focus a digit stays in the field', () => {
  for (const key of ['1', '2', '3', '9']) assert.equal(press(key, { inField: true }), null, key);
});

test('keys: Tab is the browser\'s: every page is shown, so there is none to move to (#508)', () => {
  assert.equal(press('Tab'), null);
  assert.equal(press('Tab', { shift: true }), null);
});

test('keys: Esc opens the Chief, a text field focused or not', () => {
  assert.deepEqual(press('Escape'), { action: 'chief' });
  assert.deepEqual(press('Escape', { inField: true }), { action: 'chief' });
});

test('keys: Ctrl+K goes to search, a text field focused or not; K alone is a letter', () => {
  assert.deepEqual(press('k', { ctrl: true }), { action: 'search' });
  assert.deepEqual(press('K', { ctrl: true, inField: true }), { action: 'search' });
  assert.deepEqual(press('k'), { action: 'type', key: 'k' }, 'K alone starts a message');
  assert.equal(press('k', { ctrl: true, alt: true }), null);
  assert.equal(press('Enter'), null);
});

test('keys: a character typed with no field focused starts a message in the open chat; digits and a space do not (#1076)', () => {
  for (const key of ['a', 'Z', 'ż', '?', '@', '/']) assert.deepEqual(press(key), { action: 'type', key }, key);
  assert.deepEqual(press('A', { shift: true }), { action: 'type', key: 'A' });
  for (const key of ['0', '5', ' ', 'Enter', 'ArrowDown', 'Backspace', 'F2']) assert.equal(press(key), null, key);
  for (const mod of ['ctrl', 'alt', 'meta']) assert.equal(press('a', { [mod]: true }), null, mod);
  assert.equal(press('a', { inField: true }), null, 'in a field the letter is the field\'s');
});

// ---------- moves (#499) ----------

// A keypad of three pages: Pinned (News, Lights, #Evening), Home (Garden, Mail, Cook, #Kitchen, #Porch), Other (Notes).
const MOVE_BOTS = [
  bot('News', { pinned: 1, group: 'Work' }), bot('Lights', { pinned: 2 }),
  bot('Garden', { group: 'Home', order: 1 }), bot('Mail', { group: 'Home', order: 2 }), bot('Cook', { group: 'Home', order: 3 }),
  bot('Notes'),
];
const MOVE_GROUPS = [grp('Evening', { pinned: 3 }), grp('Kitchen', { category: 'Home', order: 1 }), grp('Porch', { category: 'Home', order: 2 })];
const movePages = () => Keypad.pages(MOVE_BOTS, MOVE_GROUPS);
// Drag the key called `name` and drop it on page `to`: on its key at `at`, or on its heading (no `at`).
const move = (name, to, at) => { const pages = movePages(); return Keypad.move(pages, pages.flatMap((p) => p.keys).find((k) => k.name === name), to, at); };

test('moves: the pages the moves below start from', () => {
  assert.deepEqual(shape(movePages()), ['pinned:Pinned: News, Lights, #Evening', 'category:Home: Garden, Mail, Cook, #Kitchen, #Porch', 'other:Other: Notes']);
});

test('moves: a key dropped on another key of its page takes that key\'s place, counted among its own kind', () => {
  assert.deepEqual(move('Cook', 1, 0), { group: 'Home', order: 1 }, 'onto the first: first');
  assert.deepEqual(move('Garden', 1, 2), { group: 'Home', order: 3 }, 'onto the third: third, the others move up');
  assert.deepEqual(move('Garden', 1, 1), { group: 'Home', order: 2 });
  assert.deepEqual(move('Porch', 1, 3), { group: 'Home', order: 1 }, 'a group onto the first group: the first group');
  assert.deepEqual(move('Lights', 0, 0), { pinned: 1 }, 'among the pinned ones: its pin');
  assert.deepEqual(move('News', 0, 1), { pinned: 2 });
});

test('moves: bots stay before groups: a bot dropped on a group is the last bot, a group on a bot the first group', () => {
  assert.deepEqual(move('Garden', 1, 4), { group: 'Home', order: 3 });
  assert.deepEqual(move('Porch', 1, 0), { group: 'Home', order: 1 });
});

test('moves: dropped where it is, or on its own page\'s heading when it is last there already, a key does not move', () => {
  assert.equal(move('Mail', 1, 1), null);
  assert.equal(move('Kitchen', 1, 3), null);
  assert.equal(move('Lights', 0, 1), null);
  assert.equal(move('Cook', 1), null, 'the last bot of its page');
  assert.equal(move('Evening', 0), null);
});

test('moves: on the Pinned heading a key is pinned last; on a category\'s it goes last there; on Other\'s it leaves its category', () => {
  assert.deepEqual(move('Mail', 0), { pinned: 4 });
  assert.deepEqual(move('Kitchen', 0), { pinned: 4 }, 'a group: last of everything pinned');
  assert.deepEqual(move('Notes', 1), { group: 'Home', order: 4 });
  assert.deepEqual(move('Evening', 1), { group: 'Home', order: 3 }, 'a pinned group to a category: last among its groups');
  assert.deepEqual(move('Lights', 2), { group: '', order: 2 }, 'a pinned bot onto Other');
  assert.deepEqual(move('Cook', 2), { group: '', order: 2 });
});

test('moves: on its own page\'s heading a key goes last there (#508)', () => {
  assert.deepEqual(move('Mail', 1), { group: 'Home', order: 3 });
  assert.deepEqual(move('Kitchen', 1), { group: 'Home', order: 2 });
  assert.deepEqual(move('News', 0), { pinned: 3 });
});

test('moves: on Pinned bots and groups share one order: a group goes before a bot, a bot after a group (#276)', () => {
  assert.deepEqual(move('Evening', 0, 0), { pinned: 1 }, 'a group onto the first bot: first');
  assert.deepEqual(move('Evening', 0, 1), { pinned: 2 }, 'a group between two bots');
  assert.deepEqual(move('News', 0, 2), { pinned: 3 }, 'a bot onto the group after it: below the group');
  assert.deepEqual(move('Lights', 0, 2), { pinned: 3 }, 'the last bot onto the group after it');
  assert.deepEqual(move('Kitchen', 0, 1), { pinned: 2 }, 'a group from a category, between two pinned bots');
  assert.deepEqual(move('Kitchen', 0, 0), { pinned: 1 }, 'onto the first key, as onto the Chief: pinned first');
  assert.deepEqual(move('Mail', 0, 2), { pinned: 3 }, 'a bot from a category, onto a pinned group: before it');
  // The issue's two moves, each from what the one before left.
  const team = (name, pinned) => grp(name, { pinned });
  let pages = Keypad.pages([bot('Builder', { pinned: 1 }), bot('Quoter', { pinned: 2 })], [team('Builder Team', 3), team('Quoter Team', 4)]);
  const key = (name) => pages[0].keys.find((k) => k.name === name);
  assert.deepEqual(Keypad.move(pages, key('Builder Team'), 0, 0), { pinned: 1 });
  pages = Keypad.pages([bot('Builder', { pinned: 2 }), bot('Quoter', { pinned: 3 })], [team('Builder Team', 1), team('Quoter Team', 4)]);
  assert.deepEqual(shape(pages), ['pinned:Pinned: #Builder Team, Builder, Quoter, #Quoter Team']);
  assert.deepEqual(Keypad.move(pages, key('Quoter Team'), 0, 1), { pinned: 2 });
  assert.equal(Keypad.move(pages, key('Builder'), 0, 1), null, 'onto its own key');
});

test('moves: a key dropped on a key of another page takes that key\'s place there', () => {
  assert.deepEqual(move('Notes', 1, 1), { group: 'Home', order: 2 });
  assert.deepEqual(move('Mail', 0, 0), { pinned: 1 });
});

test('moves: a key that is on no page, or a page that is not there, moves nothing', () => {
  const pages = movePages();
  assert.equal(Keypad.move(pages, bot('Ghost', { group: 'Home' }), 1), null);
  assert.equal(Keypad.move(pages, pages[1].keys[0], 7), null);
});

// ---------- a key's status (#397) ----------

test('status: Working, then Needs you, then unread, then the last run: Done, Couldn\'t finish, else Idle', () => {
  const S = (o) => Keypad.status(o);
  assert.deepEqual(S({ running: true, needs: true, unread: 3, last: 'error' }), { kind: 'working', text: 'Working' });
  assert.deepEqual(S({ running: true, runs: 1 }), { kind: 'working', text: 'Working' }, 'one run: no count');
  assert.deepEqual(S({ running: true, runs: 2 }), { kind: 'working', text: 'Working ×2' });
  assert.deepEqual(S({ running: true, runs: 3, needs: true }), { kind: 'working', text: 'Working ×3' });
  assert.deepEqual(S({ runs: 2, last: 'success' }), { kind: 'done', text: 'Done' }, 'runs counts only while it works');
  assert.deepEqual(S({ needs: true, unread: 3 }), { kind: 'needs', text: 'Needs you' });
  assert.deepEqual(S({ unread: 2, last: 'success' }), { kind: 'unread', text: '2 unread' });
  assert.deepEqual(S({ last: 'success' }), { kind: 'done', text: 'Done' });
  assert.deepEqual(S({ last: 'error' }), { kind: 'failed', text: "Couldn't finish" });
  assert.deepEqual(S({ last: 'interrupted' }), { kind: 'failed', text: "Couldn't finish" });
  assert.deepEqual(S({ last: 'stopped' }), { kind: 'idle', text: 'Idle' }, 'the owner stopped it: nothing went wrong');
  assert.deepEqual(S({}), { kind: 'idle', text: 'Idle' });
  assert.deepEqual(S(), { kind: 'idle', text: 'Idle' });
});

test('status: a finished run the owner has seen says Idle; Couldn\'t finish and the rest stay', () => {
  const S = (o) => Keypad.status(o);
  assert.deepEqual(S({ last: 'success', seen: true }), { kind: 'idle', text: 'Idle' });
  assert.deepEqual(S({ last: 'error', seen: true }), { kind: 'failed', text: "Couldn't finish" });
  assert.deepEqual(S({ needs: true, last: 'success', seen: true }), { kind: 'needs', text: 'Needs you' }, 'Needs you stays until the owner acts');
  assert.deepEqual(S({ unread: 1, last: 'success', seen: true }), { kind: 'unread', text: '1 unread' });
  assert.deepEqual(S({ running: true, last: 'success', seen: true }), { kind: 'working', text: 'Working' });
});

test('status: a bot with a job that will run says Watching where it would say Idle, with when it last ran (ADR 187)', () => {
  const S = (o) => Keypad.status(o);
  assert.deepEqual(S({ watching: true, last: 'success', seen: true, lastTime: '07:12' }), { kind: 'idle', text: 'Watching, last 07:12' });
  assert.deepEqual(S({ watching: true }), { kind: 'idle', text: 'Watching' }, 'no run yet');
  assert.deepEqual(S({ watching: true, last: 'stopped', lastTime: '07:12' }), { kind: 'idle', text: 'Watching, last 07:12' });
  assert.deepEqual(S({ watching: true, last: 'success', lastTime: '07:12' }), { kind: 'done', text: 'Done' }, 'an unseen result comes first');
  assert.deepEqual(S({ watching: true, last: 'error', lastTime: '07:12' }), { kind: 'failed', text: "Couldn't finish" });
  assert.deepEqual(S({ watching: true, needs: true }), { kind: 'needs', text: 'Needs you' });
});

test('seen: the chat was read at or after the run ended; a server without readAt: never', () => {
  assert.equal(Keypad.seen('2026-11-03T08:00:01.000Z', '2026-11-03T08:00:00.000Z'), true);
  assert.equal(Keypad.seen('2026-11-03T08:00:00.000Z', '2026-11-03T08:00:00.000Z'), true);
  assert.equal(Keypad.seen('2026-11-03T07:59:59.000Z', '2026-11-03T08:00:00.000Z'), false, 'a run that ended after the last read: Done');
  assert.equal(Keypad.seen(undefined, '2026-11-03T08:00:00.000Z'), false);
  assert.equal(Keypad.seen('2026-11-03T08:00:00.000Z', undefined), false);
  assert.equal(Keypad.seen('2026-11-03T08:00:00.000Z', ''), false);
});

// ---------- spaces (ADR 132) ----------

const projects = [
  { id: 'p1', name: 'Quotz IT', teams: [{ id: 't1', bots: ['ops', 'planner'], lead: 'ops' }] },
  { id: 'p2', name: 'Mila', teams: [{ id: 't2', bots: ['coach'], lead: 'coach' }] },
];

test('projectOf: each team bot\'s project', () => {
  const of = Keypad.projectOf(projects);
  assert.equal(of.get('ops').id, 'p1');
  assert.equal(of.get('coach').id, 'p2');
  assert.equal(of.get('recipes'), undefined);
});

test('asksOf: Home lists every ask; a project only its own bots\' asks, a batch when one of its asks is', () => {
  const ask = (id) => ({ kind: 'ask', bot: { id } });
  const items = [ask('ops'), ask('coach'), ask('recipes'), { kind: 'batch', items: [ask('recipes'), ask('planner')] }, { kind: 'suggestion' }];
  assert.equal(Keypad.asksOf(items, null, projects), items);
  assert.deepEqual(Keypad.asksOf(items, projects[0], projects), [items[0], items[3]]);
  assert.deepEqual(Keypad.asksOf(items, projects[1], projects), [items[1]]);
});

test('asksOf: a bot in two projects has its asks on both project pages (ADR 252)', () => {
  const both = [{ id: 'p1', teams: [{ id: 't1', bots: ['dev'] }] }, { id: 'p2', teams: [], bots: ['dev'] }];
  const items = [{ kind: 'ask', bot: { id: 'dev' } }];
  assert.deepEqual(Keypad.asksOf(items, both[0], both), items);
  assert.deepEqual(Keypad.asksOf(items, both[1], both), items, 'not only on the first project it is in');
});

test('asksOf: a project also lists what was asked in its teams\' group chats, the Chief\'s too; nothing of other bots', () => {
  const groups = [{ id: 'g1', team: 't1' }, { id: 'g2', team: 't2' }, { id: 'g3' }];
  const items = [
    { kind: 'ask', bot: { id: 'chief' }, group: { id: 'g1' } }, // the Chief, in p1's team chat
    { kind: 'ask', bot: { id: 'recipes' }, group: { id: 'g1' } }, // a bot of no team, asked in p1's team chat
    { kind: 'ask', bot: { id: 'chief' } }, // the Chief's own chat: Home only
    { kind: 'ask', bot: { id: 'recipes' }, group: { id: 'g3' } }, // a group of no team: Home only
    { kind: 'suggestion', bot: { id: 'linkedin' } }, // a bot of no team: Home only
    { kind: 'batch', bot: { id: 'chief' }, group: { id: 'g2' }, items: [{ kind: 'ask', bot: { id: 'chief' }, group: { id: 'g2' } }] },
  ];
  assert.deepEqual(Keypad.asksOf(items, projects[0], projects, groups), [items[0], items[1]]);
  assert.deepEqual(Keypad.asksOf(items, projects[1], projects, groups), [items[5]]);
  assert.deepEqual(Keypad.asksOf(items, projects[0], projects), [], 'without the groups only its bots\' asks');
  assert.equal(Keypad.asksOf(items, null, projects, groups), items);
});

test('leadOf: a member\'s ask is drawn under its team\'s lead in a project; a lead\'s, a stranger\'s and a lone bot\'s are not (ADR 148)', () => {
  assert.equal(Keypad.leadOf(projects[0], 'planner'), 'ops');
  assert.equal(Keypad.leadOf(projects[0], 'ops'), null);
  assert.equal(Keypad.leadOf(projects[0], 'coach'), null);
  assert.equal(Keypad.leadOf(projects[1], 'coach'), null);
  assert.equal(Keypad.leadOf(projects[0], undefined), null);
  assert.equal(Keypad.leadOf({ teams: [{ id: 't', bots: ['a', 'b'] }] }, 'b'), null);
});

// ---------- what waits on a project's teams (ADR 205) ----------

test('teamWaits: an ask in a team chat is that team\'s chat; a bot\'s own ask is on its home team only', () => {
  const project = { teams: [
    { id: 'dev', bots: ['coder', 'qa', 'mgr'], lead: 'mgr' },
    { id: 'test', bots: ['load', 'qa'], lead: 'qa' },
  ] };
  const groups = [{ id: 'g-dev', team: 'dev' }, { id: 'g-test', team: 'test' }, { id: 'g-other' }];
  const items = [
    { kind: 'ask', bot: { id: 'coder' } },
    { kind: 'ask', bot: { id: 'load' }, group: { id: 'g-test' } }, // asked in the team chat
    { kind: 'batch', items: [{ bot: { id: 'coder' } }, { bot: { id: 'qa' } }] },
    { kind: 'ask', bot: { id: 'outsider' } },
  ];
  assert.deepEqual(Keypad.teamWaits(project, items, groups, ['mgr']), {
    dev: { bots: ['coder', 'mgr'], chat: 0 },
    test: { bots: ['qa'], chat: 1 }, // qa leads Testing: its ask is there, not on Dev
  });
  assert.equal(Keypad.homeTeam(project, 'qa'), 'test');
  assert.equal(Keypad.homeTeam(project, 'coder'), 'dev');
  assert.equal(Keypad.homeTeam(project, 'outsider'), null);
  assert.deepEqual(Keypad.teamWaits(project, [], groups), {});
  // A member's question in the team chat: the chat waits.
  assert.deepEqual(Keypad.teamWaits(project, [], [{ id: 'g-dev', team: 'dev', asks: { botId: 'qa', text: 'Which?' } }]), { dev: { bots: [], chat: 1 } });
});

// ---------- what waits in a project: the square's count (ADR 132) ----------

test('projectWaits: the square counts what the project page lists: team bots and its own bots, team-chat cards and questions, the Chief chat\'s cards', () => {
  const project = { id: 'p1', chiefChat: 'cc1', bots: ['solo'], teams: [{ id: 'dev', bots: ['coder', 'qa'], lead: 'coder' }] };
  const groups = [{ id: 'g-dev', team: 'dev' }, { id: 'g-other' }];
  const none = Keypad.projectWaits(project, [], groups);
  assert.equal(none, 0);
  // A team bot's card and a bot of the project itself: as the square counted the first before.
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', bot: { id: 'coder' } }, { kind: 'ask', bot: { id: 'solo' } }], groups), 2);
  // A bot's own question in its chat.
  assert.equal(Keypad.projectWaits(project, [], groups, ['qa', 'outsider']), 1);
  // A card asked in a team chat by the Chief or by a bot of no team of the project still waits in this project.
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', group: { id: 'g-dev' } }, { kind: 'ask', bot: { id: 'outsider' }, group: { id: 'g-dev' } }], groups), 2);
  // A member's question in a team chat lights the square; a card in the same chat is that chat's one wait, not two.
  assert.equal(Keypad.projectWaits(project, [], [{ id: 'g-dev', team: 'dev', asks: { botId: 'qa', text: 'Which?' } }]), 1);
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', group: { id: 'g-dev' } }], [{ id: 'g-dev', team: 'dev', asks: { botId: 'qa', text: 'Which?' } }]), 1);
  // A card the Chief asked in the project's own Chief chat, alone or in a batch; another project's Chief chat is not ours.
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', a: { chatId: 'cc1' } }], groups), 1);
  assert.equal(Keypad.projectWaits(project, [{ kind: 'batch', items: [{ a: { chatId: 'cc1' } }, { a: { chatId: 'cc1' } }] }], groups), 2);
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', a: { chatId: 'cc-other' } }, { kind: 'ask' }], groups), 0);
  // Not the project's: a bot and a chat of nobody here.
  assert.equal(Keypad.projectWaits(project, [{ kind: 'ask', bot: { id: 'outsider' } }], [{ id: 'g-other', asks: { botId: 'x', text: '?' } }]), 0);
});

// ---------- a team's key on Home says Needs you as its chip in the project does ----------

test('teamKeysWaiting: a team chat\'s key waits when its team\'s chip would, a member\'s own ask included', () => {
  const projects = [
    { id: 'p1', teams: [{ id: 'dev', bots: ['coder', 'qa'], lead: 'coder' }, { id: 'ops', bots: ['ops1'], lead: 'ops1' }] },
    { id: 'p2', teams: [{ id: 'bot', bots: ['b1'], lead: 'b1' }] },
  ];
  const groups = [{ id: 'g-dev', team: 'dev' }, { id: 'g-ops', team: 'ops' }, { id: 'g-bot', team: 'bot' }, { id: 'g-adhoc' }, { id: 'g-orphan', team: 'gone' }];
  // A member's Needs you card: its home team's key waits, the others do not.
  assert.deepEqual([...Keypad.teamKeysWaiting(projects, [{ kind: 'ask', bot: { id: 'qa' } }], groups)], ['g-dev']);
  // A member's question in its own chat counts too, and a batch counts each of its asks.
  assert.deepEqual([...Keypad.teamKeysWaiting(projects, [], groups, ['ops1'])], ['g-ops']);
  assert.deepEqual([...Keypad.teamKeysWaiting(projects, [{ kind: 'batch', items: [{ bot: { id: 'b1' } }] }], groups)], ['g-bot']);
  // An ask in the team's chat, or a question a member put there.
  assert.deepEqual([...Keypad.teamKeysWaiting(projects, [{ kind: 'ask', bot: { id: 'x' }, group: { id: 'g-ops' } }], groups)], ['g-ops']);
  assert.deepEqual([...Keypad.teamKeysWaiting(projects, [], [{ id: 'g-dev', team: 'dev', asks: { botId: 'qa', text: 'Which?' } }])], ['g-dev']);
  // Nothing waits, or the bot is in no team: nothing lights; a group that is no team's chat never does.
  assert.equal(Keypad.teamKeysWaiting(projects, [], groups).size, 0);
  assert.equal(Keypad.teamKeysWaiting(projects, [{ kind: 'ask', bot: { id: 'loner' } }], groups).size, 0);
  assert.equal(Keypad.teamKeysWaiting([], [{ kind: 'ask', bot: { id: 'qa' } }], groups).size, 0);
  assert.equal(Keypad.teamKeysWaiting(null, null, null).size, 0);
  // The same answer as the project's chip: a team the chip lights is a key that waits.
  const items = [{ kind: 'ask', bot: { id: 'coder' } }];
  const chip = Keypad.teamWaits(projects[0], items, groups).dev;
  assert.ok(chip.bots.length && Keypad.teamKeysWaiting(projects, items, groups).has('g-dev'));
});

test('a team\'s key on Home: Needs you from the team rule, after Working, redrawn when it changes', () => {
  const fs = require('node:fs');
  const list = fs.readFileSync(require('node:path').join(__dirname, '..', 'public/list.js'), 'utf8');
  const keyStatus = list.slice(list.indexOf('function keyStatus'), list.indexOf('// A key\'s state (#664)'));
  assert.match(keyStatus, /needs: cls === 'asks' \|\| groupKeysWaiting\.has\(x\.id\)/);
  assert.match(list, /Keypad\.teamKeysWaiting\(spaceProjects\(\)/);
  const needs = list.slice(list.indexOf('function drawKeypadNeeds'), list.indexOf('// A Needs you row\'s buttons'));
  assert.match(needs, /sameSet\(teams, groupKeysWaiting\)[\s\S]*renderContacts\(\)/, 'a change of what waits redraws the keys');
  assert.match(list.slice(list.indexOf('function renderContacts'), list.indexOf('const reducedMotion')), /groupKeysWaiting = teamKeysFrom[\s\S]*glideContacts\(drawContacts\)/, 'a bot\'s question redraws through renderContacts');
  // Working still comes before Needs you.
  assert.equal(Keypad.status({ running: true, needs: true }).kind, 'working');
  assert.equal(Keypad.status({ needs: true }).kind, 'needs');
});

test('Android\'s Home says the same for a team\'s key, from the shared rule', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  // Both phones draw the shared HomeState (ADR 376).
  const home = read('android/shared/src/commonMain/kotlin/dev/botdot/app/data/HomeState.kt');
  assert.match(home, /Spaces\.teamKeysWaiting\(projects, waiting, groups\.orEmpty\(\),/);
  assert.match(home, /asks = it\.asks \|\| key\.group\.id in teamKeysWaiting/);
  assert.match(read('android/app/src/main/java/dev/botdot/app/ui/HomeScreen.kt'), /status = home\.status\(k\)/);
  assert.match(read('android/shared/src/commonMain/kotlin/dev/botdot/app/data/Spaces.kt'), /fun teamKeysWaiting\(/);
});

test('projectWaits: a board card whose next question waits is one wait of the square, as its row in Needs you (#1885)', () => {
  const project = { teams: [], bots: [], cards: [
    { id: 'k1', state: 'asking', questions: [{ q: 'Which?', choices: [] }], answers: [] },
    { id: 'k2', state: 'asking', questions: [{ q: 'A?', choices: [] }, { q: 'B?', choices: [] }], answers: [{ q: 'A?', a: 'x' }] },
    { id: 'k3', state: 'asking', questions: [{ q: 'Which?', choices: [] }], answers: [{ q: 'Which?', a: 'x' }] },
    { id: 'k4', state: 'asking', answers: [] },
    { id: 'k5', state: 'ready', answers: [] },
  ] };
  assert.equal(Keypad.projectWaits(project, [], []), 2, 'one open question each: k1 and k2; answered, not yet asked and built ones are none');
  assert.equal(Keypad.projectWaits({ teams: [], bots: [] }, [], []), 0, 'a project without cards');
});

// ---------- Waiting on me (#2074) ----------

test('waits: a key waits on the owner while it asks or a card waits for it, or it has unread replies; nothing else', () => {
  assert.equal(Keypad.waits({ needs: true }), true);
  assert.equal(Keypad.waits({ unread: 2 }), true);
  assert.equal(Keypad.waits({ needs: false, unread: 0 }), false);
  assert.equal(Keypad.waits(), false);
});

test('only: the pages keep the keys asked for, in their order, and a page left empty goes; Pinned stays whole', () => {
  const pages = Keypad.pages([bot('A', { group: 'Work' }), bot('B', { group: 'Work' }), bot('C', { group: 'Home' }), bot('D', { pinned: 1 }), bot('E', { pinned: 2 })], [grp('Ops', { category: 'Work' })]);
  const kept = new Set(['b', 'g-ops']);
  assert.deepEqual(shape(Keypad.only(pages, (x) => kept.has(x.id))), ['pinned:Pinned: D, E', 'category:Work: B, #Ops']);
  assert.deepEqual(shape(pages), ['pinned:Pinned: D, E', 'category:Home: C', 'category:Work: A, B, #Ops'], 'the pages themselves stay whole');
  assert.deepEqual(shape(Keypad.only(pages, () => false)), ['pinned:Pinned: D, E'], 'what is pinned is always shown');
  assert.deepEqual(Keypad.only(Keypad.pages([bot('A', { group: 'Work' })], []), () => false), []);
});

test('a state is quiet when there is nothing to tell: idle, watching and done; working, needs you, unread and couldn\'t finish are said', () => {
  const S = (o) => Keypad.status(o);
  for (const o of [{}, { watching: true, lastTime: '10:18' }, { last: 'success' }, { last: 'success', seen: true }, { last: 'stopped' }, { last: 'running' }]) assert.equal(Keypad.quiet(S(o)), true, JSON.stringify(o));
  for (const o of [{ running: true }, { running: true, runs: 2 }, { needs: true }, { unread: 3 }, { last: 'error' }]) assert.equal(Keypad.quiet(S(o)), false, JSON.stringify(o));
  assert.equal(S({ watching: true, lastTime: '10:18' }).kind, 'idle', 'a watching bot is idle in the list: its watching time is in its own page');
});
