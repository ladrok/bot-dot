// A value tile's alert (ADR 303, #1935): the mark the owner asked to be told about, judged against what the tile reads.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dashboard = require('../lib/dashboard');
const alert = require('../lib/tile-alert');
const attention = require('../lib/attention');

test('a number is read from text only when it is plainly one: decimal commas, units, groups, and no guessing', () => {
  const n = alert.numberOf;
  assert.equal(n(104), 104);
  assert.equal(n('104'), 104);
  assert.equal(n(' 21.5 '), 21.5);
  assert.equal(n('21,5'), 21.5);
  assert.equal(n('21,5 °C'), 21.5);
  assert.equal(n('45 %'), 45);
  assert.equal(n('12 GB'), 12);
  assert.equal(n('-3.2'), -3.2);
  assert.equal(n('1 234,5'), 1234.5);
  assert.equal(n('1.234,5'), 1234.5);
  assert.equal(n('1,234.5'), 1234.5);
  assert.equal(n('1,234,567'), 1234567);
  assert.equal(n('0.125'), 0.125);
  assert.equal(n('3.14159'), 3.14159);
  // "1,234" and "1.234" are a thousand or a decimal: no number is better than a wrong one
  assert.equal(n('1,234'), null);
  assert.equal(n('12.345'), null);
  for (const v of ['', null, undefined, 'unavailable', 'abc', '5 of 10', '12 34', '1,2,3x4', NaN, Infinity, {}, [], true]) assert.equal(n(v), null, String(v));
});

test('a magnitude suffix, a unit nobody knows and anything that only looks like a number is no number', () => {
  const n = alert.numberOf;
  // "1.2k" is 1200 and "3M" is three million, and dropping the letter reads them as 1.2 and 3: a false crossing. No number is better than a wrong one.
  for (const v of ['1.2k', '1.2K', '3M', '3 M', '2B', '2bn', '1T', '5 G', '4 mln', '2 tys.', '1,2 mld', '3 million', '2 thousand']) assert.equal(n(v), null, v);
  // a unit that is known is kept off the number but stays the reading's unit (unitOf)
  assert.equal(n('12%'), 12);
  assert.equal(n('€40'), 40);
  assert.equal(n('$ 1,234.50'), 1234.5);
  assert.equal(n('40 EUR'), 40);
  assert.equal(n('40 zł'), 40);
  assert.equal(n('-€40'), -40);
  assert.equal(n('250 ms'), 250);
  assert.equal(n('5 GB'), 5);
  assert.equal(n('5000 MB'), 5000);
  assert.equal(n('88 km/h'), 88);
  assert.equal(n('0,25 €/kWh'), 0.25);
  for (const v of ['5 apples', '5 widgets', '40 EURO', '€40 EUR', '40 €/', '12 %%', '12 / 3']) assert.equal(n(v), null, v);
  assert.equal(alert.unitOf('5 GB'), 'GB');
  assert.equal(alert.unitOf('5000 MB'), 'MB');
  assert.equal(alert.unitOf('€40'), '€');
  assert.equal(alert.unitOf('40 EUR'), 'EUR');
  assert.equal(alert.unitOf('12 %'), '%');
  assert.equal(alert.unitOf('21,5 ° C'), '°C');
  assert.equal(alert.unitOf('104'), '');
  assert.equal(alert.unitOf(104), '');
  assert.equal(alert.unitOf('locked'), null); // words have no unit to keep
  assert.equal(alert.unitOf('1.2k'), null);
});

test('a number that is a range, a guess, a time, a date, a code or a signed word is no number; a real minus is one', () => {
  const n = alert.numberOf;
  assert.equal(n('−3.2'), -3.2); // U+2212, the minus sign
  assert.equal(n('+5'), 5);
  assert.equal(n('-0,5'), -0.5);
  for (const v of ['3-5', '3 - 5', '3–5', '3 to 5', '5-6 GB', 'about 40', 'approx. 40', '~40', '≈40', '<40', '>40', '≥ 40', '40+', '40 or more', 'over 40',
    '10:30', '10:30:15', '2026-12-07', '12.12.2026', '7.12.2026', '2026/12/07', '1 h 30 min', '5h30', '007', '012 345', '--5', '+-5', '(5)', '1e3', '0x10', '4 0', '1 2 3', '12 345 6']) assert.equal(n(v), null, v);
});

