// The project page keeps its focus when it is drawn again and stops asking and drawing what did not change (#1876):
// the overview's poll, its error line, the files fetch, and the mentions' projects, each run against a stand-in
// browser. The focus itself and the page's identity are checked in a real browser: test/browser/board-focus.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const FeedWatch = require('../public/feed-watch');
const { cut } = require('./web-page');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const snap = (at, extra = {}) => ({ projectId: 'p1', at, work: [{ id: 'w', botId: 'b1', name: 'Writer', state: 'working', text: 'Drafting', at: '2026-11-13T12:00:00Z' }], blockers: [], replies: [], ...extra });

// project-overview.js and company-files-view.js as the page runs them, on a botdot with the features given.
function board(features, answers = {}) {
  const calls = { api: [], render: 0, redraw: 0, queried: [] };
  const ticks = [];
  let now = 1_000_000;
  const clock = { now: () => now };
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const ctx = vm.createContext({
    state: { features, company: { id: 'p1', folder: { name: 'f' } }, view: 'company', bots: [] },
    Company: { place: () => 'company', render: () => { calls.render++; }, redraw: () => { calls.redraw++; }, at: (p) => `${p}?project=p1` },
    Dock: { docked: () => false }, Files: { whenOf: () => 'now' }, Date: Clock, clock,
    api: (p) => { calls.api.push(p); const a = answers[p.split('?')[0]]; return a instanceof Error ? Promise.reject(a) : Promise.resolve(typeof a === 'function' ? a() : a); },
    tr: (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v?.[k]), esc: (s) => String(s), ago: () => 'ago', mdPreview: (s) => String(s),
    botById: () => null, botFigure: () => '', CHIEF_COLOR: '#000', Figure: { CHIEF: {} },
    setInterval: (fn) => ticks.push(fn), document: { hidden: false, querySelector: (sel) => { calls.queried.push(sel); return {}; }, querySelectorAll: () => [] }, console,
  });
  vm.runInContext(`${read('project-overview.js')}\nthis.ProjectOverview = ProjectOverview;`, ctx);
  vm.runInContext(read('company-files-view.js'), ctx);
  const settle = () => new Promise((done) => setImmediate(done));
  return { ctx, calls, ticks, PO: ctx.ProjectOverview, settle, at: (t) => { now = t; }, c: ctx.state.company };
}

test('web: the poll and the repaints draw through the signature, and an unchanged snapshot (only `at` differs) draws nothing new', async () => {
  let n = 0;
  const b = board(['overview-board'], { '/company/overview': () => snap(`2026-11-13T12:0${n++}:00Z`), '/company/files': { state: 'on', files: [] } });
  await b.PO.refresh(b.c, true);
  const first = JSON.stringify(b.PO.sig('p1'));
  assert.equal(b.calls.redraw, 0, 'a fetch draws through the signature, never forced');
  assert.ok(b.calls.render > 0);
  b.at(1_040_000);
  b.ticks[0]();
  await b.settle();
  assert.equal(JSON.stringify(b.PO.sig('p1')), first, 'the board\'s key has no `at` and no `busy`');
  assert.equal(b.calls.redraw, 0, 'the 30 s poll never forces a redraw');
  // What did change is a different key.
  const changed = board(['overview-board'], { '/company/overview': () => snap('x', { replies: [{ id: 'r', name: 'Writer', state: 'reply', text: 'Done' }] }), '/company/files': { files: [] } });
  await changed.PO.refresh(changed.c, true);
  assert.notEqual(JSON.stringify(changed.PO.sig('p1')), first);
});

test('web: a row with the same text and a new time is a new key, except the Chief\'s working row, which the server stamps with now', async () => {
  let at = '2026-11-13T12:00:00Z', chiefAt = 'a';
  const b = board(['overview-board'], { '/company/overview': () => snap('x', { work: [{ id: 'w', botId: 'b1', name: 'Writer', state: 'working', text: 'Drafting', at }, { id: 'chief', chatId: 'c1', name: 'Chief', state: 'working', text: 'Planning', at: chiefAt }] }), '/company/files': { files: [] } });
  await b.PO.refresh(b.c, true);
  const first = JSON.stringify(b.PO.sig('p1'));
  chiefAt = 'b';
  await b.PO.refresh(b.c, true);
  assert.equal(JSON.stringify(b.PO.sig('p1')), first, 'the Chief\'s busy row is stamped with now on every fetch');
  at = '2026-11-13T13:00:00Z'; // the bot started the same job again
  await b.PO.refresh(b.c, true);
  assert.notEqual(JSON.stringify(b.PO.sig('p1')), first, 'a new time draws the row again');
});

