// The lines botdot writes into chats after a card, an install, a review or an action are in the account's language (#2578,
// ADR 108): each a whole sentence of the dictionary, in every offered language. The Chief is told the same in English, what is
// stored and compared is language-independent, and a line stored before this shows as it did. Every app prints the server's text
// (a chip's `text` and `waits`, a message's `text` and `error`), so these are what the web page, Android and the iPhone show.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, makeBot, waitFor, feed } = require('./helpers');
const i18n = require('../lib/i18n');
const asksLib = require('../lib/asks');
const chips = require('../lib/chips');
const { notice } = require('../lib/notice');
const { chiefChip, waitingChip, waitingParts, saidParts } = require('../lib/learning');
const { groupChange } = require('../lib/chief-tools');
const { reportOf } = require('../lib/chief-review');

const OTHERS = i18n.offered().map((l) => l.code || l).filter((l) => l !== 'en');
// A line in each other language: not the English one, no placeholder left, and what it names is in it.
function everywhere(say, names = []) {
  const en = say('en');
  for (const lang of OTHERS) {
    const text = say(lang);
    assert.notEqual(text, en, `${lang}: ${text}`);
    assert.doesNotMatch(text, /[{}]|undefined/, `${lang}: ${text}`);
    for (const name of names) assert.ok(text.includes(name), `${lang} names ${name}: ${text}`);
  }
  return en;
}

const JOB = { job: { name: 'Parts', kind: 'claude' } };
const SCRIPT = { job: { name: 'Parts', kind: 'script' } };
const ENTRIES = [{ id: 'i1', name: 'Token' }];
const FILE = { kind: 'vault-file', botId: 'b1', entries: ENTRIES, target: 'computer', path: '/etc/app.env' };
const CARDS = [
  [JOB, 'the job “Parts” for Coder', 'Coder has the job “Parts” now.'],
  [SCRIPT, 'the script “Parts” for Coder', 'Coder has the script “Parts” now.'],
  [{ ...JOB, change: {} }, 'the change to the job “Parts” of Coder', 'The job “Parts” of Coder is changed now.'],
  [{ ...SCRIPT, change: {}, callOn: true }, 'calls to the script “Parts” of Coder', "The script “Parts” of Coder takes calls now. Its key is in Passwords; use job_call for its address and the item's name."],
  [{ ...JOB, change: {}, callOn: true, callMode: 'signed' }, 'signed calls to the job “Parts” of Coder', "The job “Parts” of Coder takes signed calls now. Its secret is in Passwords; use job_call for its address and the item's name."],
  [{ ...JOB, change: {}, notifyOn: 'https://example.com' }, 'telling https://example.com when a run of the job “Parts” of Coder ends', "The job “Parts” of Coder tells https://example.com when a run ends now. Its signing secret is in Passwords; use job_call for the item's name."],
  [{ tile: { title: 'Gate' } }, 'the tile “Gate” on your Board', '“Gate” is on your Board now.'],
  [{ tile: { title: 'Gate' }, change: true }, 'the change to the tile “Gate” on your Board', '“Gate” on your Board is changed now.'],
  [{ kind: 'permission', permission: 'files' }, 'changing files for Coder', 'Coder can change files now.'],
  [{ kind: 'bot-change', by: 'chief', changes: { prompt: 'x', computer: 'linux' }, before: {} }, 'the computer and new main assignment for Coder', 'Changed Coder: the computer and new main assignment.'],
  [{ kind: 'bot-change', by: 'bot', asked: 'message', bots: [{ id: 'b2', name: 'Ann' }] }, 'letting Coder message Ann', 'Coder can message Ann now.'],
  [{ kind: 'bot-change', by: 'bot', asked: 'app', app: 'gmail', name: 'Gmail' }, 'letting Coder use Gmail', 'Coder can use Gmail now.'],
  [{ kind: 'bot-change', by: 'bot', asked: 'proxy' }, 'letting Coder go on without a proxy', 'Coder can go on without a proxy now.'],
  [{ kind: 'bot-change', by: 'bot', asked: 'computer' }, 'letting Coder have a computer', 'Coder can have a computer now.'],
  [{ kind: 'connect-app', app: 'notion', name: 'Notion', botId: 'b1' }, 'connecting Notion for Coder', 'Notion is connected, and Coder has it now.'],
  [{ kind: 'connect-app', app: 'notion', name: 'Notion' }, 'connecting Notion', 'Notion is connected now.'],
  [{ kind: 'skill', skill: { name: 'tidy-desk' } }, 'the skill “tidy-desk”', 'The skill “tidy-desk” is installed.'],
  [{ kind: 'override', action: 'Email Ann', rule: 'No mail' }, "lifting a rule of Coder's", 'Coder may now: Email Ann.'],
  [FILE, 'keeping “Token” in a file for Coder', "Coder may keep “Token” in the account's computer:/etc/app.env now."],
];