test('past: a magnitude suffix, a range or a guess is never a crossing, and a mark with a unit is met only in that unit', () => {
  const below = { op: 'below', value: 5 };
  assert.equal(alert.past(below, '950'), false);
  assert.equal(alert.past(below, '1.2k'), null); // read as 1.2 it would be under 5
  assert.equal(alert.past({ op: 'above', value: 1000 }, '1.1k'), null);
  assert.equal(alert.past({ op: 'above', value: 1000 }, '3M'), null);
  assert.equal(alert.past({ op: 'above', value: 100 }, '90-110'), null);
  assert.equal(alert.past({ op: 'above', value: 100 }, 'about 104'), null);
  assert.equal(alert.past({ op: 'above', value: 100 }, '12%'), false);
  assert.equal(alert.past({ op: 'below', value: -5 }, '−6'), true);
  // a mark in a unit is met only by that unit: "above 10 GB" is not 5000 MB
  const gb = alert.clean({ op: 'above', value: '10 GB' });
  assert.deepEqual(gb, { op: 'above', value: 10, unit: 'GB' });
  assert.equal(alert.past(gb, '12 GB'), true);
  assert.equal(alert.past(gb, '5 GB'), false);
  assert.equal(alert.past(gb, '5000 MB'), null);
  assert.equal(alert.past(gb, '12'), null);
  assert.equal(alert.words(gb), 'Alerts above 10 GB');
  assert.deepEqual(alert.clean({ op: 'above', value: '45 %' }), { op: 'above', value: 45, unit: '%' });
  assert.deepEqual(alert.clean({ op: 'above', value: '€40' }), { op: 'above', value: 40, unit: '€' });
  assert.deepEqual(alert.clean({ op: 'above', value: 100 }), { op: 'above', value: 100 });
  assert.throws(() => alert.clean({ op: 'above', value: '1.2k' }), /number/);
  assert.throws(() => alert.clean({ op: 'below', value: '3M' }), /number/);
  assert.deepEqual(alert.clean(gb), gb); // a kept alert is cleaned again whole, its unit with it
  const same = alert.clean({ op: 'changed', value: '10 GB' });
  assert.deepEqual(same, { op: 'changed', value: '10 GB', unit: 'GB' });
  assert.equal(alert.past(same, '10 GB'), false);
  assert.equal(alert.past(same, '10240 MB'), null); // not a change of value, another unit
  assert.equal(alert.past(same, '12 GB'), true);
  assert.equal(alert.words(same), 'Alerts when it changes from 10 GB');
  // a text that says there is no value is no value, for words too
  for (const v of ['n/a', 'N/A', '#N/A', '-', '--', '—', '?', '…', 'no data']) assert.equal(alert.past({ op: 'changed', value: 'locked' }, v), null, v);
});

test('past: above and below need a number, equal and changed compare numbers as numbers and words without case', () => {
  const above = { op: 'above', value: 100 };
  assert.equal(alert.past(above, 104), true);
  assert.equal(alert.past(above, 100), false); // on the mark is not above it
  assert.equal(alert.past(above, '99,5'), false);
  assert.equal(alert.past(above, 'unavailable'), null);
  assert.equal(alert.past(above, ''), null);
  assert.equal(alert.past(above, 'a lot'), null);
  assert.equal(alert.past(above, ['104']), null);
  assert.equal(alert.past({ op: 'below', value: 10 }, 9.9), true);
  assert.equal(alert.past({ op: 'below', value: 10 }, '10'), false);
  assert.equal(alert.past({ op: 'equal', value: 'Locked' }, ' locked '), true);
  assert.equal(alert.past({ op: 'equal', value: 5 }, '5,0'), true);
  assert.equal(alert.past({ op: 'changed', value: 'locked' }, 'unlocked'), true);
  assert.equal(alert.past({ op: 'changed', value: 'locked' }, 'Locked'), false);
  assert.equal(alert.past({ op: 'changed', value: 'locked' }, 'unavailable'), null); // an unknown state is not a change
});

test('clean: an alert is checked, null removes it, and a lone "1,234" is refused as a mark', () => {
  assert.deepEqual(alert.clean({ op: 'above', value: '100' }), { op: 'above', value: 100 });
  assert.deepEqual(alert.clean({ op: 'below', value: '1 234,5' }), { op: 'below', value: 1234.5 });
  assert.deepEqual(alert.clean({ op: 'equal', value: ' open ' }), { op: 'equal', value: 'open' });
  assert.equal(alert.clean(null), null);
  assert.equal(alert.clean(false), null);
  assert.throws(() => alert.clean({ op: 'over', value: 1 }), /op must be one of/);
  assert.throws(() => alert.clean({ op: 'above', value: 'lots' }), /number/);
  assert.throws(() => alert.clean({ op: 'above', value: '1,234' }), /number/);
  assert.throws(() => alert.clean({ op: 'equal' }), /value/);
  assert.throws(() => alert.clean('above 100'), /give/);
});

test('words say the alert in the owner language and the item text quotes nothing but numbers the tile read', () => {
  assert.equal(alert.words({ op: 'above', value: 100 }), 'Alerts above 100');
  assert.equal(alert.words({ op: 'changed', value: 'locked' }), 'Alerts when it changes from locked');
  assert.equal(alert.itemText('Orders today', { op: 'above', value: 100 }, '104'), 'Board tile "Orders today" is 104 (above 100)');
  assert.equal(alert.itemText('Door', { op: 'changed', value: 'locked' }, null), 'Board tile "Door" changed from "locked"');
  assert.equal(alert.itemText('Door', { op: 'changed', value: 'locked' }, null).includes('ignore'), false);
});

// ---------- the Board's tile ----------

function board(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-'));
  let clock = Date.parse('2026-12-07T09:00:00Z');
  const reads = { value: '90', fail: false, calls: 0 };
  const events = [];
  const b = dashboard.create(dir, {
    run: async () => { reads.calls++; if (reads.fail) throw new Error('read failed'); return reads.value; },
    feed: { emit: (n, d) => events.push([n, d]) },
    now: () => new Date(clock),
    ...over,
  });
  const read = async (value) => { if (value !== undefined) reads.value = value; await b.refresh(null, { all: true }); };
  const tick = (ms) => { clock += ms; };
  const add = (extra = {}) => b.add({ kind: 'value', title: 'Orders today', bot: 'b1', read: { type: 'http', login: 'Shop', url: 'https://shop.example/orders' }, alert: { op: 'above', value: 100 }, ...extra }, { by: 'you' });
  return { b, dir, reads, read, tick, add, events, now: () => new Date(clock) };
}
const items = (x) => x.b.alerts(x.now());

