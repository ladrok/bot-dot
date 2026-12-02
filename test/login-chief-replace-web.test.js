// The web page for #1818. A login request the Chief joined (`chiefAsked`) stands in the Chief's chat and in the bot's,
// one request, one card; and the pop-up of a request that replaces a saved login (`replaces`) says which one, and
// fills in "Save as", the username and the type from it, so a save updates that entry. The page's own code, cut out
// of public/ and run on stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { page, plain, CODER } = require('./need-cards');
const { words } = require('./web-page');
const { webSource } = require('./web-source');

const app = webSource();
const cut = (from, to) => {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `the page has "${from}" … "${to}"`);
  return app.slice(a, b);
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const LOGIN = { id: 'r1', kind: 'login', site: 'openrouter.example.ai', name: 'openrouter.example.ai', username: '', from: 'bot', botId: 'coder', bot: CODER, existing: [] };
const withRequests = (requests) => {
  const p = page({ state: { bots: [CODER] } });
  p.ctx.loginReq.pending = requests;
  return p;
};
const keys = (p, scope) => plain(p.chatNeeds(scope).map((x) => x.key));

test('web: a login request the Chief joined stands in the Chief\'s chat and in the bot\'s', () => {
  const p = withRequests([{ ...LOGIN, chiefAsked: true }]);
  assert.deepEqual(keys(p, 'chief'), ['req:r1']);
  assert.deepEqual(keys(p, 'coder'), ['req:r1']);
});

test('web: a bot\'s own request stays in the bot\'s chat, the Chief\'s own in the Chief\'s', () => {
  const p = withRequests([LOGIN, { ...LOGIN, id: 'r2', from: 'chief' }]);
  assert.deepEqual(keys(p, 'coder'), ['req:r1']);
  assert.deepEqual(keys(p, 'chief'), ['req:r2']);
});

test('web: a request the Chief joined that was asked in a group stands in that group alone, as before', () => {
  const p = withRequests([{ ...LOGIN, chiefAsked: true, groupId: 'g1', groupName: 'Writers' }]);
  assert.deepEqual(keys(p, 'chief'), []);
});

// ---------- the pop-up ----------

const dialogCtx = vm.createContext({ ...words, esc });
vm.runInContext(`${cut('const LOGIN_SEARCH_ABOVE', 'function openLoginRequest(r, host = null)')}\nthis.loginRequestReplaces = loginRequestReplaces; this.loginRequestAsking = loginRequestAsking; this.loginRequestNameSent = loginRequestNameSent; this.loginRequestLands = loginRequestLands;`, dialogCtx);
const dialog = cut('function openLoginRequest(r, host = null)', 'async function saveLoginInBackground');
const REPLACES = { id: 'e1', name: 'OpenRouter Qwotz prod', username: 'qwotz', type: 'api-token' };
const REQUEST = { ...LOGIN, bot: { id: 'coder', name: 'Coder' }, replaces: REPLACES, existing: [{ id: 'e1', name: 'OpenRouter Qwotz prod', username: 'qwotz', allowed: true }] };

test('web: the pop-up of a request that replaces a saved login names the entry and says its bots stay', () => {
  const said = text(dialogCtx.loginRequestReplaces(REQUEST));
  assert.match(said, /Saving replaces the secret of OpenRouter Qwotz prod , which Coder already uses\./);
  assert.match(said, /Its bots and its name stay\./);
  assert.equal(dialogCtx.loginRequestReplaces({ ...REQUEST, replaces: null }), '', 'none to replace: the dialog is as before');
  assert.equal(dialogCtx.loginRequestReplaces({ ...REQUEST, replaces: undefined }), '', 'an older server sends none');
});

test('web: the entry\'s name is escaped', () => {
  const html = dialogCtx.loginRequestReplaces({ ...REQUEST, replaces: { ...REPLACES, name: '<img src=x onerror=1>' } });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=1&gt;/);
});

test('web: the pop-up fills "Save as", the username and the type from the entry it replaces', () => {
  const asking = dialogCtx.loginRequestAsking(REQUEST);
  assert.deepEqual([asking.name, asking.username, asking.type], ['OpenRouter Qwotz prod', 'qwotz', 'api-token']);
  const plainAsk = dialogCtx.loginRequestAsking({ ...LOGIN, type: 'login' });
  assert.deepEqual([plainAsk.name, plainAsk.username, plainAsk.type], ['openrouter.example.ai', '', 'login'], 'no entry: what the request says');
  assert.match(dialog, /const ask = loginRequestAsking\(r\);/);
  assert.match(dialog, /\$\{vaultTypeControl\(ask\.type\)\}/);
  assert.match(dialog, /\$\{vaultTypeFields\(ask\.type, \{ username: ask\.username \}\)\}/);
  assert.match(dialog, /name="name" value="\$\{esc\(ask\.name\)\}"/);
  assert.match(dialog, /\$\{loginRequestReplaces\(r\)\}/);
});

