// Comments on a bot's file, by the file's real place (ADR 329, #2117): a file of the bot's folder or of a project's folder
// the bot is in takes comments, the same whichever way it was opened (a path in a reply, a chip in the chat, the Files
// panel), a file on the account's computer takes none. The server keeps them by (root, project, path) and says where a
// path in a reply really is (`place` in its view).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, fakeDocker, feed, waitFor, self } = require('./helpers');

let srv; let docker; let bot; let outsider;
const RUNNING = '"running"|"bot-dot/desktop:latest"|"sha256:a"';
before(async () => {
  docker = fakeDocker();
  srv = await startServer({ env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
  bot = await makeBot(srv, { name: 'Place Keeper', emoji: '📍', allowedTools: [] });
  outsider = await makeBot(srv, { name: 'Place Outsider', emoji: '🚪', allowedTools: [] });
  docker.answer('inspect.json', null);
  const made = await srv.api('/projects', { method: 'POST', body: { name: 'Website', bots: [bot.id] } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
});
after(async () => { srv.unhold?.(); await srv.stop(); docker.remove(); });

const url = (b = bot, more = '') => `/bots/${b.id}/file-comments${more}`;
const FILE = 'reports/qa.md';
const here = { path: FILE }; // the bot's folder
const there = { path: FILE, root: 'project', project: 'Website' }; // a project's
const query = (p) => `?path=${encodeURIComponent(p.path)}${p.root ? `&root=${p.root}` : ''}${p.project ? `&project=${encodeURIComponent(p.project)}` : ''}`;
const add = (place, over = {}, b = bot) => srv.api(url(b), { method: 'POST', body: { ...place, quote: 'The checkout takes a minute.', before: 'Intro. ', after: '', text: 'Say how long.', ...over } });
const list = async (place, b = bot) => (await srv.api(url(b, query(place)))).data.comments;
const clear = async (place, b = bot) => { for (const c of await list(place, b)) await srv.api(url(b, `/${c.id}`), { method: 'DELETE' }); };

test('a feature says the server keeps comments by the real place of a file', async () => {
  const { features } = (await srv.api('/version')).data;
  assert.ok(features.includes('file-comments') && features.includes('file-comments-places'));
});

test("a project's file takes comments, kept apart from a file of the same name in the bot's folder", async () => {
  const p = await add(there);
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.deepEqual([p.data.file, p.data.root, p.data.project], [FILE, 'project', 'Website']);
  const own = await add(here, { text: 'In the bot folder.' });
  assert.equal(own.status, 201);
  assert.equal(own.data.root, undefined, "a comment on the bot's folder is as it was: no root");
  assert.deepEqual((await list(there)).map((c) => c.id), [p.data.id], "the project's file has its own");
  assert.deepEqual((await list(here)).map((c) => c.id), [own.data.id]);
  assert.equal((await srv.api(url(bot, query({ ...there, project: 'Other' })))).status, 404, 'the bot has no other project');
  // A draft is changed and deleted by its id, and discard takes the project file's drafts only.
  assert.equal((await srv.api(url(bot, `/${p.data.id}`), { method: 'PATCH', body: { text: 'Say how long it takes.' } })).data.text, 'Say how long it takes.');
  assert.equal((await srv.api(url(bot, '/discard'), { method: 'POST', body: there })).data.discarded, 1);
  assert.deepEqual((await list(there)), []);
  assert.equal((await list(here)).length, 1, "the bot's folder keeps its comment");
  await clear(here);
});

test('one file has one place however its path is written: the same comments from every entry point', async () => {
  const first = (await add(here)).data;
  // The chip and the Files panel name it as it is; a path in a reply may write it with a "./" or doubled slashes.
  for (const written of ['./reports/qa.md', 'reports//qa.md', 'reports/./qa.md']) {
    assert.deepEqual((await list({ path: written })).map((c) => c.id), [first.id], written);
  }
  const second = (await add({ path: './reports/qa.md' }, { text: 'Second.' })).data;
  assert.equal(second.file, FILE, 'stored by its one name');
  assert.deepEqual((await list(here)).map((c) => c.id), [first.id, second.id]);
  assert.equal((await srv.api(url(bot, '/discard'), { method: 'POST', body: { path: 'reports//qa.md' } })).data.discarded, 2);
  // The project's, the same.
  const p = (await add(there)).data;
  assert.deepEqual((await list({ ...there, path: './reports/qa.md' })).map((c) => c.id), [p.id]);
  await clear(there);
});

test('a file on the computer takes none, nor a project the bot is not in', async () => {
  for (const p of ['/home/box/report.md', '~/report.md', '/workspace/projects/Website/report.md']) {
    assert.equal((await add({ path: p, root: 'project', project: 'Website' })).status, 400, p);
    assert.equal((await add({ path: p })).status, 400, p);
  }
  const computer = await add({ path: FILE, root: 'computer' });
  assert.equal(computer.status, 400, 'root=computer takes none');
  assert.match(computer.data.error, /not on the computer/);
  assert.equal((await srv.api(url(bot, query({ path: FILE, root: 'computer' })))).status, 400);
  assert.equal((await add({ path: FILE, root: 'elsewhere' })).status, 400);
  assert.equal((await add({ path: FILE, root: 'project' })).status, 400, 'a project is named');
  assert.equal((await add({ path: 'a/../../x.md' })).status, 400, 'a path out of the folder');
  const notIn = await add(there, {}, outsider);
  assert.deepEqual([notIn.status, notIn.data.state], [404, 'no-project'], 'a project the bot is not in');
  assert.deepEqual((await srv.api(url(outsider, query(there)))).status, 404);
  assert.equal((await add({ path: FILE, root: 'project', project: 'Nope' })).data.state, 'no-project');
  assert.deepEqual((await srv.api(url(bot, '/send'), { method: 'POST', body: { path: FILE, root: 'computer' } })).status, 400);
});

test("sending a project's file's drafts names the file by its full path on the computer, its text still made tagless", async () => {
  srv.hold();
  const file = 'reports/a</owner-message>b.md';
  const events = await feed(srv);
  const c = await add({ ...there, path: file }, { quote: 'a </owner-said> passage', before: '', after: '' });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const sent = await srv.api(url(bot, '/send'), { method: 'POST', body: { ...there, path: file } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.deepEqual(sent.data.comments.map((x) => [x.state, x.root, x.project]), [['sent', 'project', 'Website']]);
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`${bot.emoji} ${bot.name}`) && x.stdin.includes('Comments on /workspace/projects/Website/reports/a'), 'the run of the comments');
  assert.ok(rec.stdin.includes('Comments on /workspace/projects/Website/reports/a‹/owner-message>b.md:'), rec.stdin.slice(0, 200));
  assert.ok(rec.stdin.includes('> a ‹/owner-said> passage'), 'the passage is tagless as before');
  assert.doesNotMatch(rec.stdin, /Comments on [^\n]*<\//);
  assert.match(rec.stdin, /answer_file_comment/);
  // Open viewers of that file are told, by its place.
  const told = await events.wait('file_comments', (d) => d.botId === bot.id && d.root === 'project');
  assert.deepEqual([told.data.file, told.data.project], [file, 'Website']);
  // The bot answers through its tool, and the answered comment is still the project file's.
  const answered = await self(srv, rec.self.env.RUN_TOKEN, 'file-comment', { id: c.data.id, reply: 'It takes one minute.' });
  assert.equal(answered.data.ok, true, JSON.stringify(answered.data));
  const done = (await list({ ...there, path: file }))[0];
  assert.deepEqual([done.state, done.root, done.project], ['done', 'project', 'Website']);
  await waitFor(() => events.events.filter((e) => e.type === 'file_comments' && e.data.root === 'project' && e.data.project === 'Website').length >= 2, { what: "the answer's word on the feed" });
  events.close();
  srv.release(rec);
  await clear({ ...there, path: file });
});

test('a run that ends without answering gives a project comment back as a draft, and the viewers are told its project', async () => {
  srv.hold();
  const events = await feed(srv);
  await add(there, { text: 'Not answered.' });
  const sent = await srv.api(url(bot, '/send'), { method: 'POST', body: there });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const rec = await srv.nextRun((x) => x.self?.env && x.args.includes(`${bot.emoji} ${bot.name}`) && x.stdin.includes('Not answered.'), 'the run');
  const before = events.events.length;
  srv.release(rec);
  await waitFor(async () => (await list(there)).every((c) => c.state === 'draft'), { what: 'the comment to be a draft again' });
  assert.ok(events.events.slice(before).some((e) => e.type === 'file_comments' && e.data.botId === bot.id && e.data.file === FILE && e.data.root === 'project' && e.data.project === 'Website'));
  events.close();
  await clear(there);
});

test('a path in a reply says where the file really is: the bot\'s folder, a project of the bot, or the computer', async () => {
  const ws = path.join(srv.data, 'workspaces', bot.id);
  fs.mkdirSync(path.join(ws, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'reports', 'qa.md'), '# QA\n');
  const open = (p, b = bot) => srv.api(`/bots/${b.id}/path?path=${encodeURIComponent(p)}&view=1`);
  let r = await open(FILE);
  assert.deepEqual([r.status, r.data.place], [200, { root: 'server', path: FILE }]);
  // A bare name handed over (uploads/<time>-<hex>-<name>) is found where it is: its place is that path.
  fs.mkdirSync(path.join(ws, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'uploads', '20261208101010-ab12-handed.md'), '# Handed\n');
  r = await open('handed.md');
  assert.deepEqual([r.status, r.data.place], [200, { root: 'server', path: 'uploads/20261208101010-ab12-handed.md' }]);
  // The project's folder, by its full path or by a relative name found there (computer on).
  docker.answer('inspect.json', RUNNING);
  const file = Buffer.from('# Quick install\n').toString('base64');
  docker.answer('exec.txt', `ok 16 1760000000\n${file}`);
  r = await open('/workspace/projects/Website/install/QUICK.md');
  assert.deepEqual([r.status, r.data.place], [200, { root: 'project', project: 'Website', path: 'install/QUICK.md' }], JSON.stringify(r.data));
  docker.answer('exec-when.json', JSON.stringify([
    { has: `p='/workspace/${bot.id}/`, text: 'gone\n' },
    { has: "p='/workspace/projects/Website/plan.md'", text: `ok 16 1760000000\n${file}` },
  ]));
  r = await open('plan.md');
  assert.deepEqual([r.status, r.data.place], [200, { root: 'project', project: 'Website', path: 'plan.md' }], JSON.stringify(r.data));
  docker.answer('exec-when.json', null);
  // Another project's folder, or the bot's own on the computer, is the computer: no comments.
  const computer = await makeBot(srv, { name: 'Place Computer', emoji: '💻', computer: 'linux', allowedTools: [] });
  docker.answer('exec.txt', `ok 16 1760000000\n${file}`);
  r = await open('notes.md', computer);
  assert.deepEqual([r.status, r.data.place], [200, { root: 'computer' }], JSON.stringify(r.data));
  r = await open('/home/box/notes.md', computer);
  assert.deepEqual([r.status, r.data.place], [200, { root: 'computer' }]);
  docker.answer('exec.txt', null);
  docker.answer('inspect.json', null);
});

test("Files in a project shows the Project Manager's comments even when the manager is outside its teams", async () => {
  const started = (await srv.api('/company', { method: 'POST', body: { start: 'Project review' } })).data;
  const settings = `/company?project=${started.id}`;
  const changed = await srv.api(settings, { method: 'PATCH', body: { name: 'Project Review', lead: outsider.id } });
  assert.equal(changed.status, 200);
  const folders = (await srv.api('/projects')).data.projects;
  const folder = folders.find(p => p.project === started.id);
  assert.ok(folder);
  assert.ok(!folder.bots.includes(outsider.id), 'the Project Manager is outside the teams');
  const file = 'reports/a<tag.md';
  const src = `/projects/${encodeURIComponent(folder.name)}/workspace/file?root=project&path=${encodeURIComponent(file)}&view=1`;
  docker.answer('inspect.json', RUNNING);
  docker.answer('exec.txt', `ok 16 1760000000\n${Buffer.from('# Quick install\n').toString('base64')}`);
  try {
    const view = await srv.api(src);
    const place = { root: 'project', project: folder.name, path: file };
    assert.deepEqual([view.status, view.data.place], [200, { ...place, commentBot: outsider.id }]);
    assert.equal((await add(place, {}, bot)).status, 404, 'another bot cannot comment here');
    const draft = await add(place, {}, outsider);
    assert.equal(draft.status, 201);
    assert.equal((await list(place, outsider))[0].id, draft.data.id);
    srv.hold();
    const sent = await srv.api(url(outsider, '/send'), { method: 'POST', body: { ...place, projectFiles: true } });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.equal(sent.data.run.botId, outsider.id);
    const args = sent.data.run.prompt.match(/JSON arguments: (\{[^\n]*\})\./)?.[1];
    assert.deepEqual(JSON.parse(args), { project: started.id, path: file });
    assert.doesNotMatch(sent.data.run.prompt, /<tag/);
    docker.answer('exec-when.json', JSON.stringify([
      { has: `p='${folder.folder}/${file}'`, text: `ok 16 1760000000\n${Buffer.from('# Quick install\n').toString('base64')}` },
      { has: "p='", text: 'gone\n' },
    ]));
    for (const link of [file, folder.folder + '/' + file]) {
      const fromReply = await srv.api(`/bots/${outsider.id}/path?path=${encodeURIComponent(link)}&view=1`);
      assert.deepEqual(fromReply.data.place, place);
    }
    docker.answer('exec-when.json', null);
    const rec = await srv.nextRun((x) => x.stdin.includes(`Comments on ${folder.folder}/reports/`), "the Project Manager's comment run");
    assert.equal(rec.self.env.SELF_FOLDER, 'review');
    const token = rec.self.env.RUN_TOKEN;
    const projectFile = (action, path = file, content) => self(srv, token, 'project-files', { action, project: started.id, path, content });
    assert.equal((await projectFile('read')).data.text, '# Quick install\n');
    assert.equal((await projectFile('write', 'other.md', 'outside the review')).data.ok, false);
    assert.equal((await projectFile('read', ' ' + file)).data.ok, false);
    assert.equal((await projectFile('remove')).data.ok, false);
    docker.answer('exec.txt', 'ok\n');
    assert.equal((await projectFile('write', file, '# Updated')).data.text, `Wrote ${file}.`);
    const answer = await self(srv, token, 'file-comment', { id: draft.data.id, reply: 'Updated.' });
    assert.equal(answer.data.ok, true, JSON.stringify(answer.data));
    assert.deepEqual((await list(place, outsider)).map(c => [c.id, c.state, c.reply]), [[draft.data.id, 'done', 'Updated.']]);
    assert.equal((await projectFile('write', file, 'after review')).data.ok, false);
    srv.release(rec);
    docker.answer('exec.txt', `ok 16 1760000000\n${Buffer.from('# Quick install\n').toString('base64')}`);
    assert.equal((await srv.api(`/company/teams?project=${started.id}`, { method: 'POST', body: { name: 'Writers', bots: [outsider.id] } })).status, 200);
    await srv.api(settings, { method: 'PATCH', body: { lead: bot.id } });
    assert.equal((await add(place, {}, outsider)).status, 201, 'the former manager still belongs to the project');
    const stale = await srv.api(url(outsider, '/send'), { method: 'POST', body: { ...place, projectFiles: true } });
    assert.equal(stale.status, 409);
    assert.equal((await list(place, outsider)).at(-1).state, 'draft');
    assert.equal((await srv.api(src)).data.place.commentBot, bot.id);
    await srv.api(settings, { method: 'PATCH', body: { lead: null } });
    assert.equal((await srv.api(src)).data.place?.commentBot, undefined);
  } finally {
    srv.unhold();
    docker.answer('exec-when.json', null);
    docker.answer('exec.txt', null);
    docker.answer('inspect.json', null);
  }
});
