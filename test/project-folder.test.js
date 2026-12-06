// A project's folder (#702, ADR 122): every project of the Projects place has a folder on the account's computer,
// /workspace/projects/<name>, shared by the bots of its teams. A bot on the computer works there with its own tools; a
// bot without it reaches it over botdot with the project file tools. The owner opens it in Files from the project's
// settings, and deleting the project keeps the folder or deletes it with what it holds.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { startServer, makeBot, writeData, heldRun, self, fakeDocker, waitFor } = require('./helpers');
const tar = require('../lib/tar-lite');
const { rpcClient } = require('./memory-helpers');

let srv; let docker; let coder; let writer; let pid;
const RUNNING = '"running"|"bot-dot/desktop:latest"|"sha256:a"';
before(async () => {
  docker = fakeDocker();
  srv = await startServer({ env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
  coder = await makeBot(srv, { name: 'Folder Coder', emoji: '💻', computer: 'linux' });
  writer = await makeBot(srv, { name: 'Folder Writer', emoji: '✍️' });
  docker.answer('inspect.json', null); // the computer is off: the folder waits for its first use
  const r = await srv.api('/company', { method: 'POST', body: { start: 'Fernhill/Shop' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  pid = r.data.id;
  const c = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...c, name: 'Fernhill', phase: 'running', startedAt: new Date().toISOString(), teams: [{ id: 't1', name: 'Site', bots: [coder.id, writer.id], lead: coder.id }] });
});
after(async () => { srv.unhold(); await srv.stop(); docker.remove(); });

const execs = () => docker.calls().filter((x) => x.args[0] === 'exec');

test('a project has a folder named as it was made, listed with the shared projects and holding every bot of its teams', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('project-folder'));
  const c = (await srv.api('/company')).data.company;
  assert.deepEqual(c.folder, { name: 'Fernhill Shop', path: '/workspace/projects/Fernhill Shop' }, 'a / is no part of a folder name');
  const listed = (await srv.api('/projects')).data.projects.find((p) => p.project === pid);
  assert.deepEqual([listed.name, listed.bots], ['Fernhill Shop', [coder.id, writer.id]], 'its bots are its teams’, whichever computer');
  // Its bots follow its teams, and are changed there.
  let r = await srv.api(`/projects/${encodeURIComponent('Fernhill Shop')}`, { method: 'PUT', body: { bots: [coder.id] } });
  assert.deepEqual([r.status, r.data.state], [409, 'linked']);
  r = await srv.api(`/projects/${encodeURIComponent('Fernhill Shop')}`, { method: 'DELETE' });
  assert.deepEqual([r.status, r.data.state], [409, 'linked']);
  // A new project of the same name gets a folder of its own.
  r = await srv.api('/company', { method: 'POST', body: { start: 'Fernhill Shop' } });
  assert.equal(r.data.folder.name, 'Fernhill Shop (2)');
  await srv.api(`/company?project=${r.data.id}`, { method: 'DELETE' });
});

test('a bot on the computer is told the folder on its computer, and so is one made without it', async () => {
  let { rec } = await heldRun(srv, coder, 'Where are the files?');
  assert.match(rec.system, /Project folder, shared by its bots: "\/workspace\/projects\/Fernhill Shop" on your computer\./);
  assert.equal(rec.self.env.SELF_FOLDER, '0');
  assert.match(rec.system, /Save each draft, text or other piece of work for the project there as a file as you make it, and name that file when you say it is written, ready or waiting for review: never say so of work that has no file there\./, 'no work said ready without its file');
  assert.doesNotMatch(rec.system, /Shared projects:/, 'said once, in the team note');
  srv.release(rec);
  // Every bot has the computer (ADR 192): the same folder, on its computer.
  ({ rec } = await heldRun(srv, writer, 'Where are the files?'));
  assert.match(rec.system, /Project folder, shared by its bots: "\/workspace\/projects\/Fernhill Shop" on your computer\./);
  assert.equal(rec.self.env.SELF_FOLDER, '0');
  srv.release(rec);
});

test("a bot without the computer lists, reads, writes, copies and deletes in the folder, on the account's computer", async () => {
  docker.answer('inspect.json', RUNNING);
  const { rec, token } = await heldRun(srv, writer, 'Write the plan');
  const lastScript = () => execs().at(-1).args.join(' ');
  const onSeat = () => assert.ok(execs().at(-1).args.includes('botdot.account.computer'), 'on the account’s computer');

  docker.answer('exec.txt', 'ok 2\nd/1/1760000000.0/docs\0f/5/1760000000.0/plan.md\0');
  let r = (await self(srv, token, 'project-files', { action: 'list' })).data;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.text, 'docs/ (1 items)\nplan.md (5 bytes)');
  assert.match(lastScript(), /mkdir -p -- '\/workspace\/projects\/Fernhill Shop'/, 'the folder is made first');
  onSeat();

  docker.answer('exec.txt', `ok 5 1760000000\n${Buffer.from('hello').toString('base64')}`);
  r = (await self(srv, token, 'project-files', { action: 'read', path: 'plan.md' })).data;
  assert.equal(r.text, 'hello');
  assert.match(lastScript(), /'\/workspace\/projects\/Fernhill Shop\/plan\.md'/);

  docker.answer('exec.txt', 'ok\n');
  r = (await self(srv, token, 'project-files', { action: 'write', path: 'docs/plan.md', content: '# Plan' })).data;
  assert.equal(r.text, 'Wrote docs/plan.md.');
  assert.match(lastScript(), /\.botdot-write/);
  r = (await self(srv, token, 'project-files', { action: 'write', path: '../escape.md', content: 'x' })).data;
  assert.equal(r.ok, false, 'never outside the folder');

  // From its workspace on botdot into the folder, and back.
  const ws = path.join(srv.data, 'workspaces', writer.id);
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, 'logo.png'), Buffer.from([137, 80, 78, 71]));
  docker.answer('exec.txt', 'ok logo.png\n');
  r = (await self(srv, token, 'project-files', { action: 'copy-in', from: 'logo.png', into: 'docs' })).data;
  assert.equal(r.text, "Copied to docs/logo.png in the project's folder.", JSON.stringify(r));
  docker.answer('exec.txt', `ok\n${tar.pack([{ name: 'report.pdf', type: 'file', data: Buffer.from('%PDF'), mtimeMs: Date.now() }]).toString('base64')}`);
  r = (await self(srv, token, 'project-files', { action: 'copy-out', path: 'report.pdf' })).data;
  assert.equal(r.text, 'Copied to report.pdf in your workspace.', JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(ws, 'report.pdf'), 'utf8'), '%PDF');

  docker.answer('exec.txt', 'ok\n');
  r = (await self(srv, token, 'project-files', { action: 'remove', path: 'docs/plan.md' })).data;
  assert.equal(r.text, 'Deleted docs/plan.md.');
  r = (await self(srv, token, 'project-files', { action: 'remove', path: '' })).data;
  assert.equal(r.ok, false, 'the folder itself stays');
  srv.release(rec);
  docker.answer('exec.txt', null);
});

