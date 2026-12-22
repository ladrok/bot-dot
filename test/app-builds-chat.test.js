// An app the Chief builds onto the Board (#2226, ADR 354): the Chief's questions (up to three, one short call), the answers
// as one plain owner message, the one run that builds it with the folder's tools, the Building card on the Board, the page
// on the Board when it is done, and a change by chat that keeps the data. The prompts and the checks are
// test/app-builds.test.js; the web drawing is test/app-builds-web.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, waitFor } = require('./helpers');
const { rpcClient } = require('./memory-helpers');

let srv;
before(async () => { srv = await startServer(); });
after(async () => { srv.unhold(); await srv.stop(); if (process.env.SHOW_LOG) console.log(srv.log.join('').slice(-6000)); });

const isChief = (x) => x.args.includes('🧭 Chief of Staff');
const isApp = (x) => x.args.includes('🧭 Chief of Staff · app');
const chatOf = async (id) => (await srv.api(`/chief/chats/${id}`)).data;
const replyDone = (id) => waitFor(async () => { const c = await chatOf(id); return !c.busy && !c.messages.at(-1).pending ? c : null; }, { what: 'the Chief to reply' });
const questions = (value) => fs.writeFileSync(path.join(srv.out, 'app-questions.txt'), typeof value === 'string' ? value : JSON.stringify(value));
const board = async () => (await srv.api('/dashboard')).data;
const building = async () => (await board()).building || [];
const asked = () => fs.readdirSync(srv.out).filter((f) => /^app-\d/.test(f)).map((f) => fs.readFileSync(path.join(srv.out, f), 'utf8'));

// A Chief turn on the owner's message, held while `during` runs with the Chief's headers of that chat.
async function turn(text, during = async () => {}, chat = null) {
  chat ||= (await srv.api('/chief/chats', { method: 'POST' })).data;
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text } });
  const run = await srv.nextRun((x) => isChief(x) && !isApp(x) && x.stdin.includes(text), "the Chief's turn");
  let out;
  try { out = await during({ headers: { 'X-Chief-Chat': chat.id }, run }); } finally { srv.unhold(); srv.release(run); await replyDone(chat.id); }
  return { chat: await chatOf(chat.id), out };
}
const ask = (headers, body, p = '/app-builds') => srv.asChief(p, { method: 'POST', headers, body });

