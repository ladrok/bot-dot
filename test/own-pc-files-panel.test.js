// The owner's Files panel, a path a bot wrote and a job that starts on a file, for a bot on the owner's own PC (ADR 334,
// #2130): the bot's folder is listed, opened, uploaded to and deleted in on the PC through the connector's calls, and
// while the PC is away the answer says so and nothing is read from this machine. A project's folder is never on the PC:
// it is read and written on the account's computer (a fake docker), from the project's seat, for this bot as for any.
// A fake connector plays the PC, and a fake docker the account's computer; everything above them is the product's.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { startServer, makeBot, writeData, fakeDocker, waitFor, heldRun } = require('./helpers');
const { connector } = require('./own-pc-helpers');
const kit = require('../lib/own-pc-kit');

const HOST = 'hq.example';
const RUNNING = '"running"|"bot-dot/desktop:latest"|"sha256:a"';
const b64 = (b) => Buffer.from(b).toString('base64');
let srv;
let docker;
let link;
let bot;
const calls = [];
const pc = { out: '' }; // what the PC's shell answers next: the stdout of the script botdot has it run

// The PC: a command answers `pc.out`; a file put is kept. Every call is kept, to say what went where. It has the screen kit
// already: asked for it as it connects, botdot would else put it there and ask again every 5 seconds for as long as the file
// runs, and such a call is no test's own, but was counted as one in whichever test it came (#2569).
const asksForKit = (c) => c.op === 'run' && String(c.argv.at(-1)).includes('/opt/botdot/kit-version');
function answer(c) {
  calls.push(c);
  if (asksForKit(c)) return { exit: 0, stdout: b64(`version ${kit.versionOf()}\n`), stderr: '', timedOut: false, truncated: false };
  if (c.op === 'run') return { exit: 0, stdout: b64(pc.out), stderr: '', timedOut: false, truncated: false }; // on the wire, base64
  return { ok: true, done: true };
}
const scripts = () => calls.filter((c) => c.op === 'run' && c.argv.length > 3).map((c) => c.argv.at(-1));
const execs = () => docker.calls().filter((x) => x.args[0] === 'exec');
const call = (p, { method = 'GET', body, raw, headers = {}, bodyDelay = 0 } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, agent: false, headers: { Host: HOST, 'X-Bot-Dot': '1', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
    const bodySent = req.writableEnded;
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('error', reject);
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = JSON.parse(text); } catch { /* text */ } resolve({ status: res.statusCode, text, data, bodySent }); });
  });
  req.on('error', reject);
  const end = () => req.end(raw || (body ? JSON.stringify(body) : undefined));
  if (bodyDelay) { req.flushHeaders(); setTimeout(end, bodyDelay); } else end();
});

before(async () => {
  docker = fakeDocker();
  docker.answer('inspect.json', RUNNING);
  srv = await startServer({ env: { PATH: `${docker.bin}${path.delimiter}${process.env.PATH}` } });
  const made = await call('/api/settings/own-pc/line', { method: 'POST' });
  const code = /\/connect\/tester\/([A-Za-z0-9_-]{32})/.exec(made.data.line)[1];
  const key = (await call(`/connect/tester/${code}/trade`, { method: 'POST' })).text;
  link = await connector({ port: srv.port, key, headers: { Host: HOST }, hello: { calls: ['run', 'start', 'end', 'put', 'get'] }, answer });
  await waitFor(async () => (await srv.api('/settings/own-pc')).data.connected, { what: 'the PC to be connected' });
  bot = await makeBot(srv, { name: 'Pc Folder Coder', emoji: '🖥️', computer: 'linux' });
  const r = await srv.api('/settings/computer', { method: 'PUT', body: { place: 'own' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await srv.api(`/bots/${bot.id}`)).data.computer, 'own');
  await waitFor(() => calls.some(asksForKit), { what: 'the PC to be asked for its screen kit' }); // the last of what botdot asks by itself
  // A project of the Projects place whose team the bot is in: its folder is the account's computer's.
  const c = await srv.api('/company', { method: 'POST', body: { start: 'Fernhill/Shop' } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const cur = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...cur, name: 'Fernhill', phase: 'running', startedAt: new Date().toISOString(), teams: [{ id: 't1', name: 'Site', bots: [bot.id], lead: bot.id }] });
});
after(async () => { srv.unhold(); link?.ws?.close(); await srv.stop(); docker.remove(); });

const ws = (suffix) => `/bots/${bot.id}/workspace${suffix}`;
const PROJECT = encodeURIComponent('Fernhill Shop');

test("Files lists the bot's folder on the PC through the connector's calls, and reads nothing on this machine's computer", async () => {
  const before = { pc: calls.length, docker: execs().length };
  pc.out = 'ok 2\nd/1/1760000000.0/docs\0f/5/1760000000.0/notes.txt\0';
  const r = await srv.api(ws('?root=computer&path='));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entries.map((e) => e.name), ['docs', 'notes.txt']);
  const sent = calls.slice(before.pc).filter((c) => c.op === 'run');
  assert.ok(sent.length >= 1, 'the PC was asked');
  assert.ok(JSON.stringify(sent.at(-1).argv).includes(`/workspace/${bot.id}`), "in the bot's folder there");
  assert.equal(sent.at(-1).cwd, '/', 'the connector is told nothing of the folder: botdot-run enters it');
  assert.equal(execs().length, before.docker, "nothing ran on this machine's computer");
});