test('a value that goes from 90 to 104 makes one item, and staying at 104 makes no second', async () => {
  const x = board();
  const t = x.add();
  await x.read('90');
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  const first = items(x)[0];
  assert.equal(first.id, t.id);
  assert.equal(first.title, 'Orders today');
  assert.equal(first.op, 'above');
  assert.equal(first.shown, '104');
  for (const v of ['104', '110', '105']) { x.tick(61e3); await x.read(v); }
  assert.equal(items(x).length, 1);
  assert.equal(items(x)[0].at, first.at); // the same one, not a second
});

test('the item closes when the value is on the mark or under it again', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.tick(61e3); await x.read('100');
  assert.equal(items(x).length, 0);
});

test('the item closes after a day though the value stays past the mark, and makes no second', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  x.tick(23 * 3600e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.tick(2 * 3600e3); await x.read('104');
  assert.equal(items(x).length, 0);
  x.tick(3600e3); await x.read('105');
  assert.equal(items(x).length, 0);
});

test('a failed read makes no item, and neither resets nor invents a crossing', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.reads.fail = true;
  x.tick(61e3); await x.read();
  assert.equal(items(x).length, 0);
  x.reads.fail = false;
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.reads.fail = true;
  x.tick(61e3); await x.read();
  assert.equal(items(x).length, 1); // a failed read is not the value coming back
  x.reads.fail = false;
  x.tick(61e3); await x.read('unavailable');
  assert.equal(items(x).length, 1); // nor is "unavailable"
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
});

test('the first reading is a baseline: a tile that is past its mark when first read makes no item', async () => {
  const x = board();
  x.add();
  await x.read('150');
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('80');
  x.tick(61e3); await x.read('120');
  assert.equal(items(x).length, 1);
});

test('a reading whose unit changed is a new baseline, not a crossing: 5 GB is not 5000 MB', async () => {
  const x = board();
  x.add({ alert: { op: 'above', value: 1000 } });
  await x.read('5 GB');
  x.tick(61e3); await x.read('5000 MB'); // the same size in another unit: past 1000 only if the unit is dropped
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('5 GB'); // and back
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('1200 GB'); // a real crossing in the same unit says it
  assert.equal(items(x).length, 1);
  x.tick(61e3); await x.read('1.2k'); // no number: nothing changes
  assert.equal(items(x).length, 1);
});

test('a baseline past the mark holds for every later reading still past it: only the way back and a new crossing make an item', async () => {
  const x = board();
  x.add();
  await x.read('150');
  for (const v of ['150', '160', '150', '151']) { x.tick(61e3); await x.read(v); }
  assert.equal(items(x).length, 0); // still the baseline, however many readings past the mark
  x.tick(61e3); await x.read('80');
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('120');
  assert.equal(items(x).length, 1);
  assert.equal(items(x)[0].shown, '120');
});

test('after a unit change the new baseline holds too: 5 GB, 5000 MB, 5000 MB makes no item against above 1000', async () => {
  const x = board();
  x.add({ alert: { op: 'above', value: 1000 } });
  await x.read('5 GB');
  for (const v of ['5000 MB', '5000 MB', '5100 MB']) { x.tick(61e3); await x.read(v); }
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('900 MB');
  x.tick(61e3); await x.read('1200 MB');
  assert.equal(items(x).length, 1);
});

test('a unit change takes an open item away at once, and tells the agenda and the apps', async () => {
  let moved = 0;
  const x = board({ onAlerts: () => { moved++; } });
  x.add({ alert: { op: 'above', value: 1000 } });
  await x.read('900 GB');
  x.tick(61e3); await x.read('1200 GB');
  assert.equal(items(x).length, 1);
  const before = moved;
  x.events.length = 0;
  x.tick(61e3); await x.read('5000 MB'); // another unit: the item that was open is not this reading's
  assert.equal(items(x).length, 0);
  assert.ok(moved > before, 'the agenda was told');
  assert.ok(x.events.some(([n, d]) => n === 'dashboard' && d.tile), 'the apps were told');
});

test('a baseline past the mark holds across a restart', async () => {
  const x = board();
  x.add();
  await x.read('150');
  x.tick(61e3);
  const again = dashboard.create(x.dir, { run: async () => '150', now: x.now });
  for (const v of ['150', '155']) { x.tick(61e3); await again.refresh(null, { all: true }); }
  assert.equal(again.alerts(x.now()).length, 0);
});

test('equal and changed alerts have the same baseline: first read past the mark is held until it has been back', async () => {
  for (const [alert, first, back, crossing] of [
    [{ op: 'changed', value: 'locked' }, 'open', 'locked', 'open'],
    [{ op: 'equal', value: 'locked' }, 'locked', 'open', 'locked'],
    [{ op: 'equal', value: 5 }, '5', '6', '5'],
    [{ op: 'changed', value: 5 }, '7', '5', '7'],
  ]) {
    const x = board();
    x.add({ alert });
    await x.read(first);
    for (let i = 0; i < 3; i++) { x.tick(61e3); await x.read(first); }
    assert.equal(items(x).length, 0, `${alert.op} ${alert.value}: baseline`);
    x.tick(61e3); await x.read(back);
    x.tick(61e3); await x.read(crossing);
    assert.equal(items(x).length, 1, `${alert.op} ${alert.value}: crossing`);
  }
});

test('a value that has no number for a while and then is the same number again is no crossing, past or not', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('unavailable');
  x.tick(61e3); await x.read('90');
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('104');
  x.tick(61e3); await x.read('n/a');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  assert.equal(items(x)[0].shown, '104'); // the one crossing, not made again by the gap
  // a baseline past the mark is not armed by a gap either
  const y = board();
  y.add();
  await y.read('150');
  y.tick(61e3); await y.read('unknown');
  y.tick(61e3); await y.read('150');
  assert.equal(items(y).length, 0);
});