test("the owner's Files opens the folder alone, starting nothing new for it while the computer runs", async () => {
  docker.answer('inspect.json', RUNNING);
  docker.answer('exec.txt', 'ok 1\nf/3/1760000000.0/index.html\0');
  const at = `/projects/${encodeURIComponent('Fernhill Shop')}/workspace`;
  let r = await srv.api(`${at}?root=project&project=${encodeURIComponent('Fernhill Shop')}&path=`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entries.map((e) => e.name), ['index.html']);
  docker.answer('exec.txt', 'ok css\n');
  r = await srv.api(`${at}/folder?root=project`, { method: 'POST', body: { path: '', name: 'css' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await srv.api(`${at}?root=project&path=`, { method: 'DELETE' })).status, 403, 'the folder itself stays');
  assert.equal((await srv.asChief(`${at}?root=project&path=`)).status, 403, "the owner's alone");
  assert.equal((await srv.api('/projects/nope/workspace?path=')).status, 404);
  docker.answer('exec.txt', null);
});

test("a path in a team bot's reply opens the file in its project's folder, relative or in full", async () => {
  docker.answer('inspect.json', RUNNING);
  const file = Buffer.from('# Quick install\n').toString('base64');
  docker.answer('exec.txt', `ok 16 1760000000\n${file}`);
  const open = (bot, p) => srv.api(`/bots/${bot.id}/path?path=${encodeURIComponent(p)}&view=1`);
  const script = () => execs().at(-1).args.at(-1);
  // In full: the project's folder on the account's computer, read from botdot's own seat.
  let r = await open(writer, '/workspace/projects/Fernhill Shop/install-docs/QUICK-INSTALL.md');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.text, '# Quick install\n');
  assert.ok(execs().at(-1).args.includes('botdot.account.computer'), "from botdot's own seat");
  assert.match(script(), /'\/workspace\/projects\/Fernhill Shop'\/\*\)/, 'inside the project folder only');
  // A bot on the computer: its own folder there is looked in first.
  r = await open(coder, 'notes.md');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(script(), new RegExp(`p='/workspace/${coder.id}/notes\\.md'`));
  // Nowhere: gone, and a path of another project or out of the folder stays refused.
  docker.answer('exec.txt', 'gone\n');
  r = await open(writer, 'install-docs/NOPE.md');
  assert.deepEqual([r.status, r.data.state], [404, 'gone']);
  r = await open(writer, '/workspace/projects/Other/x.md');
  assert.equal(r.status, 404, "another project's folder is not the bot's");
  assert.equal((await open(writer, 'install-docs/../../x.md')).status, 403);
  docker.answer('exec.txt', null);
});