test("the owner's answer on a card is a whole sentence in every language, and the English is what it was", () => {
  for (const [thing, what, done] of CARDS) {
    const words = (lang) => asksLib.answerWords(thing, { botName: 'Coder', lang });
    assert.equal(everywhere((l) => words(l).approved), `Approved: ${what}.`);
    assert.equal(everywhere((l) => words(l).declined), `Declined: ${what}.`);
    assert.equal(everywhere((l) => words(l).done), done);
  }
  assert.equal(asksLib.answerWords(JOB, { botName: 'Coder', lang: 'pl' }).declined, 'Odrzucone: zadanie „Parts” dla Coder.');
});

test('what a run was allowed is kept as data, so the last answer says all of it in the language of that day', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-yeses-'));
  try {
    const asks = asksLib.create(dataDir);
    const web = asks.add({ kind: 'connect-app', botId: 'b1', app: 'notion', name: 'Notion', reason: 'news' }, { runId: 'r1' });
    const skill = asks.add({ kind: 'skill', botId: 'b1', skill: { name: 'tidy-desk', text: 'the whole text' }, reason: 'x' }, { runId: 'r1' });
    asks.answered(asks.take(web.id), true);
    const [last] = asks.answered(asks.take(skill.id), true);
    assert.deepEqual(last.allowed, ['use Notion', 'use the skill “tidy-desk”'], 'English, for the prompt');
    assert.doesNotMatch(JSON.stringify(last.yeses), /whole text/, 'what no word is made of is not kept');
    assert.deepEqual(asksLib.allowedWords(last.yeses, 'en'), last.allowed);
    assert.deepEqual(asksLib.allowedWords(last.yeses, 'pl'), ['używać Notion', 'używać umiejętności „tidy-desk”']);
    assert.deepEqual(asksLib.allowedWords([{ text: 'browse the web' }], 'pl'), ['browse the web'], 'kept before this: as it was');
    // What a bot proposed itself: its words for the bot, and as data for the owner.
    const did = ['addJob', 'addScript', 'changeJob', 'changeScript', 'callsJob', 'callsScript', 'signedJob', 'signedScript', 'notifyJob', 'notifyScript', 'tile'];
    for (const line of did) {
      const a = asks.add({ kind: 'skill', botId: 'b1', skill: { name: line, text: 'x' }, reason: 'x' }, { runId: line });
      asks.take(a.id);
      const [{ allowed, yeses }] = asks.answered({ kind: 'proposal', botId: 'b1', runs: a.runs, words: ['the words for the bot'], did: [{ line, name: 'Parts', title: 'Parts', address: 'https://example.com' }] }, true);
      assert.deepEqual(allowed, ['the words for the bot']);
      everywhere((l) => asksLib.allowedWords(yeses, l)[0], ['Parts']);
    }
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('every chip has its line in every language; the apps get no field that is the server\'s own', () => {
  const v = { name: 'Mailer', bot: 'Mailer', app: 'Gmail', action: 'send email', text: 'Use npm', notes: 2, chats: 1, where: 'bot', source: 'bot', day: '2027-03-14', yearly: true, note: 'Old', group: 'Ops', before: 'Ops', after: 'Core', bots: ['Coder', 'Ann'] };
  for (const line of Object.keys(chips.LINES)) {
    const stored = { kind: 'job', ...chips.chip(line, v), botId: 'b1' };
    const en = everywhere((l) => chips.shown(stored, l).text);
    assert.equal(en, stored.text, 'the stored text is the English');
    assert.deepEqual(Object.keys(chips.shown(stored, 'pl')), ['kind', 'text', 'botId']);
  }
  const held = { kind: 'created', ...chips.chip('created', v), waits: 'the computer and another Gmail account wait for your OK', held: ['the computer', 'another Gmail account'] };
  assert.equal(everywhere((l) => chips.shown(held, l).waits, ['Gmail']), held.waits);
  assert.equal(chips.shown({ ...held, held: ['Files'] }, 'pl').waits, 'Na twoją zgodę czeka: Files', "an app's name is no word to translate");
  for (const old of [{ kind: 'created', text: 'Created Mailer', waits: 'Gmail waits for your OK' }, { kind: 'updated', text: 'Mailer' }]) assert.deepEqual(chips.shown(old, 'pl'), old, 'stored before this: as it was');
});

test("a memory chip and a group's, whose line the Chief reads too, are shown from the data kept beside the line", (t) => {
  const note = (over) => ({ id: 'n1', owner: 'b1', source: 'owner', text: 'Use npm: always', ...over });
  const names = { b1: 'Coder', b2: 'Ann' };
  const say = (kind, text) => (lang) => chips.shown({ kind, ...chips.chipOf(text) }, lang).text;
  for (const owner of ['b1', '_shared', 'chief']) for (const source of ['owner', 'bot', 'outside']) {
    const n = note({ owner, source });
    const text = chips.write(saidParts(n, { names }), chiefChip('edit', n, { names, said: true }));
    assert.equal(everywhere(say('memory', text), ['Use npm: always']), text);
    assert.equal(chips.textOf(saidParts(n, { names })), text, 'the same English');
  }
  // A day says its year unless that is this one, so the clock is set: the year before the note's days, then their own.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T12:00:00Z') });
  const more = note({ until: '2027-03-14', on: '2027-03-01', yearly: true });
  const unpinned = [more, note({ id: 'n2', text: 'Old' })];
  const written = () => chips.write(saidParts(more, { names, unpinned }), chiefChip('edit', more, { names, unpinned, said: true }));
  const long = written();
  assert.match(long, /^Changed what you said for Coder until Sun 14 Mar 2027 on Mon 1 Mar 2027, every year, not pinned: Use npm: always · unpinned/);
  assert.match(say('memory', long)('pl'), /^Zmieniono twoje słowa dla Coder: Use npm: always · do .*14 mar.* 2027 · .*1 mar.* 2027, co roku · nieprzypięta · odpięta „Old”$/);
  t.mock.timers.setTime(Date.parse('2027-01-02T12:00:00Z'));
  assert.match(written(), /^Changed what you said for Coder until Sun 14 Mar on Mon 1 Mar, every year, not pinned: Use npm: always · unpinned/);
  assert.doesNotMatch(say('memory', long)('pl'), /2027/, 'a stored line is shown by the day it is read');
  t.mock.timers.reset();
  for (const action of ['add', 'edit', 'remove']) for (const guarded of action === 'add' ? [false] : [false, true]) {
    const p = { action, guarded, text: 'Use npm', current: { text: 'Use npm' } };
    assert.equal(everywhere(say('memory', chips.write(waitingParts(p))), ['Use npm']), waitingChip(p));
  }
  for (const p of [{ notes: [1, 2], runs: [1] }, { notes: [1] }, { runs: [1, 2, 3] }]) everywhere(say('memory', chips.write(waitingParts({ action: 'erase', ...p }))));
  // Names that read like the line's own words, and a chip of several lines.
  const odd = { b1: 'Team to Go', b2: 'Ann and Bo' };
  const group = { name: 'Dev · Ops', members: ['b1'] };
  for (const [before, after] of [[null, { name: 'Dev · Ops', members: ['b1', 'b2'] }], [group, { name: 'Core', members: ['b2'] }], [{ name: 'Ops', members: ['b1', 'b2'] }, { name: 'Ops', members: ['b2', 'b1'] }]]) {
    const { chip } = groupChange(before, after, odd);
    assert.equal(everywhere(say('group', chip), [after.name]), chip);
  }
  assert.equal(say('group', groupChange(group, { name: 'Core', members: ['b2'] }, odd).chip)('pl'), 'Zmieniono nazwę grupy Dev · Ops na Core · Dodano do Core: Ann and Bo · Usunięto z Core: Team to Go');
  assert.deepEqual(chips.chipOf('Made the group Old: Ann'), { text: 'Made the group Old: Ann' }, 'one not written here is its English');
});

test("a line of botdot's own holds the Chief's English beside the owner's words, only where they differ", () => {
  const words = (lang) => (lang === 'pl' ? 'Gotowe.' : 'Done.');
  assert.equal(notice('en', words), 'Done.');
  assert.deepEqual(notice('pl', words), { role: 'chief', text: 'Gotowe.', told: 'Done.', notice: true });
});

test('why an install failed is said in every language, also a reason inside a reason, and what an installer printed is left as it is', () => {
  const { whyNot } = require('../lib/tools');
  const processor = 'This botdot server has another kind of processor (linux-aarch64), and the registry has no gh 2.1.0 for it. The disk is full.';
  for (const why of [processor, "The registry has gh 2.2.0 for this server's processor, not the 2.1.0 you approved.", 'The link does not answer (HTTP 404).', 'The link does not answer (ENOTFOUND).', 'gh was not installed as its list says.', 'The file is larger than botdot installs from a link (300 MB).', 'The registry gave no checksum for gh.', 'gh needs 450 packages, more than botdot installs for one tool.', "The registry's answer holds no package named gh."]) assert.equal(everywhere((l) => whyNot(l, why)), why);
  assert.match(whyNot('pl', processor), /\(linux-aarch64\).* gh 2\.1\.0\. Dysk jest pełny\.$/);
  assert.equal(whyNot('pl', 'critical libmamba: x'), 'critical libmamba: x');
});

test("the Chief's memory review reads in the account's language, and a bot's name is left alone", () => {
  const tested = { of: 5, better: 3, worse: 1, failed: 1 };
  const effect = { after: { runs: 7, redone: 1, failed: 2 }, before: { runs: 6, redone: 0, failed: 0 } };
  const share = { kind: 'share', name: 'tidy', names: ['Chief of Staff', 'Job'], replaces: [], tested };
  const n = (text) => ({ text });
  const settled = { removed: [{ note: n('Old'), keep: n('New') }], proposed: [{ note: n('Old'), keep: n('New') }], pairs: [[n('One'), n('Two')]], over: 2, limit: 3 };
  const changed = [{ name: 'Coder', fields: ['prompt', 'systemPrompt'], tested, effect }];
  const lines = (lang) => reportOf([share, { kind: 'new', name: 'how', names: ['Coder'], replaces: ['a', 'b'] }, { kind: 'new', name: 'bad', names: ['Coder'], replaces: ['a'], tested: { of: 4, better: 0, worse: 3 } }], changed, settled, lang).split('\n');
  lines('en').forEach((line, i) => assert.equal(everywhere((l) => lines(l)[i]), line));
  assert.match(lines('pl')[1], /„tidy” także dla Szef sztabu i Job\./, 'a bot called Job');
  assert.equal(lines('en')[1], '- Proposed giving the skill “tidy” to Chief of Staff and Job. Better on 3 of 5 past tasks, worse on 1, 1 not tested.');
  everywhere((l) => reportOf([], [], {}, l));
});

test('the backup alert is worded when it is said, and one kept as text before this is said as it was', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-alert-lang-'));
  try {
    const posted = [];
    let at = Date.parse('2026-11-05T23:00:00Z');
    let language = 'en';
    const alert = require('../lib/backup-alert').create({ dataDir, post: (t) => posted.push(t), quietHours: () => ({ start: 22, end: 7, timeZone: 'UTC' }), language: () => language, now: () => at });
    alert.machine({ late: true, lastSuccess: '2026-11-04T02:10:00.000Z', error: 'no repository' });
    assert.deepEqual(posted, [], 'held at night');
    language = 'pl';
    at = Date.parse('2026-11-06T12:00:00Z');
    alert.check();
    fs.writeFileSync(path.join(dataDir, 'backup-alerts.json'), JSON.stringify({ machine: { late: false, waiting: "The machine's off-site backup works again." } }));
    alert.check();
    assert.deepEqual(posted.map((m) => m.text || m), ['Kopia zapasowa maszyny poza serwerem nie ukończyła się od 2026-11-04 02:10 UTC. Ostatnia próba się nie udała: no repository', "The machine's off-site backup works again."]);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('a new version that waits through the night is worded, and its days counted, when it is said (#2668)', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-version-lang-'));
  try {
    const posted = [];
    let at = Date.parse('2026-11-05T23:00:00Z');
    let language = 'en';
    const version = require('../lib/new-version').create({ dataDir, post: (m) => posted.push(m), quietHours: () => ({ start: 22, end: 7, timeZone: 'UTC' }), language: () => language, now: () => at });
    version.tell({ available: true, since: '2026-11-03T12:00:00.000Z' });
    assert.deepEqual(posted, [], 'held at night');
    language = 'pl';
    at = Date.parse('2026-11-06T12:00:00Z');
    version.check();
    assert.equal(posted[0].text, 'Nowa wersja botdot jest dostępna od 3 dni. Aby zaktualizować ten serwer, otwórz w przeglądarce Admin → Update.');
    assert.equal(posted[0].told, 'A new version of botdot has been available for 3 days. To update this server, open Admin → Update on the web.');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('with Polski chosen the chat, its live events and a declined card are Polish; the chat file and the Chief\'s prompt are English', async (t) => {
  const srv = await startServer();
  t.after(() => { srv.unhold(); return srv.stop(); });
  const bot = await makeBot(srv, { name: 'Web Surfer', allowedTools: ['Read'] });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: 'pl' } })).status, 200);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const file = () => fs.readFileSync(path.join(srv.data, 'chief', `${chat.id}.json`), 'utf8');
  const live = await feed(srv);
  t.after(live.close);

  // A turn that acts and writes nothing: its chip and its error (NO_REPLY).
  srv.hold();
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Start the surfer' } });
  const rec = await srv.nextRun((r) => !!r.botdot && r.stdin.includes('Start the surfer'), 'the Chief turn');
  fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify([
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__botdot__run_bot', input: { id: bot.id } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ id: 'run-1', bot: bot.name }) }] } },
    { type: 'result', subtype: 'success', is_error: false, result: '' },
  ]));
  fs.writeFileSync(path.join(srv.out, 'no-result'), '');
  srv.release(rec);
  const event = await live.wait('chief_reply', (d) => d.chatId === chat.id);
  assert.equal(event.data.error, 'Nie mam odpowiedzi. Zapytaj mnie, co z tego wyszło.');
  const { messages } = (await srv.api(`/chief/chats/${chat.id}`)).data;
  const silent = messages.find((m) => m.role === 'chief');
  assert.deepEqual(silent.actions, [{ kind: 'run', text: 'Uruchomiono: Web Surfer', botId: bot.id, runId: 'run-1' }]);
  assert.match(file(), /"text": ?"Started Web Surfer"/);
  assert.doesNotMatch(file(), /Uruchomiono/, 'the chat file keeps the English');
  fs.rmSync(path.join(srv.out, 'no-result'), { force: true });
  // botdot's own turn finds the silent reply by its stored error and takes that away.
  const mend = await srv.nextRun((r) => !!r.botdot && r.stdin.includes('your last turn ended after its tool calls with no reply'), "botdot's turn that asks");
  srv.release(mend);
  await waitFor(async () => { const c = (await srv.api(`/chief/chats/${chat.id}`)).data; return !c.busy && !c.messages.find((m) => m.role === 'chief').error; }, { what: 'the silent reply to be no failure any more' });

  // The owner says no to a change the Chief asked for in this chat, and yes to the next: the line botdot writes, and the
  // turn the Chief gets.
  const change = async (rules) => (await srv.asChief(`/bots/${bot.id}`, { method: 'PUT', headers: { 'X-Chief-Chat': chat.id }, body: { systemPrompt: rules } })).data.pendingChange;
  const answer = (id, yes) => srv.api(`/asks/${id}`, { method: 'POST', body: { yes } });
  assert.equal((await answer(await change('Be brief.'), false)).status, 200);
  const line = await waitFor(async () => (await srv.api(`/chief/chats/${chat.id}`)).data.messages.find((m) => m.notice), { what: "botdot's line" });
  assert.equal(line.text, 'Odrzucone: nowe zasady dla Web Surfer.');
  assert.ok(!('told' in line), 'the apps get no English beside it');
  assert.equal((await answer(await change('Be very brief.'), true)).status, 200);
  const told = await srv.nextRun((r) => !!r.botdot && r.stdin.includes('Changed Web Surfer: new rules.'), 'the Chief told of the yes, in English');
  assert.ok(told.stdin.includes('"Declined: new rules for Web Surfer."'), 'the line it had not read is quoted in English');
  srv.release(told);
  await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { what: 'the turn to end' });
  // The same on the owner's own next message.
  assert.equal((await answer(await change('Be long.'), false)).status, 200);
  await waitFor(async () => (await srv.api(`/chief/chats/${chat.id}`)).data.messages.filter((m) => m.notice).length === 2, { what: "botdot's second line" });
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'And now?' } });
  const next = await srv.nextRun((r) => !!r.botdot && r.stdin.includes('And now?'), "the owner's next turn");
  assert.ok(next.stdin.includes('"Declined: new rules for Web Surfer."'));
  for (const run of [told, next]) assert.doesNotMatch(run.stdin, /Odrzucone|Zatwierdzone/);
  srv.release(next);
  // What a look and a checkup read of the chats is English too.
  await waitFor(async () => !(await srv.api(`/chief/chats/${chat.id}`)).data.busy, { what: 'that turn to end' });
  const lookLib = require('../lib/look');
  const digest = JSON.stringify(lookLib.digest([JSON.parse(file())]));
  assert.match(digest, /Declined: new rules for Web Surfer\./);
  assert.doesNotMatch(digest, /Odrzucone/);
  srv.unhold();
});
