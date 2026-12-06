// The board as a free canvas (#783): the owner sends the whole layout, the Chief places one tile, the server keeps no
// two tiles overlapping, leaves out the tiles of objectives and teams that are gone, and null gives botdot's own back.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, writeData } = require('./helpers');
const B = require('../public/board-canvas.js');

let srv;
before(async () => {
  srv = await startServer();
  writeData(path.join(srv.data, 'company.json'), { id: 'p1', name: 'Botdot', start: 'botdot.app', kind: 'site', phase: 'running', startedAt: '2026-10-01T00:00:00.000Z', objectives: [{ id: 'o1', name: 'Reach 100 users', target: 100, current: 7 }] });
});
after(async () => { await srv.stop(); });

const at = (p) => `${p}?project=p1`;
const put = (body, as = srv.api) => as(at('/company/layout'), { method: 'PUT', body });

test('the server says it has the layout', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('project-layout'));
});

test('a project never arranged has no layout', async () => {
  assert.equal('layout' in (await srv.api(at('/company'))).data.company, false);
});

test('the owner sends the whole layout: fitted, settled, kept; a gone objective\'s tile is left out', async () => {
  const r = await put({ layout: { calendar: [0, 0, 600, 300], todo: [100, 100, 400, 400], 'goal:o1': [0, 900, 400, 200], 'goal:gone': [0, 2000, 400, 200] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const l = (await srv.api(at('/company'))).data.company.layout;
  assert.deepEqual(Object.keys(l).sort(), ['calendar', 'goal:o1', 'todo']);
  assert.deepEqual(l.calendar, [0, 0, 600, 300]);
  assert.equal(l.todo[1], 316);
  for (const a of Object.keys(l)) for (const b of Object.keys(l)) if (a < b) assert.ok(!B.hits(l[a], l[b]));
});

test('one tile placed by the Chief: the rest slides down below it', async () => {
  const r = await put({ tile: 'todo', x: 0, y: 0 }, srv.asChief);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.layout.todo, [0, 0, 400, 400]);
  assert.equal(r.data.layout.calendar[1], 416);
});

test('a new tile placed without a size takes its kind\'s first size', async () => {
  const r = await put({ tile: 'new-card', x: 800, y: 0 });
  assert.deepEqual(r.data.layout['new-card'], [800, 0, B.KINDS['new-card'].size[0], B.KINDS['new-card'].size[1]]);
});

test('anything else is refused and changes nothing', async () => {
  const was = (await srv.api(at('/company'))).data.company.layout;
  assert.equal((await put({ layout: { desk: [0, 0, 1, 1] } })).status, 400);
  assert.equal((await put({ layout: { calendar: [0, 0] } })).status, 400);
  assert.equal((await put({ tile: 'whiteboard', x: 0, y: 0 })).status, 400);
  assert.equal((await put({ tile: 'chief', x: 0 })).status, 400);
  assert.equal((await put({})).status, 400);
  assert.deepEqual((await srv.api(at('/company'))).data.company.layout, was);
});

test('null gives the board botdot\'s own arrangement again', async () => {
  const r = await put({ layout: null });
  assert.equal(r.status, 200);
  assert.equal('layout' in r.data, false);
});

// A whole layout is merged, not replaced (#1884): each app sends the tiles it draws, and the apps draw different sets (the
// phones draw New team, the web a Calendar only on a running project), so a drop on one must not erase where the others'
// tiles stood, nor where the Chief's Tidy up put a tile this app does not draw.
const stored = async () => (await srv.api(at('/company'))).data.company.layout;
const apart = (l) => { for (const a of Object.keys(l)) for (const b of Object.keys(l)) if (a < b) assert.ok(!B.hits(l[a], l[b]), `${a} and ${b} overlap`); };

test('two whole layouts with different tiles keep each other\'s tiles', async () => {
  await put({ layout: null });
  await put({ layout: { calendar: [0, 0, 600, 300], 'new-team': [0, 400, 392, 64] } }); // a phone: it draws New team
  const r = await put({ layout: { calendar: [0, 0, 600, 300], todo: [700, 0, 400, 400] } }); // the web: no New team
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const l = await stored();
  assert.deepEqual(Object.keys(l).sort(), ['calendar', 'new-team', 'todo']);
  assert.deepEqual(l['new-team'], [0, 400, 392, 64], 'it stays where it was: nothing of the body is in its way');
  assert.deepEqual(r.data.layout, l, 'the answer is the project as kept');
});

test('a tile of the body stays where it was put and a kept tile slides out of its way', async () => {
  await put({ layout: null });
  await put({ layout: { 'new-team': [0, 0, 392, 64], files: [0, 100, 392, 260] } });
  const l = (await put({ layout: { todo: [0, 0, 600, 600] } })).data.layout; // the body puts a tile where New team stood
  assert.deepEqual(l.todo, [0, 0, 600, 600], 'the body\'s tile is not moved');
  assert.ok(l['new-team'][1] >= 600 + B.GAP, 'New team is below it');
  assert.ok(l.files[1] >= 600 + B.GAP, 'and Files too');
  apart(l);
});

test('a Tidy up layout survives a whole layout that lacks New team', async () => {
  await put({ layout: null });
  await put({ layout: { 'new-team': [800, 500, 392, 64], needs: [0, 0, 1200, 160], work: [0, 176, 592, 300], blockers: [608, 176, 592, 300], replies: [0, 492, 1200, 300], calendar: [0, 808, 792, 340] } }, srv.asChief);
  const web = { needs: [0, 0, 1200, 160], work: [0, 176, 592, 300], blockers: [608, 176, 592, 300], replies: [0, 492, 1200, 300], calendar: [0, 808, 792, 340] };
  const l = (await put({ layout: { ...web, work: [0, 200, 592, 300] } })).data.layout; // a drop of Current work on the web
  assert.equal(l['new-team'] && l['new-team'].length, 4, 'the tile the web does not draw is still on the board');
  assert.deepEqual(l.work, [0, 200, 592, 300]);
  apart(l);
});

test('a tile whose piece is taken off the board is not kept, and a goal that is gone is not either', async () => {
  await put({ layout: null });
  await put({ layout: { calendar: [0, 0, 600, 300], todo: [700, 0, 400, 400], 'goal:o1': [0, 400, 400, 200] } });
  await put({ hide: 'calendar' });
  const l = (await put({ layout: { todo: [700, 0, 400, 400] } })).data.layout;
  assert.deepEqual(Object.keys(l).sort(), ['goal:o1', 'todo'], 'Calendar is off the board and the goal is still there');
  await put({ show: 'calendar' });
});

test('a reset still deletes the layout, and a one-tile placement keeps the rest as before', async () => {
  await put({ layout: { calendar: [0, 0, 600, 300], 'new-team': [0, 400, 392, 64] } });
  assert.equal('layout' in (await put({ layout: null })).data, false);
  await put({ layout: { calendar: [0, 0, 600, 300] } });
  const l = (await put({ tile: 'todo', x: 700, y: 0 })).data.layout;
  assert.deepEqual(Object.keys(l).sort(), ['calendar', 'todo']);
});