test('web: the overview page (no board) keeps its "Updated" stamp in the key', async () => {
  let n = 0;
  const b = board(['project-overview'], { '/company/overview': () => snap(`2026-11-13T12:0${n++}:00Z`), '/company/files': { files: [] } });
  await b.PO.refresh(b.c, true);
  const first = JSON.stringify(b.PO.sig('p1'));
  await b.PO.refresh(b.c, true);
  assert.notEqual(JSON.stringify(b.PO.sig('p1')), first);
});

test('web: a tile\'s error is an alert once, and a plain line while it stays the same', async () => {
  const b = board(['overview-board'], { '/company/overview': new Error('Offline'), '/company/files': { files: [] } });
  await b.PO.refresh(b.c, true);
  const alerts = () => (b.PO.tile(b.c, 'work').match(/role="alert"/g) || []).length;
  assert.equal(alerts(), 1, 'announced when it first appears');
  assert.equal(alerts(), 0, 'not again on the next draw');
  assert.match(b.PO.tile(b.c, 'work'), /<p class="po-error">Couldn't refresh: Offline/);
  b.ctx.api = () => Promise.reject(new Error('Still offline'));
  await b.PO.refresh(b.c, true);
  assert.equal(alerts(), 1, 'a changed text is announced');
  assert.equal(alerts(), 0);
  b.ctx.api = () => Promise.resolve(snap('x'));
  await b.PO.refresh(b.c, true);
  assert.equal(alerts(), 0, 'no error, no alert');
  b.ctx.api = () => Promise.reject(new Error('Still offline'));
  await b.PO.refresh(b.c, true);
  assert.equal(alerts(), 1, 'the same text after it went away is a new error');
});

test('web: the overview tiles show how long ago in a time element the page can advance in place', () => {
  const b = board(['overview-board']);
  assert.match(b.PO.rows([{ botId: 'b1', name: 'W', state: 'working', text: 't', at: '2026-11-13T12:00:00Z' }]), /<time data-po-at="2026-11-13T12:00:00Z">ago<\/time>/);
  const els = [{ dataset: { poAt: 'x' }, textContent: 'old' }, { dataset: { poAt: 'y' }, textContent: 'old' }];
  b.ctx.document.querySelectorAll = () => els;
  b.PO.ticks();
  assert.deepEqual(els.map((e) => e.textContent), ['ago', 'ago']);
});

test('web: one fetcher for /company/files: the overview\'s refresh, on a board and on the overview page; the Files tile only reads it', async () => {
  const files = { state: 'on', files: [{ path: 'a.txt', name: 'a.txt', at: '2026-11-13T12:00:00Z' }] };
  const b = board(['overview-board', 'project-files'], { '/company/overview': snap('x'), '/company/files': files });
  const first = b.ctx.Company.files.tile(b.c);
  assert.match(first, /Loading…/, 'before the first answer');
  await b.settle();
  assert.equal(b.ticks.length, 1, 'the tile sets no poll of its own: the overview\'s 30 s poll is the one');
  assert.match(b.ctx.Company.files.tile(b.c), /data-cf-file="a.txt"/);
  b.PO.tile(b.c, 'work');
  b.ctx.Company.files.tile(b.c);
  await b.settle();
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/files')).length, 1, 'one request while the board is shown, however many tiles read it');
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/overview')).length, 1);
  b.ctx.document.querySelector = (sel) => (sel.includes('data-po-root') ? null : {}); // only the Files tile is on the board
  b.ticks[0]();
  await b.settle();
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/files')).length, 2, 'the poll asks again while only the Files tile is on the board');
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/overview')).length, 1, 'and it asks for the files alone');
  const page = board(['project-overview'], { '/company/overview': snap('x'), '/company/files': files });
  await page.PO.refresh(page.c, true);
  assert.equal(page.calls.api.filter((p) => p.startsWith('/company/files')).length, 1, 'the overview page asks for its own list');
});

test('web: a board asks for /company/files only when it can show them: a folder, project-files and the Files tile on it', async () => {
  const files = { state: 'on', files: [] };
  const reads = async (features, tweak) => {
    const b = board(features, { '/company/overview': snap('x'), '/company/files': files });
    tweak?.(b);
    await b.PO.refresh(b.c, true);
    b.ticks[0]();
    await b.settle();
    return b.calls.api.filter((p) => p.startsWith('/company/files')).length;
  };
  assert.equal(await reads(['overview-board', 'project-files']), 2, 'the baseline: the refresh and the poll');
  assert.equal(await reads(['overview-board', 'project-files'], (b) => { b.c.folder = null; }), 0, 'no folder');
  assert.equal(await reads(['overview-board']), 0, 'no project-files');
  assert.equal(await reads(['overview-board', 'project-files'], (b) => { b.ctx.Company.onBoard = (c, k) => k !== 'files'; }), 0, 'the Files tile taken off the board');
  assert.equal(await reads(['project-overview'], (b) => { b.c.folder = null; }), 2, 'the overview page always shows its files');
});

test('web: on a botdot with project-files but no overview-board the Files tile has its own files-only read: no overview request, and the page\'s key does not move with the poll', async () => {
  const files = { state: 'on', files: [{ path: 'a.txt', name: 'a.txt', at: '2026-11-13T12:00:00Z' }] };
  const b = board(['project-files'], { '/company/overview': snap('x'), '/company/files': files });
  b.ctx.document.querySelector = (sel) => (sel.includes('data-po-root') ? null : {});
  b.ctx.Company.files.tile(b.c);
  await b.settle();
  assert.match(b.ctx.Company.files.tile(b.c), /data-cf-file="a.txt"/);
  const key = JSON.stringify(b.PO.sig('p1'));
  const renders = b.calls.render;
  b.at(1_040_000);
  b.ticks[0]();
  await b.settle();
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/files')).length, 2, 'the poll read the files again');
  assert.equal(b.calls.api.filter((p) => p.startsWith('/company/overview')).length, 0, 'the board asks the overview for nothing');
  assert.equal(JSON.stringify(b.PO.sig('p1')), key, 'neither the time of the read nor its busy flag is in the key');
  assert.equal(b.calls.redraw, 0);
  assert.ok(b.calls.render >= renders, 'drawn through the signature only');
});

test('web: the Files tile says why it has no list: loading, the computer off, no files, or the read failed (#1889)', async () => {
  const answers = { '/company/overview': snap('x'), '/company/files': { state: 'off', files: [] } };
  const b = board(['overview-board', 'project-files'], answers);
  const line = (html) => (html.match(/<p class="cf-files-line">([^<]*)<\/p>/) || [])[1];
  assert.equal(line(b.ctx.Company.files.tile(b.c)), 'Loading…', 'only before the first answer');
  await b.settle();
  assert.equal(line(b.ctx.Company.files.tile(b.c)), 'Files are unavailable while the computer is off.');
  assert.doesNotMatch(b.ctx.Company.files.tile(b.c), /Loading…|cf-files-problem/);
  answers['/company/files'] = { state: 'on', files: [] };
  await b.PO.refresh(b.c, true);
  assert.equal(line(b.ctx.Company.files.tile(b.c)), 'No files yet.');
  answers['/company/files'] = { state: 'on', files: [{ path: 'a.txt', name: 'a.txt', at: '2026-11-13T12:00:00Z' }] };
  await b.PO.refresh(b.c, true);
  const shown = b.ctx.Company.files.tile(b.c);
  assert.equal(line(shown), undefined, 'files to show: no line');
  assert.match(shown, /data-cf-file="a.txt"/);
  answers['/company/files'] = new Error('Offline');
  await b.PO.refresh(b.c, true);
  const failed = b.ctx.Company.files.tile(b.c);
  assert.match(failed, /<p class="cf-files-problem" role="alert">Couldn't load files: Offline · Showing saved information<\/p>/, 'said, and announced once');
  assert.match(failed, /data-cf-file="a.txt"/, 'the saved files stay');
  assert.doesNotMatch(b.ctx.Company.files.tile(b.c), /role="alert"/, 'not announced again');
  answers['/company/files'] = { state: 'on', files: [{ path: 'a.txt', name: 'a.txt', at: '2026-11-13T12:00:00Z' }] };
  await b.PO.refresh(b.c, true);
  assert.doesNotMatch(b.ctx.Company.files.tile(b.c), /cf-files-problem/, 'read again: no problem');
  const never = board(['overview-board', 'project-files'], { '/company/overview': snap('x'), '/company/files': new Error('Offline') });
  never.ctx.Company.files.tile(never.c);
  await never.settle();
  const html = never.ctx.Company.files.tile(never.c);
  assert.equal(line(html), 'Information unavailable');
  assert.match(html, /Couldn't load files: Offline</);
});

test('web: the Files tile of another project does not show the last one\'s files', async () => {
  const answers = { '/company/overview': snap('x'), '/company/files': { state: 'on', files: [{ path: 'a.txt', name: 'a.txt', at: 'x' }] } };
  const b = board(['overview-board', 'project-files'], answers);
  b.ctx.Company.files.tile(b.c);
  await b.settle();
  assert.match(b.ctx.Company.files.tile(b.c), /a\.txt/);
  const other = { id: 'p2', folder: { name: 'g' } };
  assert.doesNotMatch(b.ctx.Company.files.tile(other), /a\.txt/);
  assert.match(b.ctx.Company.files.tile(other), /Loading…/);
});

test('web: the overview page and the Files tile word the files the same way', async () => {
  const answers = { '/company/overview': snap('x'), '/company/files': { state: 'off', files: [] } };
  const b = board(['overview-board', 'project-files'], answers);
  await b.PO.refresh(b.c, true);
  assert.match(b.PO.html(b.c), /<p>Files are unavailable while the computer is off\.<\/p>/);
  assert.match(b.ctx.Company.files.tile(b.c), /Files are unavailable while the computer is off\./);
});

test('web: the page\'s signature changes with what the Files tile says, and not with the time it was read', async () => {
  const answers = { '/company/overview': snap('x'), '/company/files': { state: 'off', files: [] } };
  const b = board(['overview-board', 'project-files'], answers);
  await b.PO.refresh(b.c, true);
  const off = JSON.stringify(b.PO.sig('p1'));
  await b.PO.refresh(b.c, true);
  assert.equal(JSON.stringify(b.PO.sig('p1')), off, 'the same answer: the same key');
  answers['/company/files'] = { state: 'on', files: [] };
  await b.PO.refresh(b.c, true);
  assert.notEqual(JSON.stringify(b.PO.sig('p1')), off, 'on is not off');
  const was = JSON.stringify(b.PO.sig('p1'));
  answers['/company/files'] = new Error('Offline');
  await b.PO.refresh(b.c, true);
  assert.notEqual(JSON.stringify(b.PO.sig('p1')), was, 'a failed read is a different key');
});

// followFeed and mentionables (public/feed.js, public/app.js) against a stand-in browser: the projects a mention can name
// come from the projects the page already holds, so a card's build steps do not each read GET /company/list.
function mentions(features) {
  const reads = [];
  const heard = {};
  let listed = true; // Company.load has read the list
  const state = { features, projects: [{ id: 'p1', name: 'Fernhill', color: '#3aa76d' }], company: { id: 'p1', name: 'Fernhill', color: '#3aa76d' } };
  const ctx = vm.createContext({
    window: { EventSource: true }, state, JSON, Date, setTimeout: () => 0, clearTimeout() {}, setInterval() {}, refresh() {}, setAway() {}, $: () => ({ open: false }),
    EventSource: class { addEventListener(type, fn) { (heard[type] ||= []).push(fn); } close() {} },
    FeedWatch, document: { hidden: false, addEventListener() {} }, addEventListener() {},
    api: (p) => { reads.push(p); return Promise.resolve({ projects: [] }); },
    Company: { projectChanged(d) { state.projects = [...state.projects.filter((p) => p.id !== d.id), ...(d.project ? [d.project] : [])]; state.company = state.projects.find((p) => p.id === state.company?.id) || null; }, changed() {}, listed: () => listed },
    loadMentionPages: () => null, String, I18n: { upper: (s) => s },
  });
  vm.runInContext(`${cut('const mentionCtx = (chat)', '// The account\'s projects too')}
    ${cut('function mentionables()', '// Every page of the account')}
    ${cut('function followFeed()', '// ---------- boot ----------')}
    this.mentionables = mentionables; followFeed();`, ctx);
  return { ctx, reads, listed: (v) => { listed = v; }, say: (type, d) => (heard[type] || []).forEach((fn) => fn({ data: JSON.stringify(d), lastEventId: '' })), names: () => JSON.parse(JSON.stringify(ctx.mentionables().projects)).map((p) => p.name) };
}

test('web: ten `project` events read no /company/list, and the mention list follows the projects the page holds', () => {
  const m = mentions(['project-mentions', 'projects-many']);
  assert.deepEqual(m.names(), ['Fernhill']);
  for (let i = 0; i < 10; i++) m.say('project', { id: 'p1', project: { id: 'p1', name: `Fernhill ${i}`, color: '#3aa76d' } });
  assert.deepEqual(m.reads, [], 'no GET /company/list');
  assert.deepEqual(m.names(), ['Fernhill 9']);
  m.say('project', { id: 'p2', project: { id: 'p2', name: 'Orchard', color: '#e0a03c' } });
  assert.deepEqual(m.names().sort(), ['Fernhill 9', 'Orchard']);
  m.say('project', { id: 'p2', project: null });
  assert.deepEqual(m.names(), ['Fernhill 9'], 'a deleted project is no longer offered');
});

test('web: the company event reads nothing either, and a botdot with one project mentions that one', () => {
  const m = mentions(['project-mentions']);
  m.say('company', { company: { id: 'p1', name: 'Fernhill', color: '#3aa76d' } });
  assert.deepEqual(m.reads, []);
  assert.deepEqual(m.names(), ['Fernhill']);
});

test('web: before the projects are read, the throttled read is the fallback', async () => {
  const m = mentions(['project-mentions', 'projects-many']);
  m.listed(false);
  m.ctx.state.projects = undefined;
  m.ctx.state.company = null;
  vm.runInContext(`${cut('function loadMentionProjects()', '// Every page of the account')}\nthis.loadMentionProjects = loadMentionProjects;`, m.ctx);
  m.ctx.api = (p) => { m.reads.push(p); return Promise.resolve({ projects: [{ id: 'p9', name: 'Cold', color: '#111', extra: 1 }] }); };
  await m.ctx.loadMentionProjects();
  await m.ctx.loadMentionProjects();
  assert.deepEqual(m.reads, ['/company/list'], 'once, then throttled');
  assert.deepEqual(m.names(), ['Cold']);
  const loaded = mentions(['project-mentions', 'projects-many']);
  vm.runInContext(`${cut('function loadMentionProjects()', '// Every page of the account')}\nthis.loadMentionProjects = loadMentionProjects;`, loaded.ctx);
  assert.equal(loaded.ctx.loadMentionProjects(), null, 'with the projects known there is nothing to read');
  assert.deepEqual(loaded.reads, []);
});

test('web: a list a `project` event alone built is not trusted: the mentions keep the throttled read until Company.load read the list', async () => {
  const m = mentions(['project-mentions', 'projects-many']);
  m.listed(false); // the first Company.load failed; an event then built a one-project list
  vm.runInContext(`${cut('function loadMentionProjects()', '// Every page of the account')}\nthis.loadMentionProjects = loadMentionProjects;`, m.ctx);
  m.ctx.api = (p) => { m.reads.push(p); return Promise.resolve({ projects: [{ id: 'p1', name: 'Fernhill', color: '#111' }, { id: 'p2', name: 'Orchard', color: '#222' }] }); };
  m.say('project', { id: 'p1', project: { id: 'p1', name: 'Fernhill', color: '#3aa76d' } });
  assert.deepEqual(m.names(), [], 'the partial list is not offered');
  await m.ctx.loadMentionProjects();
  assert.deepEqual(m.reads, ['/company/list'], 'the fallback still reads');
  assert.deepEqual(m.names().sort(), ['Fernhill', 'Orchard']);
  m.listed(true); // Company.load read it: the page's list is the one
  m.say('project', { id: 'p3', project: { id: 'p3', name: 'Grove', color: '#333' } });
  assert.ok(m.names().includes('Grove'));
});

test('web: the home\'s key holds the bots of the project\'s open to-dos, whether or not they are in a team', () => {
  const home = read('company-home.js');
  const ctx = vm.createContext({ Set, Array });
  vm.runInContext(`${home.slice(home.indexOf('  const projectBotIds '), home.indexOf('  Company.steps.sig = '))}\nthis.projectBotIds = projectBotIds;`, ctx);
  const ids = [...ctx.projectBotIds({ id: 'p1', teams: [{ bots: ['a'] }], bots: ['b'], todos: [{ bot: 'x' }, { bot: 'y', done: true }, { text: 'nobody' }] })].sort();
  assert.deepEqual(ids, ['a', 'b', 'x']);
});

test('web: the feed handlers no longer reset the mentions\' read for a change of one project', () => {
  const feed = read('feed.js');
  const handlers = feed.slice(feed.indexOf("es.addEventListener('company'"), feed.indexOf("es.addEventListener('chief_jobs'"));
  assert.doesNotMatch(handlers, /loadMentionProjects|mentionProjectsAt/);
});

test('web: the home\'s key holds the live state of this project\'s bots only, and a bot\'s name, colour and question for all', () => {
  const home = read('company-home.js');
  const sig = home.slice(home.indexOf('const projectBotIds = '));
  assert.match(sig, /\[b\.id, b\.name, b\.color, !!question\(b\)\]/, 'every bot: what the pickers and the wait counts use');
  assert.match(sig, /ProjectOverview\.bots\(/, 'the bots of the snapshot count as the project\'s');
  assert.doesNotMatch(sig, /state\.bots\.map\(\(b\) => \[b\.id, b\.name, b\.color, b\.state/, 'not every bot\'s live line');
});