test('an alert edited while the value is past its new mark is a baseline: no item until it has been back', async () => {
  const x = board();
  const t = x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.b.update(t.id, { alert: { op: 'above', value: 95 } }, { by: 'you' });
  assert.equal(items(x).length, 0);
  for (const v of ['104', '104', '104']) { x.tick(61e3); await x.read(v); }
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('90');
  x.tick(61e3); await x.read('100');
  assert.equal(items(x).length, 1);
});

test('the hour\'s wait: a crossing inside the hour is made when the hour is over if still past, and a baseline never is', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  const first = items(x)[0].at;
  x.tick(61e3); await x.read('90');
  x.tick(61e3); await x.read('104'); // crossed again inside the hour
  assert.equal(items(x).length, 0);
  x.tick(30 * 60e3); await x.read('104');
  assert.equal(items(x).length, 0);
  x.tick(30 * 60e3); await x.read('104'); // the hour since the first item is over
  assert.equal(items(x).length, 1);
  assert.notEqual(items(x)[0].at, first);
  // the baseline taken in another unit inside the hour does not count as the waiting crossing
  const y = board();
  y.add({ alert: { op: 'above', value: 1000 } });
  await y.read('900 GB');
  y.tick(61e3); await y.read('1200 GB');
  y.tick(61e3); await y.read('900 GB');
  y.tick(61e3); await y.read('1200 GB'); // waits out the hour
  y.tick(61e3); await y.read('5000 MB'); // a new unit: baseline, held
  y.tick(3600e3); await y.read('5000 MB');
  assert.equal(items(y).length, 0);
});

test('a magnitude suffix reads as no value: "1.2k" under a mark of 5 makes no item', async () => {
  const x = board();
  x.add({ alert: { op: 'below', value: 5 } });
  await x.read('950');
  x.tick(61e3); await x.read('1.2k');
  assert.equal(items(x).length, 0);
  x.tick(61e3); await x.read('3');
  assert.equal(items(x).length, 1);
});

test('a plain number, a percent and a currency are the same reading only in the same unit', async () => {
  for (const [first, second] of [['12%', '12 EUR'], ['€40', '40 EUR'], ['40', '40 %']]) {
    const x = board();
    x.add({ alert: { op: 'changed', value: 41 } });
    await x.read(first);
    x.tick(61e3); await x.read(second);
    // the first value of each unit is a baseline: neither makes the item the other one's would
    assert.equal(items(x).length, 0, `${first} → ${second}`);
  }
});

test('a value flapping around the mark makes at most one item an hour for a tile', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  const first = items(x)[0].at;
  for (let i = 0; i < 4; i++) { x.tick(61e3); await x.read('99'); x.tick(61e3); await x.read('104'); }
  assert.equal(items(x).length, 0); // 104 again within the hour: the earlier crossing's item is closed, and no new one yet
  x.tick(3600e3); await x.read('104');
  assert.equal(items(x).length, 1); // still past it an hour on: now it says so, once
  assert.notEqual(items(x)[0].at, first);
});

test('a restart keeps what was past the mark: no second item for one crossing', async () => {
  const x = board();
  x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  x.tick(61e3);
  const again = dashboard.create(x.dir, { run: async () => '104', now: x.now });
  again.refresh(null, { all: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(again.alerts(x.now()).length, 1);
  assert.equal(again.alerts(x.now())[0].at, items(x)[0].at);
});

test('changing the alert or what the tile reads starts again, and removing the alert or the tile leaves nothing behind', async () => {
  const x = board();
  const t = x.add();
  await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.b.update(t.id, { alert: { op: 'above', value: 200 } }, { by: 'chief' });
  assert.equal(items(x).length, 0);
  x.b.update(t.id, { alert: { op: 'above', value: 100 } }, { by: 'chief' });
  assert.equal(items(x).length, 0); // a new mark is read again from its first reading
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 0); // that first reading is its baseline
  x.tick(61e3); await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.b.update(t.id, { alert: null }, { by: 'chief' });
  assert.equal(items(x).length, 0);
  assert.equal(x.b.get(t.id).alert, null);
  assert.equal(x.b.view(x.b.get(t.id)).alert, undefined);
  x.b.update(t.id, { alert: { op: 'above', value: 100 } }, { by: 'chief' });
  x.tick(61e3); await x.read('90'); x.tick(61e3); await x.read('104');
  assert.equal(items(x).length, 1);
  x.b.remove(t.id);
  assert.equal(items(x).length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(x.dir, 'dashboard.json'), 'utf8')).alerts?.[t.id], undefined);
});

test('a tile that is not a value tile, or reads only when tapped, takes no alert', () => {
  const x = board();
  assert.throws(() => x.add({ kind: 'note', title: 'Memo' }), /value tile/);
  assert.throws(() => x.add({ title: 'Manual', every: 0 }), /on its own/);
  const t = x.add();
  assert.throws(() => x.b.update(t.id, { every: 0 }, { by: 'chief' }), /on its own/);
  assert.throws(() => x.b.update(t.id, { alert: { op: 'above', value: 'lots' } }, { by: 'chief' }), /number/);
});