test("a relative path of a bot outside the project is looked for in the other projects' folders while the computer runs", async () => {
  docker.answer('inspect.json', RUNNING);
  const outsider = await makeBot(srv, { name: 'Folder Outsider', emoji: '👀' });
  const open = () => srv.api(`/bots/${outsider.id}/path?path=${encodeURIComponent('mail-proposal.md')}&view=1`);
  const last = () => execs().at(-1).args.at(-1);
  // A teammate wrote it in the project's folder and the bot names it as it reads it: nothing in its own folder, so the
  // owner opens it from the project's.
  docker.answer('exec-when.json', JSON.stringify([
    { has: `p='/workspace/${outsider.id}/`, text: 'gone\n' },
    { has: "p='/workspace/projects/Fernhill Shop/mail-proposal.md'", text: `ok 16 1760000000\n${Buffer.from('# Mail proposal\n').toString('base64')}` },
  ]));
  let r = await open();
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.text, '# Mail proposal\n');
  assert.match(last(), /p='\/workspace\/projects\/Fernhill Shop\/mail-proposal\.md'/, "from the project's folder");
  // Nowhere: gone. A folder of that name or a link out is skipped, not refused: it holds nothing of the bot's.
  for (const answer of ['gone\n', 'outside\n', 'not-file\n']) {
    docker.answer('exec-when.json', JSON.stringify([
      { has: `p='/workspace/${outsider.id}/`, text: 'gone\n' },
      { has: "p='/workspace/projects/", text: answer },
    ]));
    r = await open();
    assert.deepEqual([r.status, r.data.state], [404, 'gone'], answer);
  }
  docker.answer('exec-when.json', null);
  // The computer is off: nothing is started for a path that may not even be there.
  docker.answer('inspect.json', null);
  const before = docker.calls().length;
  r = await open();
  assert.deepEqual([r.status, r.data.state], [404, 'gone']);
  assert.ok(docker.calls().slice(before).every((c) => c.args[0] === 'inspect'), 'only looked at, never started');
  docker.answer('exec.txt', null);
});