const GOOD = {
  'index.html': '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="kit/botdot-kit.css"></head><body><ul id="list"></ul><script src="kit/botdot-kit.js"></script><script src="app.js"></script></body></html>',
  'app.js': "let items = []; const draw = () => { document.getElementById('list').textContent = items.join(', '); };\nbotdot.load().then((d) => { items = (d && d.items) || []; draw(); });\nbotdot.onData((d) => { items = (d && d.items) || []; draw(); });\nfunction add(t) { items.push(t); botdot.save({ items }); draw(); }\n",
};
// The tools of the build run, as the run's own MCP server offers them: by the key in its config.
async function tools(t, rec) {
  const env = JSON.parse(fs.readFileSync(rec.args[rec.args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.botdot.env;
  return { env, rpc: rpcClient(t, 'mcp-server.js', { ...env, BOT_DOT_URL: srv.base }) };
}
// The build of an ask that ended without publishing: its failed card, which stays. One app builds at a time, so a test that
// released its build waits for this before the next test begins: a build still going then would take the next test's
// fail.txt, be built again by itself (a failure that passes, #2249) and stand, held, before every build asked for after it (#2544).
const buildFailed = (text, what = 'the build to end') => waitFor(async () => (await building()).find((c) => c.state === 'failed' && c.ask === text), { what });
const dismiss = async (card) => assert.equal((await srv.api(`/app-builds/${card.id}`, { method: 'DELETE' })).status, 200);
const buildRun = (text, what = 'the build run') => srv.nextRun((x) => isApp(x) && (!text || x.stdin.includes(text)), what);

test('the server says it builds apps, and the Chief has the tools', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('app-builds'));
});

test('the Chief builds or changes an app only in a turn the owner started', async () => {
  let r = await srv.asChief('/app-builds', { method: 'POST', body: { ask: 'a shopping list' } });
  assert.equal(r.status, 403, JSON.stringify(r.data));
  assert.match(r.data.error, /only in a turn the user started/);
  r = await srv.asChief('/app-builds/changes', { method: 'POST', body: { app: 'x', change: 'y' } });
  assert.equal(r.status, 403);
  r = await srv.api('/app-builds', { method: 'POST', body: { ask: 'a shopping list' } });
  assert.notEqual(r.status, 200, 'the owner has no route to it: they ask the Chief');
  assert.deepEqual(await building(), []);
});

test('the run\'s folder tools answer to its own key alone', async () => {
  assert.equal((await srv.asChief('/app-builds/run', { method: 'POST', body: { op: 'list' } })).status, 403, 'no key');
  assert.equal((await srv.asChief('/app-builds/run', { method: 'POST', headers: { 'X-App-Key': 'nope' }, body: { op: 'list' } })).status, 403, 'a key no run has');
  assert.equal((await srv.api('/app-builds/run', { method: 'POST', headers: { 'X-App-Key': 'nope' }, body: { op: 'list' } })).status, 403, "not the owner's");
});

test('questions: up to three, asked on one card under the Chief\'s reply, and the answers are one plain message that starts the build', async (t) => {
  questions({ title: 'Shopping list', questions: [
    { q: 'What does an item hold?', choices: ['Just a name', 'Name and amount', 'Name, amount and shop'] },
    { q: 'What happens to a bought item?', choices: ['It stays, ticked', 'It goes away'] },
    { q: 'Shared with others?', choices: ['No', 'Yes'] },
    { q: 'A fourth question the Chief should never get through', choices: ['x'] },
  ] });
  let id;
  const first = await turn('Build me a shopping list app for my Board', async ({ headers }) => {
    const r = await ask(headers, { ask: 'a shopping list for the week' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.state, 'asking');
    assert.match(r.data.note, /card under your reply/);
    id = r.data.app;
    assert.deepEqual(await building(), [], 'a build that waits for answers is a card in the chat, not on the Board');
    return r.data;
  });
  const reply = first.chat.messages.at(-1);
  assert.deepEqual(reply.questions, ['What does an item hold?', 'What happens to a bought item?', 'Shared with others?'], 'at most three');
  assert.deepEqual(reply.questionChoices[0], ['Just a name', 'Name and amount', 'Name, amount and shop']);
  assert.equal(reply.appAsk, id);
  assert.equal(reply.choices, undefined);
  assert.match(asked().at(-1), /shopping list for the week/, 'the call was told the ask');

  // The owner's answers: one plain message, as every card of questions sends them (ADR 265), and the build starts.
  const answers = 'What does an item hold?\n→ Name and amount\n\nWhat happens to a bought item?\n→ It stays, ticked\n\nShared with others?\n→ –';
  srv.hold();
  const sent = await srv.api(`/chief/chats/${first.chat.id}/messages`, { method: 'POST', body: { text: answers } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const talk = await srv.nextRun((x) => isChief(x) && !isApp(x) && x.stdin.includes('Name and amount'), 'the Chief hearing the answers');
  assert.match(talk.stdin, /botdot started building it with my answers/, 'the Chief is told it is building, and not to build it itself');
  const run = await buildRun('a shopping list for the week');
  assert.match(run.stdin, /Name and amount/, 'the run is told what they answered');
  assert.match(run.stdin, /It stays, ticked/);
  assert.doesNotMatch(run.stdin, /Shared with others\?/, 'a skipped question is not an answer');
  const allowed = run.args.slice(run.args.indexOf('--allowedTools') + 1);
  assert.deepEqual(allowed.filter((a) => a.startsWith('mcp__botdot__')), ['mcp__botdot__list_app_files', 'mcp__botdot__read_app_file', 'mcp__botdot__write_app_file', 'mcp__botdot__edit_app_file', 'mcp__botdot__try_app', 'mcp__botdot__publish_app'], 'the app\'s folder, nothing else of botdot');
  assert.deepEqual(run.args.slice(run.args.indexOf('--tools') + 1, run.args.indexOf('--allowedTools')), ['WebSearch', 'WebFetch']);
  for (const tool of ['WebFetch', 'WebSearch']) assert.ok(allowed.includes(tool), tool);

  const card = (await building())[0];
  assert.equal(card.state, 'building');
  assert.equal(card.title, 'Shopping list');

  const { rpc, env } = await tools(t, run);
  assert.deepEqual((await rpc.request('tools/list')).tools.map((x) => x.name), ['list_app_files', 'read_app_file', 'write_app_file', 'edit_app_file', 'try_app', 'publish_app']);
  assert.match(await rpc.text('list_app_files'), /index\.html[\s\S]*kit\/botdot-kit\.js/, 'the folder starts with the kit and a bare index.html');
  assert.match((await rpc.call('publish_app')).content[0].text, /^Error: Call try_app on these files first/, 'nothing is published before it is tried');
  assert.match((await rpc.call('write_app_file', { path: '../x.js', content: 'x' })).content[0].text, /^Error:.*not a path a page may hold/);
  assert.match((await rpc.call('write_app_file', { path: 'a.exe', content: 'x' })).content[0].text, /^Error:/);
  await rpc.text('write_app_file', { path: 'index.html', content: GOOD['index.html'].replace('<script src="app.js">', '<script src="missing.js">') });
  let tried = await rpc.text('try_app');
  assert.match(tried, /^Not ready: 1 problem/);
  assert.match(tried, /missing\.js/);
  assert.match((await rpc.call('publish_app')).content[0].text, /^Error:.*not ready|^Error: It is not ready/, 'a problem blocks it');
  await rpc.text('write_app_file', { path: 'index.html', content: GOOD['index.html'] });
  await rpc.text('write_app_file', { path: 'app.js', content: GOOD['app.js'] });
  // A change in place (#2249): one piece of text found once; the rest of the file stays.
  assert.match((await rpc.call('edit_app_file', { path: 'gone.js', old: 'a', new: 'b' })).content[0].text, /^Error: There is no gone\.js/);
  assert.match((await rpc.call('edit_app_file', { path: 'app.js', old: 'not in it', new: 'b' })).content[0].text, /^Error: app\.js does not hold that text/);
  assert.match((await rpc.call('edit_app_file', { path: 'app.js', old: 'items', new: 'b' })).content[0].text, /^Error: app\.js holds that text more than once/);
  assert.match(await rpc.text('edit_app_file', { path: 'app.js', old: 'let items = [];', new: 'let items = []; /* the list */' }), /^Changed app\.js/);
  assert.equal(await rpc.text('read_app_file', { path: 'app.js' }), GOOD['app.js'].replace('let items = [];', 'let items = []; /* the list */'));
  assert.match((await rpc.call('publish_app')).content[0].text, /^Error: Call try_app on these files first/, 'a file written after the try was not tried');
  tried = await rpc.text('try_app');
  assert.match(tried, /^It holds together/);
  assert.equal((await srv.api('/dashboard')).data.tiles.filter((x) => x.kind === 'page').length, 0, 'not on the Board before publish');
  const said = await rpc.text('publish_app');
  assert.match(said, /Published "Shopping list"/);
  assert.match((await rpc.call('publish_app')).content[0].text, /^Error: It is on the Board already/);

  // Its last words go to the chat, the card is gone, and the page is on the Board as an app.
  srv.reply('Done: Shopping list is on your Board. Type an item and tap Add.');
  srv.unhold();
  srv.release(run);
  srv.release(talk);
  const page = await waitFor(async () => (await board()).tiles.find((x) => x.kind === 'page' && x.page?.slug === 'shopping-list'), { what: 'the page on the Board' });
  assert.equal(page.page.kind, 'interactive');
  await waitFor(async () => ((await building()).length ? null : true), { what: 'the Building card to go' });
  const chat = await waitFor(async () => { const c = await chatOf(first.chat.id); return c.messages.some((m) => m.app?.slug === 'shopping-list') ? c : null; }, { what: 'the Chief to write that it is done' });
  assert.match(chat.messages.find((m) => m.app?.slug).text, /Shopping list is on your Board/);
  assert.equal(fs.existsSync(path.join(srv.data, 'app-builds', id)), false, 'its folder is gone');
  assert.equal((await srv.asChief('/app-builds/run', { method: 'POST', headers: { 'X-App-Key': env.BOT_DOT_APP }, body: { op: 'list' } })).status, 403, 'a run that has ended has no folder');
});

test('"Skip questions" is one plain message in the owner\'s language, and builds from the ask alone', async () => {
  questions({ title: 'Habit tracker', questions: [{ q: 'How often?', choices: ['Daily', 'Weekly'] }] });
  const { chat } = await turn('Make me a habit tracker app', async ({ headers }) => (await ask(headers, { ask: 'track my habits' })).data);
  assert.ok(chat.messages.at(-1).appAsk);
  const skip = 'Skip the questions and build it from my ask.';
  assert.notEqual(skip, 'Build it.', 'that one belongs to an approval (ADR 265)');
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: skip } });
  const talk = await srv.nextRun((x) => isChief(x) && !isApp(x) && x.stdin.includes(skip), 'the Chief hearing it');
  assert.match(talk.stdin, /skipped the questions/);
  const run = await buildRun('track my habits');
  assert.match(run.stdin, /skipped your questions/);
  assert.match(run.stdin, /track my habits/);
  const card = (await building()).find((c) => c.ask === 'track my habits');
  assert.equal(card.state, 'building');
  srv.unhold(); srv.release(run); srv.release(talk);
  // The run ended without putting anything on the Board: the card stays, failed, for the owner to dismiss.
  const failed = await waitFor(async () => (await building()).find((c) => c.ask === 'track my habits' && c.state === 'failed'), { what: 'the run to end' });
  assert.equal((await srv.api(`/app-builds/${failed.id}`, { method: 'DELETE' })).status, 200);
});

test('an ask that is clear gets no questions: it builds at once', async () => {
  questions({ title: 'Tip calculator', questions: [] });
  let r;
  const { chat } = await turn('Build me a tip calculator app', async ({ headers }) => {
    r = await ask(headers, { ask: 'a tip calculator: bill, percent, split by people' });
    assert.equal(r.data.state, 'building', JSON.stringify(r.data));
    const run = await buildRun('tip calculator');
    const card = (await building()).find((c) => c.title === 'Tip calculator');
    assert.ok(card);
    srv.release(run);
  });
  await dismiss(await buildFailed('a tip calculator: bill, percent, split by people'));
  assert.equal(chat.messages.at(-1).questions, undefined, 'no card');
  assert.equal(chat.messages.at(-1).appAsk, undefined);
});

test('a call for questions that fails builds from the ask alone, and the owner is asked nothing', async () => {
  fs.rmSync(path.join(srv.out, 'app-questions.txt'), { force: true });
  fs.writeFileSync(path.join(srv.out, 'app-fails'), '');
  try {
    const { chat } = await turn('Build me a notes app', async ({ headers }) => {
      const r = await ask(headers, { ask: 'a notes app with tags' });
      assert.equal(r.data.state, 'building', JSON.stringify(r.data));
      srv.release(await buildRun('notes app with tags'));
    });
    assert.equal(chat.messages.at(-1).questions, undefined);
    await dismiss(await buildFailed('a notes app with tags'));
  } finally { fs.rmSync(path.join(srv.out, 'app-fails'), { force: true }); }
});

test('a build that fails stays on the Board as a failed card with its line, says so in the chat, and the owner dismisses it', async () => {
  questions({ title: 'Broken', questions: [] });
  fs.writeFileSync(path.join(srv.out, 'fail.txt'), 'overloaded');
  let chatId;
  let card;
  try {
    const { chat } = await turn('Build me a broken app', async ({ headers }) => {
      const r = await ask(headers, { ask: 'something that cannot be built' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const run = await buildRun('cannot be built');
      srv.release(run);
    });
    chatId = chat.id;
    card = await buildFailed('something that cannot be built', 'the failed card'); // built twice, both with fail.txt there
  } finally { fs.rmSync(path.join(srv.out, 'fail.txt'), { force: true }); }
  assert.ok(card.error, 'a line says why');
  const chat = await waitFor(async () => { const c = await chatOf(chatId); return c.messages.some((m) => /couldn't be built/.test(m.text || '')) ? c : null; }, { what: 'the chat to say it' });
  assert.match(chat.messages.at(-1).text, /Broken/);
  // Its message offers Try again (#2249): one button, which builds it anew with the same ask, before the Chief's turn.
  const failed = chat.messages.at(-1);
  assert.deepEqual([failed.choices, failed.app], [['Try again'], { slug: '', retry: card.id }]);
  assert.equal((await srv.asChief(`/app-builds/${card.id}/again`, { method: 'POST' })).status, 403, "the Chief's way is build_app again, in the owner's turn");
  await turn('Try again', async ({ run }) => {
    assert.match(run.stdin, /botdot started building it again with the same ask and answers/);
    srv.release(await buildRun('cannot be built', 'the build again'));
  }, { id: chatId });
  await waitFor(async () => (await building()).find((c) => c.id === card.id && c.state === 'failed'), { what: 'the build to fail again' });
  // And from its card on the Board: the owner's own route.
  srv.hold();
  try {
    const again = await srv.api(`/app-builds/${card.id}/again`, { method: 'POST' });
    assert.deepEqual([again.status, again.data.state], [200, 'building']);
    assert.equal((await srv.api(`/app-builds/${card.id}/again`, { method: 'POST' })).status, 409, 'not while it is being built');
    assert.equal((await building()).find((c) => c.id === card.id).state, 'building');
    srv.release(await buildRun('cannot be built', 'the build from the card'));
  } finally { srv.unhold(); }
  await waitFor(async () => (await building()).find((c) => c.id === card.id && c.state === 'failed'), { what: 'the build to fail once more' });
  assert.equal((await srv.api('/app-builds/gone0000/again', { method: 'POST' })).status, 404);
  assert.equal((await srv.api(`/app-builds/${card.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await building()).some((c) => c.id === card.id), false);
  assert.equal((await srv.asChief(`/app-builds/${card.id}`, { method: 'DELETE' })).status, 403, 'only the owner dismisses');
});

test('the owner stops a build that is going: its run ends and its card is gone', async () => {
  questions({ title: 'Slow one', questions: [] });
  // Hold the build's run on its own: turn() lifts the general hold when the Chief's turn ends (#2237), and a build run that
  // is not held finishes by itself, fails ("did not finish") and says so in the chat before the owner's Stop reaches it.
  // The fake's name for the run called "🧭 Chief of Staff · app" (fixtures/fake-claude.js `who`): hold-<name> holds that run alone.
  const holdApp = path.join(srv.out, 'hold-ChiefofStaffapp');
  fs.writeFileSync(holdApp, '');
  try {
    const { chat } = await turn('Build me a slow app', async ({ headers }) => {
      await ask(headers, { ask: 'a slow app for stopping' });
    });
    const run = await buildRun('a slow app for stopping');
    const card = (await building()).find((c) => c.ask === 'a slow app for stopping');
    assert.ok(card);
    assert.equal(card.state, 'building', 'still at work when the owner stops it');
    assert.equal((await srv.api(`/app-builds/${card.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await building()).some((c) => c.id === card.id), false, 'gone at once');
    srv.release(run);
    // One run builds at a time: the next one starts only once the stopped run has ended and its end was handled. It ends
    // without publishing, so it fails and its card stays: it is dismissed below.
    questions({ title: 'Next one', questions: [] });
    await turn('Build me a next app', async ({ headers }) => { await ask(headers, { ask: 'a next app after the stop' }); });
    const next = await buildRun('a next app after the stop');
    const after = await chatOf(chat.id);
    assert.ok(!after.messages.some((m) => /couldn't be built/.test(m.text || '')), 'a build the owner stopped says nothing');
    srv.release(next);
    const over = await waitFor(async () => (await building()).find((c) => c.ask === 'a next app after the stop' && c.state === 'failed'), { what: 'the next run to end' });
    assert.equal((await srv.api(`/app-builds/${over.id}`, { method: 'DELETE' })).status, 200);
  } finally { fs.rmSync(holdApp, { force: true }); }
});

test('a change by chat is a new version of the app and its saved data stays; the run is handed the data', async (t) => {
  // The app of the first test is on the Board as shopping-list, with the data its owner saved.
  const mine = (await srv.api('/dashboard')).data.tiles.find((x) => x.kind === 'page' && x.page?.slug === 'shopping-list');
  assert.ok(mine, 'the app of an earlier test');
  const bot = 'chief';
  assert.equal((await srv.api(`/bots/${bot}/pages/shopping-list/data`, { method: 'PUT', body: { data: { items: ['milk', 'eggs'] } } })).status, 200);
  const before = (await srv.api(`/bots/${bot}/pages/shopping-list/data`)).data;
  let rec;
  const { chat } = await turn('Add a button to clear the done ones in my shopping list', async ({ headers }) => {
    assert.equal((await ask(headers, { app: 'No such app', change: 'x' }, '/app-builds/changes')).status, 404);
    assert.equal((await ask(headers, { app: 'shopping-list', change: '' }, '/app-builds/changes')).status, 400);
    const r = await ask(headers, { app: 'Shopping list', change: 'add a button to clear the bought items' }, '/app-builds/changes'); // by its title, as the Chief often names it
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.note, /new version/);
    assert.equal((await ask(headers, { app: 'shopping-list', change: 'again' }, '/app-builds/changes')).status, 409, 'one change at a time');
    rec = await buildRun('clear the bought items', 'the change run');
    assert.match(rec.stdin, /<app-data>[\s\S]*milk[\s\S]*eggs[\s\S]*<\/app-data>/, 'the run is told what is saved');
    assert.match(rec.stdin, /clear the bought items/);
    const { rpc } = await tools(t, rec);
    assert.match(await rpc.text('list_app_files'), /app\.js/, 'the folder holds the app as it is');
    assert.match(await rpc.text('read_app_file', { path: 'app.js' }), /botdot\.save/);
    await rpc.text('write_app_file', { path: 'app.js', content: `${GOOD['app.js']}function clearBought() { items = []; botdot.save({ items }); draw(); }\n` });
    assert.match(await rpc.text('try_app'), /^It holds together/);
    assert.match(await rpc.text('publish_app'), /Published version 2 of "Shopping list"/);
    srv.reply('Added a Clear bought button (version 2). Your list is kept.');
    srv.release(rec);
  });
  const view = (await srv.api('/bots/chief/pages/shopping-list?view=1')).data;
  assert.equal(view.interactive.current, 2, 'a new version');
  assert.deepEqual(view.interactive.versions.map((v) => v.n).sort(), [1, 2], 'the first is kept');
  const after = (await srv.api(`/bots/${bot}/pages/shopping-list/data`)).data;
  assert.deepEqual(after.data, { items: ['milk', 'eggs'] }, 'what was saved is still there');
  assert.equal(after.rev, before.rev);
  assert.equal((await srv.api('/dashboard')).data.tiles.filter((x) => x.page?.slug === 'shopping-list').length, 1, 'still one tile');
  const said = await waitFor(async () => { const c = await chatOf(chat.id); return c.messages.find((m) => m.app?.slug === 'shopping-list'); }, { what: 'the Chief to say it is done' });
  assert.match(said.text, /Clear bought/);
});

test('a new app of a title that is taken is a page of its own, one publish puts it once, and a run that ends in an error after it published still gave the app', async (t) => {
  questions({ title: 'Shopping list', questions: [] });
  fs.writeFileSync(path.join(srv.out, 'fail.txt'), 'overloaded');
  let rec;
  const mine = async () => (await building()).filter((c) => c.ask === 'a second shopping list, for the cabin');
  try {
    await turn('Build me another shopping list', async ({ headers }) => {
      assert.equal((await ask(headers, { ask: 'a second shopping list, for the cabin' })).data.state, 'building');
      rec = await buildRun('second shopping list');
      const { rpc } = await tools(t, rec);
      for (const [path_, content] of Object.entries(GOOD)) await rpc.text('write_app_file', { path: path_, content });
      assert.match(await rpc.text('try_app'), /^It holds together/);
      const both = await Promise.allSettled([rpc.text('publish_app'), rpc.text('publish_app')]);
      assert.equal(both.filter((x) => x.status === 'fulfilled' && /^Published/.test(x.value)).length, 1, 'one of two calls at once publishes');
      srv.release(rec);
    });
    await waitFor(async () => (await mine()).length === 0 || null, { what: 'the Building card to go' }); // it ended in the error: fail.txt is still there
  } finally { fs.rmSync(path.join(srv.out, 'fail.txt'), { force: true }); }
  const tiles = (await srv.api('/dashboard')).data.tiles.filter((x) => x.kind === 'page');
  assert.deepEqual(tiles.map((x) => x.page.slug).filter((x) => /^shopping-list/.test(x)).sort(), ['shopping-list', 'shopping-list-2'], 'the first app is not touched');
  assert.equal((await srv.api('/bots/chief/pages/shopping-list-2?view=1')).data.interactive.current, 1, 'a first version, not a second of the old one');
  assert.equal((await srv.api('/bots/chief/pages/shopping-list?view=1')).data.interactive.current, 2);
  assert.deepEqual(await mine(), [], 'it published: no card, and no failed one either');
});