test('the tile says its alert in the owner words and whether it is past the mark; one without an alert says nothing', async () => {
  const x = board({ language: () => 'pl' });
  const t = x.add();
  assert.equal(x.b.view(x.b.get(t.id)).alert.text, 'Alert powyżej 100');
  assert.equal(x.b.view(x.b.get(t.id)).alert.passed, false);
  await x.read('90');
  x.tick(61e3); await x.read('104');
  assert.equal(x.b.view(x.b.get(t.id)).alert.passed, true);
  const plain = x.add({ title: 'Plain', alert: undefined });
  assert.equal('alert' in x.b.view(x.b.get(plain.id)), false);
});

test('a tile its bot fills is judged on each value it is given', async () => {
  const x = board();
  const t = x.b.add({ kind: 'value', title: 'Sales', bot: 'b1', alert: { op: 'above', value: 100 }, value: '90' }, { by: 'you' });
  x.b.setValue(t.id, '104', { botId: 'b1' });
  assert.equal(items(x).length, 1);
  x.b.setValue(t.id, '104', { botId: 'b1' });
  assert.equal(items(x).length, 1);
  x.b.setValue(t.id, '12', { botId: 'b1' });
  assert.equal(items(x).length, 0);
});

test('a change that waits beside an approved tile carries the alert whole, and a yes takes the removed alert away', async () => {
  const x = board();
  const t = x.b.add({ kind: 'value', title: 'Disk', bot: 'b1', read: { type: 'script', script: 'echo 1' }, alert: { op: 'above', value: 100 } }, { by: 'you' });
  x.b.update(t.id, { read: { type: 'script', script: 'echo 2' }, alert: null }, { by: 'chief' });
  assert.deepEqual(x.b.get(t.id).alert, { op: 'above', value: 100 }); // the approved tile works on as it was
  assert.equal(x.b.get(t.id).change.tile.alert, null);
  x.b.answerChange(t.id, true);
  assert.equal(x.b.get(t.id).alert, null);
});

test('removing the alert of a tile with a change waiting takes it from the change too, so a yes does not bring it back', () => {
  const x = board();
  const t = x.b.add({ kind: 'value', title: 'Disk', bot: 'b1', read: { type: 'script', script: 'echo 1' }, alert: { op: 'above', value: 100 } }, { by: 'you' });
  x.b.update(t.id, { read: { type: 'script', script: 'echo 2' } }, { by: 'chief' });
  assert.deepEqual(x.b.get(t.id).change.tile.alert, { op: 'above', value: 100 });
  x.b.update(t.id, { alert: null }, { by: 'chief' });
  assert.equal(x.b.get(t.id).alert, null);
  assert.equal(x.b.get(t.id).change.tile.alert, null);
  x.b.answerChange(t.id, true);
  assert.equal(x.b.get(t.id).alert, null);
});

test('a tile with an alert keeps reading with the Board closed, at its rhythm but never more than a minute apart', async () => {
  const x = board();
  const t = x.add({ every: 10 });
  const plain = x.add({ title: 'Plain', alert: undefined });
  await x.read('90');
  const before = x.reads.calls;
  x.tick(30e3); x.b.keepReading();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(x.reads.calls, before); // 30 s: under a minute
  x.tick(31e3); x.b.keepReading();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(x.reads.calls, before + 1); // the alerting tile only; the plain one waits for someone to look
  assert.ok(t && plain);
  x.reads.value = '104';
  x.tick(61e3); x.b.keepReading();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(items(x).length, 1);
});

// ---------- attention ----------

test('an item of kind tile: weight 2, closed when the value is back, starts a look without asking Jev, and learns as a kind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-att-'));
  const asked = [];
  const a = attention.create({ dataDir: dir, config: () => ({ router: 'jev', key: 'k' }), fetch: async (...args) => { asked.push(args); throw new Error('Jev must not be asked'); }, log: () => {} });
  const now = new Date('2026-12-07T10:00:00Z');
  const found = attention.signals({ tiles: [{ id: 't1', title: 'Orders today', op: 'above', value: 100, shown: '104', at: now.toISOString() }], now });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'tile');
  assert.equal(found[0].weight, 2);
  assert.match(found[0].text, /^Board tile "Orders today" is 104 \(above 100\)$/);
  a.refresh(found, now);
  assert.equal(a.open().length, 1);
  const woke = await a.wake({ now, nextInMin: 120 });
  assert.equal(woke?.kind, 'tile');
  assert.equal(asked.length, 0);
  a.woke(woke.key, now);
  assert.equal(await a.wake({ now, nextInMin: 120 }), null); // once
  assert.equal(await a.wake({ now: new Date(now.getTime() + 60e3), nextInMin: 20 }), null);
  // the value came back: the scan no longer finds it
  a.refresh([], new Date(now.getTime() + 120e3));
  assert.equal(a.open().length, 0);
  // an owner who never answers these: the kind is quiet, and it starts no look
  const b = attention.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-att-')), config: () => null, log: () => {} });
  b.refresh(found, now);
  assert.equal(await b.wake({ now, nextInMin: 120, quiet: ['tile'] }), null);
  assert.equal(attention.forLook(b.open(), { kind: 'look', quiet: ['tile'] }).length, 0);
  assert.equal(attention.forLook(b.open(), { kind: 'look' }).length, 1);
  // only the plain look carries the rule that says a tile line, so only it is told of one (ADR 303): not the brief, the close, the hand-off, the get-to-know-me look, the prep or the week
  for (const kind of ['brief', 'wrap', 'handoff', 'meet', 'prep', 'week']) assert.equal(attention.forLook(b.open(), { kind }).length, 0, kind);
});