test('it opens a file there, shows its text, and counts what a delete takes', async () => {
  pc.out = `ok 11 1760000000\n${b64('hello there')}`;
  let r = await srv.api(ws('/file?root=computer&path=notes.txt&view=1'));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.text, 'hello there');
  assert.match(scripts().at(-1), new RegExp(`p='/workspace/${bot.id}/notes\\.txt'`));
  r = await call(`/api${ws('/file?root=computer&path=notes.txt')}`);
  assert.equal(r.text, 'hello there', 'and downloads it whole');
  pc.out = 'ok file 1 0 all';
  r = await srv.api(ws('/count?root=computer&path=notes.txt'));
  assert.deepEqual([r.status, r.data.files], [200, 1]);
});

test('it uploads to the PC as the bytes of one call, and deletes there', async () => {
  const before = calls.length;
  const ran = execs().length;
  pc.out = 'ok pic.png\n';
  const r = await call(`/api${ws('/upload?root=computer&path=docs')}`, { method: 'POST', raw: Buffer.from('PNGDATA'), headers: { 'X-File-Name': 'pic.png', 'Content-Type': 'application/octet-stream' } });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.data.name, r.data.path], ['pic.png', 'docs/pic.png']);
  const up = calls.slice(before).filter((c) => c.op === 'run').at(-1);
  assert.equal(Buffer.from(up.stdin, 'base64').toString(), 'PNGDATA', 'its bytes went to the PC');
  assert.match(up.argv.at(-1), new RegExp(`/workspace/${bot.id}`));

  pc.out = 'ok\n';
  const d = await srv.api(ws('?root=computer&path=docs/pic.png'), { method: 'DELETE' });
  assert.deepEqual([d.status, d.data.path], [200, 'docs/pic.png']);
  assert.match(scripts().at(-1), /rm -rf -- "\$t"/);
  assert.equal(execs().length, ran, "nothing of it touched this machine's computer");
});

test('a path a bot wrote is looked for in its folder on the PC', async () => {
  pc.out = `ok 5 1760000000\n${b64('draft')}`;
  const r = await srv.api(`/bots/${bot.id}/path?path=${encodeURIComponent(`/workspace/${bot.id}/draft.md`)}&view=1`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.text, 'draft');
  assert.deepEqual(r.data.place, { root: 'computer' });
});

test("its project's folder is read on the account's computer from the project's seat, never on the PC", async () => {
  const before = { pc: calls.length, docker: execs().length };
  docker.answer('exec.txt', 'ok 1\nf/3/1760000000.0/index.html\0');
  const r = await srv.api(ws(`?root=project&project=${PROJECT}&path=`));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entries.map((e) => e.name), ['index.html']);
  assert.equal(execs().length, before.docker + 1);
  assert.ok(execs().at(-1).args.includes('botdot.account.computer'), "on the account's computer");
  assert.match(execs().at(-1).args.at(-1), /\/workspace\/projects\/Fernhill Shop/);
  assert.equal(calls.slice(before.pc).filter((c) => c.op === 'run').length, 0, 'the PC was not asked');
  // An upload into it goes to the same place.
  docker.answer('exec.txt', 'ok logo.png\n');
  const up = await call(`/api${ws(`/upload?root=project&project=${PROJECT}&path=`)}`, { method: 'POST', raw: Buffer.from('x'), headers: { 'X-File-Name': 'logo.png', 'Content-Type': 'application/octet-stream' } });
  assert.equal(up.status, 201, up.text);
  assert.ok(execs().at(-1).args.includes('botdot.account.computer'));
  assert.equal(calls.slice(before.pc).filter((c) => c.op === 'run').length, 0, 'the PC still was not asked');
});