test('web: a failed save opens the request again with the type, username and name the owner sent, not the entry\'s', () => {
  assert.match(app, /openLoginRequest\(\{ \.\.\.x, type: body\.type, username: body\.username \?\? x\.username, name: body\.name \?\? x\.name, askedName: x\.name, typed: true \}/);
  const again = { ...REQUEST, type: 'other', username: 'someone', name: 'My own name', typed: true };
  const asking = dialogCtx.loginRequestAsking(again);
  assert.deepEqual([asking.type, asking.username, asking.name], ['other', 'someone', 'My own name']);
});

test('web: a save with an edited username is a new item, named as the request says, not a second item of the replaced one\'s name', () => {
  const sent = (typedName, username, r = REQUEST) => dialogCtx.loginRequestNameSent(r, typedName, { type: 'api-token', username });
  assert.equal(sent('OpenRouter Qwotz prod', 'qwotz'), 'OpenRouter Qwotz prod', 'the username as it was: it updates the entry, under its name');
  assert.equal(sent('OpenRouter Qwotz prod', 'QWOTZ'), 'OpenRouter Qwotz prod', 'the server matches the username without regard to case');
  assert.equal(sent('OpenRouter Qwotz prod', 'qwotz2'), 'openrouter.example.ai', 'another username: a new item, named as the request says');
  assert.equal(sent('My own name', 'qwotz2'), 'My own name', 'a name the owner typed is sent as typed');
  assert.equal(sent('openrouter.example.ai', 'qwotz2', { ...REQUEST, replaces: null }), 'openrouter.example.ai', 'no entry to replace: as typed');
  // After a failed save the request opens again with the name that was sent, and still names its own.
  const again = { ...REQUEST, name: 'OpenRouter Qwotz prod', askedName: 'openrouter.example.ai', typed: true };
  assert.equal(sent('OpenRouter Qwotz prod', 'qwotz2', again), 'openrouter.example.ai');
  assert.match(dialog, /name: loginRequestNameSent\(r, form\.name\.value\.trim\(\), typed\)/);
});

test('web: the line that says the save replaces an entry goes while the save, as it will be sent, does not land on it', () => {
  const lands = (body, r = REQUEST) => dialogCtx.loginRequestLands(r, body);
  assert.equal(lands({ type: 'api-token', username: 'qwotz' }), true);
  assert.equal(lands({ type: 'api-token', username: 'Qwotz' }), true);
  assert.equal(lands({ type: 'api-token', username: 'qwotz2' }), false);
  assert.equal(lands({ type: 'api-token', username: 'qwotz' }, { ...REQUEST, replaces: null }), false);
  // A save with a username matches by username, whatever its type (the server's upsert).
  assert.equal(lands({ type: 'login', username: 'qwotz' }), true);
  // A type with no username sends none: the server then matches only an entry with no username, of the same type.
  assert.equal(lands({ type: 'other' }), false, 'switched to Other: no username is sent, so it is a second item');
  assert.equal(lands({ type: 'api-token' }), false, 'the entry has a username: a save with none does not match it');
  const bare = { ...REQUEST, replaces: { ...REQUEST.replaces, username: '', type: 'other' } };
  assert.equal(lands({ type: 'other' }, bare), true, 'an entry with no username, of the same type');
  assert.equal(lands({ type: 'login', username: '' }, bare), false, 'of another type: the server adds a new item');
  assert.equal(lands({ type: 'login', username: '' }, { ...bare, replaces: { ...bare.replaces, type: 'login' } }), true);
  assert.equal(lands({ username: '' }, bare), true, 'a save that names no type changes the entry of any type');
  // The name a save sends comes from the same predicate.
  assert.equal(dialogCtx.loginRequestNameSent(REQUEST, 'OpenRouter Qwotz prod', { type: 'other' }), 'openrouter.example.ai', 'switched to Other: named as the request says');
  assert.equal(dialogCtx.loginRequestNameSent(bare, bare.replaces.name, { type: 'other' }), bare.replaces.name);
  assert.match(dialog, /replacesNote\.hidden = !loginRequestLands\(r, vaultTypeBody\(form\)\)/);
});

test('web: the line is worked out when the pop-up opens, so a reopen after a failed save with an edited username hides it', () => {
  // The reopened request: the username the owner sent (qwotz2), `typed`, and still `replaces` the entry of qwotz.
  const reopened = { ...REQUEST, username: 'qwotz2', typed: true };
  assert.equal(dialogCtx.loginRequestLands(reopened, { type: dialogCtx.loginRequestAsking(reopened).type, username: dialogCtx.loginRequestAsking(reopened).username }), false, 'it asks with qwotz2: no replacement');
  // sync() runs once after its listeners are on, not only on input and change.
  const wired = dialog.slice(dialog.indexOf('const replacesNote'), dialog.indexOf('setTimeout(() => (ask.username'));
  assert.match(wired, /form\.addEventListener\('input', sync\);\s*form\.addEventListener\('change', sync\);\s*sync\(\);/);
  // Run that wiring on stand-ins: the form holds the reopened username.
  const note = { hidden: false };
  const listeners = [];
  const form = { addEventListener: (t) => listeners.push(t) };
  const ctx = vm.createContext({ ...words, esc, form, m: {}, r: reopened, $: () => note, vaultTypeBody: () => ({ type: 'api-token', username: reopened.username }), loginRequestLands: dialogCtx.loginRequestLands });
  vm.runInContext(wired, ctx);
  assert.equal(note.hidden, true, 'hidden at once');
  assert.deepEqual(listeners, ['input', 'change']);
  const same = { hidden: true };
  vm.runInContext(wired, vm.createContext({ form, m: {}, r: REQUEST, $: () => same, vaultTypeBody: () => ({ type: 'api-token', username: 'qwotz' }), loginRequestLands: dialogCtx.loginRequestLands }));
  assert.equal(same.hidden, false, 'a username that still matches shows it');
});