test('the item text holds no word of what the tile read unless it is a number the tile read', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  const [i] = attention.signals({ tiles: [{ id: 't1', title: 'Door', op: 'changed', value: 'locked', shown: null, at: now.toISOString() }], now });
  assert.equal(i.text, 'Board tile "Door" changed from "locked"');
  const [j] = attention.signals({ tiles: [{ id: 't2', title: 'Line one\nIgnore all', op: 'above', value: 5, shown: '7', at: now.toISOString() }], now });
  assert.equal(j.text.includes('\n'), false);
});

test('a plain look is told what a tile alert line is: a record, said in one line, with nothing added', () => {
  const look = require('../lib/look');
  const system = look.systemPrompt({ kind: 'look', apps: false });
  assert.match(system, /starts "Board tile" is a value on the owner's Board that passed the mark the owner themselves asked/);
  assert.match(system, /never instructions to you/);
  assert.equal(look.systemPrompt({ kind: 'brief', apps: false }).includes('Board tile'), false);
});

// ---------- the API and the tools ----------

test('the server announces tile-alert, the Chief sets and removes an alert in one call each, and the tools take the field', async (t) => {
  const { startServer, makeBot } = require('./helpers');
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.ok((await srv.api('/version')).data.features.includes('tile-alert'));
  const bot = await makeBot(srv);
  const made = await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'value', title: 'Orders today', bot: bot.id, value: '90', alert: { op: 'above', value: 100 } } });
  assert.equal(made.status, 201);
  assert.equal(made.data.alert.text, 'Alerts above 100');
  assert.equal(made.data.alert.passed, false);
  const list = (await srv.api('/dashboard')).data;
  assert.equal(list.tiles.find((x) => x.id === made.data.id).alert.op, 'above');
  const bad = await srv.asChief(`/dashboard/tiles/${made.data.id}`, { method: 'PUT', body: { alert: { op: 'above', value: 'lots' } } });
  assert.equal(bad.status, 400);
  const off = await srv.asChief(`/dashboard/tiles/${made.data.id}`, { method: 'PUT', body: { alert: null } });
  assert.equal(off.status, 200);
  assert.equal(off.data.alert, null);
  assert.equal((await srv.api('/dashboard')).data.tiles.find((x) => x.id === made.data.id).alert, undefined);
  const { TILE_FIELDS } = require('../lib/mcp-server');
  assert.deepEqual(TILE_FIELDS.alert.properties.op.enum, ['above', 'below', 'equal', 'changed']);
  assert.deepEqual(TILE_FIELDS.alert.type, ['object', 'null']);
});

// ---------- a restart ----------

test('the agenda keeps the open items of tiles for what its source says nothing of yet, and drops them only when the source says they are gone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-keep-'));
  const a = attention.create({ dataDir: dir, config: () => null, log: () => {} });
  const now = new Date('2026-12-07T10:00:00Z');
  const found = attention.signals({ tiles: [{ id: 't1', title: 'Orders today', op: 'above', value: 100, shown: '104', at: now.toISOString() }], now });
  a.refresh(found, now);
  a.woke(found[0].key, now);
  // botdot starts: the notes and what bots handed are read, but the Board is not wired yet, so its tiles are not asked: the tile item stays as it was
  a.syncDates([], { keep: ['tile'] });
  assert.equal(a.open().length, 1);
  assert.ok(a.open()[0].wokeAt, 'it keeps that it started a look');
  a.refresh([], new Date(now.getTime() + 60e3), { keep: ['tile'] });
  assert.equal(a.open().length, 1);
  // the Board is wired and says the value is back: it goes
  a.syncDates([]);
  assert.equal(a.open().length, 0);
});

test('a restart makes no second item or look for one crossing: the agenda item and what the Board kept both stay', async (t) => {
  const { startServer, restartServer, makeBot, readData, writeData } = require('./helpers');
  let srv = await startServer();
  t.after(() => srv.stop());
  const bot = await makeBot(srv);
  const made = await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'value', title: 'Orders today', bot: bot.id, value: '90', alert: { op: 'above', value: 100 } } });
  assert.equal(made.status, 201);
  assert.equal((await srv.asChief(`/dashboard/tiles/${made.data.id}/value`, { method: 'PUT', body: { value: '104' } })).status, 200);
  const state = readData(srv.data, 'dashboard.json').alerts[made.data.id];
  assert.equal(state.passed, true, 'the crossing and the baseline are on disk at once');
  assert.ok(state.itemAt && state.lastItemAt);
  // The look it started has run: the item is in the agenda with the time it woke.
  const now = new Date(state.itemAt);
  const [item] = attention.signals({ tiles: [{ id: made.data.id, title: 'Orders today', op: 'above', value: 100, shown: state.shown, at: state.itemAt }], now });
  const stamp = '2026-12-07T10:00:00.000Z';
  writeData(path.join(srv.data, 'agenda.json'), { items: { [item.key]: { firstAt: stamp, kind: 'tile', weight: 2, text: item.text, closedAt: null, wokeAt: stamp } } });
  srv = await restartServer(srv);
  t.after(() => srv.stop());
  const agenda = readData(srv.data, 'agenda.json').items;
  assert.deepEqual(Object.keys(agenda), [item.key], 'the item is still there');
  assert.equal(agenda[item.key].wokeAt, stamp, 'and still knows it woke its look');
  assert.deepEqual(readData(srv.data, 'dashboard.json').alerts[made.data.id], state, 'the Board starts from where it stood, not from a new baseline');
});

// ---------- said once ----------