test("a copy between the bot's folder on the PC and its project's folder is refused, and one through botdot goes to each machine", async () => {
  const before = { pc: calls.length, docker: execs().length };
  const r = await srv.api(ws('/copy?root=computer'), { method: 'POST', body: { from: 'notes.txt', into: '', place: { root: 'project', project: 'Fernhill Shop' } } });
  assert.deepEqual([r.status, r.data.state], [400, 'refused'], JSON.stringify(r.data));
  assert.equal(calls.length, before.pc, 'the PC was not asked');
  assert.equal(execs().length, before.docker, 'nor the account\'s computer');
  // From botdot into the project: to the account's computer.
  const dir = path.join(srv.data, 'workspaces', bot.id);
  require('node:fs').mkdirSync(dir, { recursive: true });
  require('node:fs').writeFileSync(path.join(dir, 'a.txt'), 'a');
  docker.answer('exec.txt', 'ok a.txt\n');
  const c = await srv.api(ws(`/copy?root=server`), { method: 'POST', body: { from: 'a.txt', into: '', place: { root: 'project', project: 'Fernhill Shop' } } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.ok(execs().at(-1).args.includes('botdot.account.computer'));
  assert.equal(calls.length, before.pc, 'the PC was not asked');
  // From botdot to the PC: to the PC.
  pc.out = 'ok a.txt\n';
  const p = await srv.api(ws(`/copy?root=server`), { method: 'POST', body: { from: 'a.txt', into: '', place: { root: 'computer' } } });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.ok(calls.length > before.pc, 'the PC was asked');
});

test('the search of every place looks on the PC and on the account\'s computer, each in its own folders', async () => {
  const before = { pc: calls.length, docker: execs().length };
  pc.out = `ok\nf/1/1760000000.0/${bot.id}/notes.txt\0end\0`;
  docker.answer('exec.txt', 'ok\n');
  const r = await srv.api(ws('/search?root=all&q=notes'));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const pcScript = scripts().at(-1);
  assert.match(pcScript, new RegExp(`/workspace/${bot.id}`));
  assert.doesNotMatch(pcScript, /\/workspace\/projects/, "no project's folder is looked for on the PC");
  assert.ok(calls.length > before.pc, 'the PC was asked');
  assert.ok(execs().length > before.docker, "the project's folder was looked in on the account's computer");
  assert.match(execs().at(-1).args.at(-1), /\/workspace\/projects\/Fernhill Shop/);
});

test("a run of the bot is told its folder is on its computer, and its project's folder is on botdot's machine, reached with the project file tools", async () => {
  const text = `Read @[computer:notes.txt] and @[project:Fernhill Shop/plan.md]`;
  const { run, rec } = await heldRun(srv, bot, text);
  assert.match(rec.system, new RegExp(`- @\\[computer:notes\\.txt\\] is the file /workspace/${bot.id}/notes\\.txt on your computer\\. Open it there when the task needs it\\.`), "a file in its folder is reachable on the PC");
  assert.match(rec.system, /- @\[project:Fernhill Shop\/plan\.md\] is the file plan\.md in the project's folder \(read_project_file, copy_from_project\)/, "a project's file is reached over botdot");
  assert.match(rec.system, /Project folder, shared by its bots: "\/workspace\/projects\/Fernhill Shop" on the computer on botdot's machine, not on your own PC, reached with the project file tools/);
  assert.equal(rec.self.env.SELF_FOLDER, '1', 'the project file tools are its');
  assert.doesNotMatch(rec.system, /Shared projects:/, "no shared project's note: no folder of a project is made on the PC");
  srv.release(rec);
  await srv.finished(run.id);
  srv.unhold();
});

test("a shared project of the Projects page refuses a bot on the PC, saying why: its folder is the account's computer's", async () => {
  const r = await srv.api('/projects', { method: 'POST', body: { name: 'Website', bots: [bot.id] } });
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.equal(r.data.error, "Pc Folder Coder works on your own PC, and a shared project's folder is on the account's computer.");
  assert.equal((await srv.api('/projects')).data.projects.some((p) => p.name === 'Website'), false);
});

test('while the PC is away every answer says so, and nothing is read from this machine in its place', async () => {
  link.ws.close();
  await waitFor(async () => !(await srv.api('/settings/own-pc')).data.connected, { what: 'the PC to be away' });
  const before = { pc: calls.length, docker: execs().length };
  let r = await srv.api(ws('?root=computer&path='));
  assert.deepEqual([r.status, r.data.state], [409, 'pc-away'], JSON.stringify(r.data));
  assert.match(r.data.error, /^Your own PC is away since \d{4}-\d\d-\d\d \d\d:\d\d UTC\. Its files can't be shown now, and nothing is shown from this machine instead\.$/);
  for (const [m, p] of [['GET', ws('/file?root=computer&path=notes.txt&view=1')], ['GET', ws('/count?root=computer&path=')], ['GET', ws('/thumb?root=computer&path=a.png')], ['DELETE', ws('?root=computer&path=notes.txt')], ['POST', ws('/folder?root=computer')]]) {
    r = await srv.api(p, { method: m, ...(m === 'POST' ? { body: { path: '', name: 'x' } } : {}) });
    assert.deepEqual([r.status, r.data.state], [409, 'pc-away'], `${m} ${p}: ${JSON.stringify(r.data)}`);
  }
  // Send the headers ahead of the file, as the front door does. An early answer can close the socket while
  // the file is still being forwarded, losing the owner's refusal.
  r = await call(`/api${ws('/upload?root=computer&path=')}`, { method: 'POST', raw: Buffer.from('x'), bodyDelay: 200, headers: { 'X-File-Name': 'a.txt', 'Content-Type': 'application/octet-stream', 'Content-Length': '1' } });
  assert.equal(r.bodySent, true, 'the refusal should wait for the in-flight upload');
  assert.deepEqual([r.status, r.data?.state], [409, 'pc-away'], r.text);
  assert.match(r.data.error, /^Your own PC is away since /);
  r = await srv.api(`/bots/${bot.id}/path?path=${encodeURIComponent(`/workspace/${bot.id}/draft.md`)}&view=1`);
  assert.deepEqual([r.status, r.data.state], [409, 'pc-away'], "a path that is on the PC is not looked for on this machine's computer instead");
  r = await srv.api(`/bots/${bot.id}/path?path=draft.md&view=1`);
  assert.deepEqual([r.status, r.data.state], [409, 'pc-away'], "a bare name found nowhere else is not called gone while the PC, where it may be, is away");
  assert.equal(calls.length, before.pc, 'the PC was not called');
  assert.equal(execs().length - before.docker, 1, "this machine's computer ran nothing in its place: only the one look in the project's folder for the bare name");
  // The bot's files on botdot, and its project's folder on the account's computer, are as they were.
  assert.equal((await srv.api(ws('?root=server&path='))).status, 200);
  docker.answer('exec.txt', 'ok 0\n');
  assert.equal((await srv.api(ws(`?root=project&project=${PROJECT}&path=`))).status, 200, "the project's folder is not the PC's");
});

test("what the owner reads here is said in the account's language: the PC being away, the copy refused, a project refused", async () => {
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'de' } })).status, 200);
  try {
    // The PC is still away: the time is built into the sentence, so its text is the dictionary's, filled in.
    let r = await srv.api(ws('?root=computer&path='));
    assert.deepEqual([r.status, r.data.state], [409, 'pc-away'], JSON.stringify(r.data));
    assert.match(r.data.error, /^Dein eigener PC ist seit \d{4}-\d\d-\d\d \d\d:\d\d UTC nicht erreichbar\. Seine Dateien können jetzt nicht angezeigt werden, und von diesem Computer wird stattdessen nichts gezeigt\.$/);
    r = await srv.api(`/bots/${bot.id}/path?path=draft.md&view=1`);
    assert.match(r.data.error, /^Dein eigener PC ist seit /, 'a bare name found nowhere else says it too');
    r = await srv.api(ws('/copy?root=computer'), { method: 'POST', body: { from: 'notes.txt', into: '', place: { root: 'project', project: 'Fernhill Shop' } } });
    assert.deepEqual([r.status, r.data.state], [400, 'refused'], JSON.stringify(r.data));
    assert.equal(r.data.error, 'Der Ordner eines Projekts liegt auf dem Computer des Kontos, die Dateien dieses Bots auf deinem eigenen PC: Kopiere über „Auf botdot“.');
    r = await srv.api('/projects', { method: 'POST', body: { name: 'Website', bots: [bot.id] } });
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.equal(r.data.error, 'Pc Folder Coder arbeitet auf deinem eigenen PC, und der Ordner eines gemeinsamen Projekts liegt auf dem Computer des Kontos.');
  } finally { await srv.api('/settings', { method: 'PUT', body: { language: 'en' } }); }
});

test("the away sentence, with and without its time, is in every language", () => {
  const { tr } = require('../lib/i18n');
  const dict = require('../lib/i18n');
  for (const lang of dict.offered().filter((l) => l !== 'en')) {
    for (const text of ["Your own PC is away since {since}. Its files can't be shown now, and nothing is shown from this machine instead.", "Your own PC is away. Its files can't be shown now, and nothing is shown from this machine instead."]) {
      assert.notEqual(dict.strings(lang)[text], undefined, `${lang}: ${text}`);
    }
    assert.match(tr(lang, "Your own PC is away since {since}. Its files can't be shown now, and nothing is shown from this machine instead.", { since: '2026-01-01 10:00 UTC' }), /2026-01-01 10:00 UTC/, lang);
  }
});