test("a card's build reads its own project's folder, read-only, and no other project's", async (t) => {
  docker.answer('inspect.json', RUNNING);
  const other = (await srv.api('/company', { method: 'POST', body: { start: 'Elm Street' } })).data.id;
  const build = async (project) => {
    fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'Site done', questions: [], reads: 'own' }));
    srv.hold();
    const r = await srv.api(`/company/cards?project=${project}`, { method: 'POST', body: { ask: 'How far is the website?' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const run = await srv.nextRun((x) => x.args.includes('🧭 Chief of Staff · card'), 'the build');
    const allowed = run.args.slice(run.args.indexOf('--allowedTools') + 1);
    assert.deepEqual(allowed.filter((a) => a.startsWith('mcp__botdot__')), ['mcp__botdot__list_project_files', 'mcp__botdot__read_project_file'], 'the folder, nothing else of botdot');
    const env = JSON.parse(fs.readFileSync(run.args[run.args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.botdot.env;
    return { run, env };
  };

  let { run, env } = await build(pid);
  const tools = rpcClient(t, 'mcp-server.js', { ...env, BOT_DOT_URL: srv.base });
  const listed = (await tools.request('tools/list')).tools.map((x) => x.name);
  assert.deepEqual(listed, ['list_project_files', 'read_project_file'], 'no tool that writes, and none that names a project');
  docker.answer('exec.txt', 'ok 1\nf/5/1760000000.0/plan.md\0');
  assert.equal(await tools.text('list_project_files'), 'plan.md (5 bytes)');
  assert.match(execs().at(-1).args.join(' '), /'\/workspace\/projects\/Fernhill Shop'/);
  docker.answer('exec.txt', `ok 5 1760000000\n${Buffer.from('# Web\n').toString('base64')}`);
  assert.equal(await tools.text('read_project_file', { path: 'plan.md' }), '# Web\n');
  assert.match((await tools.call('read_project_file', { path: '../Elm Street/x.md' })).content[0].text, /^Error:/, 'never outside the folder');
  assert.equal((await srv.asChief('/company/card-files?action=list')).status, 403, "the Chief's key alone reads no folder");
  assert.equal((await srv.asChief(`/company/card-files?project=${other}`, { headers: { 'X-Card-Key': 'nope' } })).status, 403);
  srv.unhold();
  srv.release(run);
  await waitFor(async () => ((await srv.api(`/company?project=${pid}`)).data.company.cards.at(-1).state !== 'building' ? true : null), { what: 'the build ended' });
  assert.match((await tools.call('list_project_files')).content[0].text, /run has ended/, 'its key ends with its run');

  // The other project's build reads the other project's folder, whatever it is asked.
  ({ run, env } = await build(other));
  const theirs = rpcClient(t, 'mcp-server.js', { ...env, BOT_DOT_URL: srv.base });
  docker.answer('exec.txt', 'ok 0\n');
  await theirs.text('list_project_files');
  assert.match(execs().at(-1).args.join(' '), /'\/workspace\/projects\/Elm Street'/);
  assert.doesNotMatch(execs().at(-1).args.join(' '), /Fernhill/);
  srv.unhold();
  srv.release(run);
  await srv.api(`/company?project=${other}`, { method: 'DELETE' });
  docker.answer('exec.txt', null);
});

test("deleting a project keeps its folder for its bots on the computer, or deletes it with what it holds", async () => {
  docker.answer('inspect.json', RUNNING);
  // Kept: a shared project of its own, with the bots of its teams on the computer.
  let r = await srv.api(`/company?project=${pid}`, { method: 'DELETE' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const kept = (await srv.api('/projects')).data.projects.find((p) => p.name === 'Fernhill Shop');
  assert.deepEqual([[...kept.bots].sort(), kept.project], [[coder.id, writer.id].sort(), undefined], 'both are on the computer (ADR 192)');

  // Deleted: with what it holds, on the computer.
  r = await srv.api('/company', { method: 'POST', body: { start: 'Oakwood' } });
  const id = r.data.id;
  assert.equal(r.data.folder.name, 'Oakwood');
  docker.answer('exec.txt', 'ok\n');
  r = await srv.api(`/company?project=${id}&folder=delete`, { method: 'DELETE' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(execs().at(-1).args.join(' '), /rm -rf/);
  assert.ok(!(await srv.api('/projects')).data.projects.some((p) => p.name === 'Oakwood'));
  docker.answer('exec.txt', null);
});

test("the board's Files tile lists the folder's newest files while the computer runs, and never starts it", async () => {
  assert.ok((await srv.api('/version')).data.features.includes('project-files'));
  writeData(path.join(srv.data, 'company.json'), { id: 'f1', name: 'Fernhill Shop', start: 'x', kind: 'idea', phase: 'running', startedAt: new Date().toISOString() });
  docker.answer('inspect.json', null);
  const before = execs().length;
  let r = await srv.api('/company/files');
  assert.deepEqual([r.status, r.data], [200, { state: 'off', files: [] }]);
  assert.equal(execs().length, before, 'nothing run while it is off');
  assert.ok(!docker.calls().some((x) => x.args[0] === 'start' || x.args[0] === 'run'), 'the computer is not started');
  docker.answer('inspect.json', RUNNING);
  docker.answer('exec.txt', '1762412700.5/5120/hetzner-auction.md\0001762400000.0/90/infra/notes.md\0001762300000.0/1/../escape\0');
  r = await srv.api('/company/files');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { state: 'on', files: [
    { name: 'hetzner-auction.md', path: 'hetzner-auction.md', size: 5120, at: 1762412700500 },
    { name: 'notes.md', path: 'infra/notes.md', size: 90, at: 1762400000000 },
  ] });
  const script = execs().at(-1).args.join(' ');
  assert.match(script, /\/workspace\/projects\/Fernhill Shop/);
  assert.match(script, /-name node_modules/);
  assert.equal((await srv.asChief('/company/files')).status, 403);
});