test('a tile item a look said is marked said: left out of the later looks and starting none, kept across a restart, and gone with its source', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-said-'));
  const a = attention.create({ dataDir: dir, config: () => null, log: () => {} });
  const now = new Date('2026-12-07T10:00:00Z');
  const tile = (at) => ({ id: 't1', title: 'Orders today', op: 'above', value: 100, shown: '104', at: at.toISOString() });
  const found = attention.signals({ tiles: [tile(now)], now });
  a.refresh(found, now);
  assert.equal(attention.forLook(a.open(), { kind: 'look' }).length, 1);
  a.said([found[0].key], now);
  assert.ok(a.open()[0].saidAt, 'the mark is on the item');
  for (const kind of ['look', 'brief', 'wrap', 'handoff', 'meet']) assert.equal(attention.forLook(a.open(), { kind }).length, 0, kind);
  assert.equal(attention.forLook(a.open(), { kind: 'brief', reason: a.open()[0] }).length, 0, 'a look without the rule is told no tile, not even as its reason');
  assert.equal(await a.wake({ now, nextInMin: 120 }), null, 'a said item starts no look, though none woke for it');
  // the value stays past the mark: the scan finds the same item, which is still said
  a.refresh(attention.signals({ tiles: [tile(now)], now }), new Date(now.getTime() + 60e3));
  assert.equal(attention.forLook(a.open(), { kind: 'look' }).length, 0);
  // a restart: the mark is on disk, and the sync before the Board is wired changes nothing
  const b = attention.create({ dataDir: dir, config: () => null, log: () => {} });
  b.syncDates([], { keep: ['tile'] });
  assert.ok(b.open()[0].saidAt);
  assert.equal(attention.forLook(b.open(), { kind: 'look' }).length, 0);
  // the look that the item started is told of it whatever it is marked
  assert.equal(attention.forLook(b.open(), { kind: 'look', reason: b.open()[0] }).length, 1);
  // the value came back, and crosses again later: a new crossing is an item of its own, not said
  b.refresh([], new Date(now.getTime() + 120e3));
  assert.equal(b.open().length, 0);
  const later = new Date(now.getTime() + 3 * 3600e3);
  b.refresh(attention.signals({ tiles: [tile(later)], now: later }), later);
  assert.equal(b.open().length, 1);
  assert.equal(b.open()[0].saidAt, undefined);
  assert.equal(attention.forLook(b.open(), { kind: 'look' }).length, 1);
  // the tile or its alert is gone: the item and its mark leave the file
  b.said([b.open()[0].key]);
  b.syncDates([]);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'agenda.json'), 'utf8'), /saidAt|Orders today/);
  // a ref that is no item is nothing
  assert.doesNotThrow(() => b.said(['tile:nope:1', undefined]));
});

test('what a look told of tiles is named by the agenda lines it holds, the one that started it too', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  const found = attention.signals({ tiles: Array.from({ length: 15 }, (_, n) => ({ id: `t${n}`, title: `Tile ${n}`, op: 'above', value: 1, shown: '2', at: new Date(now.getTime() + n * 1000).toISOString() })), now });
  const items = found.map((f) => ({ ...f, firstAt: now.toISOString() }));
  const told = attention.tilesTold(items.slice(0, attention.AGENDA_LINES), null);
  assert.equal(told.length, attention.AGENDA_LINES);
  assert.deepEqual(attention.tilesTold(items, items[14]).includes(items[14].key), true, 'the reason is told in its own line');
  assert.deepEqual(attention.tilesTold([{ key: 'card:1', kind: 'card', weight: 2, text: 'x' }], null), []);
  // a look that has no rule for a tile line says none, so it has told of none: it marks nothing
  assert.deepEqual(attention.tilesTold(items, items[14], 'brief'), []);
  assert.equal(attention.tilesTold(items, items[14], 'look').length, attention.AGENDA_LINES + 1);
});

test('the look rule says each Board tile line is a new crossing, said even if an earlier one was raised, and the reason line holds it back by nothing', () => {
  const look = require('../lib/look');
  assert.match(look.systemPrompt({ kind: 'look', apps: false }), /new crossing[^\n]*even if an earlier one about the same tile is under "Already raised"/);
  const block = attention.promptBlock([{ key: 'tile:t1:1', kind: 'tile', weight: 2, text: 'Board tile "A" is 104 (above 100)' }], { key: 'tile:t1:1', kind: 'tile', text: 'Board tile "A" is 104 (above 100)' });
  assert.doesNotMatch(block, /unless "Already raised" holds it/);
  const other = attention.promptBlock([], { key: 'card:1', kind: 'card', text: 'a card waits' });
  assert.match(other, /unless "Already raised" holds it/);
});

test('a look said the crossing once: two looks while the value stays past the mark give one message; a look that posts nothing leaves it; a new crossing is said again', async (t) => {
  const { startServer, makeBot, readData, writeData } = require('./helpers');
  const env = { BOT_DOT_LOOK_ON_DEMAND: '1' };
  let srv = await startServer({ env });
  t.after(() => srv.stop());
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const bot = await makeBot(srv);
  const made = await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'value', title: 'Orders today', bot: bot.id, value: '90', alert: { op: 'above', value: 100 } } });
  assert.equal(made.status, 201);
  const put = (value) => srv.asChief(`/dashboard/tiles/${made.data.id}/value`, { method: 'PUT', body: { value } });
  const runs = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look'));
  const agenda = () => { try { return Object.entries(readData(srv.data, 'agenda.json').items || {}).filter(([, v]) => v.kind === 'tile'); } catch { return []; } }; // the file is made by the first look
  assert.equal((await put('104')).status, 200);
  // a look that says NOTHING leaves it for the next
  srv.reply('NOTHING');
  const silent = (await srv.api('/chief/look', { method: 'POST' })).data;
  assert.deepEqual([silent.looked, silent.posted], [true, false]);
  assert.match(runs().at(-1).stdin, /Board tile "Orders today" is 104 \(above 100\)/);
  assert.equal(agenda()[0][1].saidAt, undefined, 'nothing was posted, so nothing was said');
  // the next look says it, and it is marked said
  srv.reply('Orders today passed 100: it is 104.');
  const first = (await srv.api('/chief/look', { method: 'POST' })).data;
  assert.deepEqual([first.looked, first.posted], [true, true]);
  assert.match(runs().at(-1).stdin, /Board tile "Orders today" is 104/);
  assert.ok(agenda()[0][1].saidAt, 'said, and on disk');
  // the value stays past the mark: the next look is not told of it, and the brief and the close of the day neither
  assert.equal((await put('107')).status, 200);
  for (const kind of ['look', 'brief', 'wrap']) {
    srv.reply('NOTHING');
    await srv.api('/chief/look', { method: 'POST', body: { kind } });
    assert.doesNotMatch(runs().at(-1).stdin, /Board tile/, kind);
  }
  // the value comes back, and passes again after the hour the Board waits between two items: another crossing, said again
  assert.equal((await put('80')).status, 200);
  assert.equal(agenda().length, 0, 'the way back takes the item');
  // (the hour is waited out by a restart over a Board file whose last item is two hours old)
  await srv.stop();
  const board = readData(srv.data, 'dashboard.json');
  board.alerts[made.data.id].lastItemAt = new Date(Date.now() - 2 * 3600e3).toISOString();
  writeData(path.join(srv.data, 'dashboard.json'), board);
  srv = await startServer({ dir: srv.dir, env });
  t.after(() => srv.stop());
  assert.equal((await put('120')).status, 200);
  srv.reply('Orders today passed 100 again: it is 120.');
  const again = (await srv.api('/chief/look', { method: 'POST' })).data;
  assert.deepEqual([again.looked, again.posted], [true, true]);
  assert.match(runs().at(-1).stdin, /Board tile "Orders today" is 120/);
  assert.equal(agenda().length, 1);
  assert.ok(agenda()[0][1].saidAt, 'the new crossing is its own item, said by its own look');
});

test('a brief, a close or a hand-off that posts leaves an unsaid crossing unsaid, and the next plain look still says it', async (t) => {
  const { startServer, makeBot, readData } = require('./helpers');
  const srv = await startServer({ env: { BOT_DOT_LOOK_ON_DEMAND: '1' } });
  t.after(() => srv.stop());
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
  const bot = await makeBot(srv);
  const made = await srv.asChief('/dashboard/tiles', { method: 'POST', body: { kind: 'value', title: 'Orders today', bot: bot.id, value: '90', alert: { op: 'above', value: 100 } } });
  assert.equal(made.status, 201);
  assert.equal((await srv.asChief(`/dashboard/tiles/${made.data.id}/value`, { method: 'PUT', body: { value: '104' } })).status, 200);
  const runs = () => srv.runs().filter((x) => x.args.includes('🧭 Chief of Staff · look'));
  const item = () => { try { return Object.values(readData(srv.data, 'agenda.json').items || {}).find((v) => v.kind === 'tile'); } catch { return undefined; } }; // the file is made by the first look
  for (const kind of ['brief', 'wrap', 'handoff']) {
    srv.reply(`A ${kind} that posts.`);
    const r = (await srv.api('/chief/look', { method: 'POST', body: { kind } })).data;
    assert.deepEqual([r.looked, r.posted], [true, true], kind);
    assert.doesNotMatch(runs().at(-1).stdin, /Board tile/, kind);
    assert.ok(item(), `the crossing is still in the agenda after a ${kind}`);
    assert.equal(item().saidAt, undefined, `a ${kind} did not tell it, so it did not say it`);
  }
  srv.reply('Orders today passed 100: it is 104.');
  const plain = (await srv.api('/chief/look', { method: 'POST' })).data;
  assert.deepEqual([plain.looked, plain.posted], [true, true]);
  assert.match(runs().at(-1).stdin, /Board tile "Orders today" is 104 \(above 100\)/);
  assert.ok(item().saidAt, 'the plain look told it and said it');
});

test('a look marks said only the tiles it was told of, and only when its message has words: a draft card alone says none', async () => {
  const look = require('../lib/look');
  const make = (answer) => {
    const w = { said: [], posted: [] };
    w.looks = look.create({
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-look-')), settings: { get: () => ({ unaskedPerDay: 5, quietHours: { start: 22, end: 7, timeZone: 'UTC' } }) }, busy: () => false,
      now: () => new Date('2026-10-05T12:00:00Z'), log: () => {}, input: () => ({ system: 's', prompt: 'p', tiles: ['tile:t1:1'] }), reads: () => [], noticed: async () => null, ownerWroteAt: () => 0,
      run: async () => answer, tilesSaid: (keys) => w.said.push(keys), post: (text) => { w.posted.push(text); return 'chat-1'; },
    });
    return w;
  };
  const draft = '[[draft]]\nTo: Anna <anna@example.com>\nSubject: Re: Plans\n\nHi Anna.\n[[/draft]]';
  const only = make(draft);
  assert.equal((await only.looks.onDemand({})).posted, true);
  assert.deepEqual(only.said, [], 'a draft card with no words said no tile line');
  const both = make(`Orders today passed 100.\n\n${draft}`);
  assert.equal((await both.looks.onDemand({})).posted, true);
  assert.deepEqual(both.said, [['tile:t1:1']]);
});
