// The Feedback form names all that goes with a report (#2680), so nothing is sent that it does not say: a real front door
// sends one report each way (to a stand-in relay, to a managed machine's outbox, to the admin page), and each field and
// header found there is either what the owner put in the form or in the form's own words. A new field fails here until
// the form says it, in every language.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const passkey = require('./fixtures/soft-passkey');
const { startFrontDoor, standIn } = require('./front-door-helpers');
const { waitFor } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const cleanups = [];
after(async () => { for (const fn of cleanups.reverse()) await fn(); });

// What the form says of each thing that is added to a report: a row of lib/i18n/GLOSSARY.md, and its twin in each
// language's own glossary (ADR 280: a language brings its words in its own folder).
const FACTS = ['app', 'version', 'id', 'token', 'account', 'time'];
const PHRASES = [...FACTS, 'self-hosted', 'managed'];
const ENGLISH = 'which app you use / botdot\'s version / a random id / its own random token / your account\'s name / the time / self-hosted machine / a managed one';
function wordsOf(language) {
  const file = language === 'en' ? 'lib/i18n/GLOSSARY.md' : `lib/i18n/${language}/GLOSSARY.md`;
  const row = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').map((l) => l.split('|').map((c) => c.trim())).find((c) => c[1] === ENGLISH);
  assert.ok(row, `${file} needs the row "${ENGLISH}", with the form's words in that language`);
  const words = (language === 'en' ? row[1] : row[2]).split(' / ');
  assert.equal(words.length, PHRASES.length, `${file}: one phrase for each of ${PHRASES.join(', ')}`);
  assert.ok(words.every(Boolean), `${file}: no phrase is empty`);
  return words;
}
const named = (text, language) => { const words = wordsOf(language); return FACTS.filter((_, i) => text.includes(words[i])); };

// The form's sentences as the web page and the phones' shared code have them: to the developers, and the admin's two.
const DEVELOPERS = "botdot's developers read it.";
const ADMIN = 'The admin of this machine reads it';
const sentences = (file, start) => [...new Set([...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/\btr\("([^"]*)"\)/g)].map((m) => m[1]).filter((s) => s.startsWith(start)))];
const WEB = 'public/settings.js';
const PHONES = 'android/shared/src/commonMain/kotlin/dev/botdot/app/data/Feedback.kt';
const developers = sentences(WEB, DEVELOPERS);
const admins = sentences(WEB, ADMIN);

test('the web page and the phones say the same of what is sent', () => {
  assert.equal(developers.length, 1);
  assert.equal(admins.length, 2, 'with screenshots and without');
  assert.deepEqual(sentences(PHONES, DEVELOPERS), developers);
  assert.deepEqual(sentences(PHONES, ADMIN).sort(), [...admins].sort());
});

// What the owner put in the form, and where each other field is named. The admin's form leaves out the report's id: the
// front door makes it for its own list, and it tells the admin nothing.
const TYPED = ['kind', 'text', 'screenshots'];
const FACT_OF = { app: 'app', version: 'version', id: 'id', authorization: 'token', account: 'account', created: 'time' };
function factsOf(fields) {
  const facts = fields.filter((f) => !TYPED.includes(f)).map((f) => FACT_OF[f] || assert.fail(`"${f}" goes with a report and the Feedback form does not say so`));
  return FACTS.filter((f) => facts.includes(f));
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]).toString('base64');
const REPORT = { kind: 'bug', text: 'The button does nothing', screenshots: [{ data: PNG }] };
// What every request of Node's fetch has, and says nothing of whose it is.
const PLAIN_HEADERS = ['host', 'connection', 'content-type', 'content-length', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode', 'user-agent'];

async function signUp(door, link, name) {
  const b = door.browser();
  const key = passkey.create({ rpId: door.rpId, origin: door.origin });
  const options = await b.post(`${link}/options`, { name });
  assert.equal(options.status, 200, options.text);
  const done = await b.post(link, { name, credential: key.register(options.data.publicKey) });
  assert.equal(done.status, 201, done.text);
  const stand = await standIn(door, name, { answer: (req) => (req.url === '/api/bots' ? [200, []] : null) });
  cleanups.push(() => stand.close());
  return b;
}
async function frontDoor(env) {
  const status = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-status-'));
  fs.writeFileSync(path.join(status, 'version.json'), JSON.stringify({ version: 'abc1234' }));
  const door = await startFrontDoor({ env: { FRONT_DOOR_STATUS: status, ...env } });
  cleanups.push(async () => { await door.stop(); fs.rmSync(status, { recursive: true, force: true }); });
  return door;
}

test('a self-hosted machine: each field and header the relay gets, and each field the admin reads, is in the form', async () => {
  const got = [];
  const relay = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      got.push({ method: req.method, url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.url === '/v1/register' ? { token: 't'.repeat(40) } : { id: 'r-1' }));
    });
  });
  await new Promise((r) => relay.listen(0, '127.0.0.1', r));
  cleanups.push(() => new Promise((r) => { relay.close(r); relay.closeAllConnections(); }));
  const door = await frontDoor({ FRONT_DOOR_ADMIN: 'ann', FRONT_DOOR_FEEDBACK_RELAY: `http://127.0.0.1:${relay.address().port}` });
  const ann = await signUp(door, door.firstLink.path, 'ann');

  assert.equal((await ann.get('/front-door/session')).data.feedbackTo, 'admin');
  assert.equal((await ann.post('/front-door/feedback', REPORT)).status, 201);
  const [read] = (await ann.get('/admin/feedback')).data.reports;
  assert.deepEqual(Object.keys(read.screenshots[0]).sort(), ['id', 'size', 'type']);
  const toAdmin = factsOf(Object.keys(read)).filter((f) => f !== 'id');
  for (const text of admins) assert.deepEqual(named(text, 'en'), toAdmin, text);

  assert.equal((await ann.post('/admin/feedback-to-developers', { on: true })).status, 200);
  const sent = await ann.post('/front-door/feedback', REPORT);
  assert.equal(sent.status, 201, sent.text);
  const registered = got.find((r) => r.url === '/v1/register');
  assert.deepEqual(registered.body, {}, 'asking for the token says nothing');
  assert.deepEqual(Object.keys(registered.headers).filter((h) => !PLAIN_HEADERS.includes(h)), []);
  const put = await waitFor(() => got.find((r) => r.method === 'PUT'), { what: 'the report at the relay' });
  assert.equal(put.url, `/v1/reports/${sent.data.id}`, 'the id, and nothing else, is in the address');
  assert.equal(put.body.text, REPORT.text);
  assert.deepEqual(Object.keys(put.body.screenshots[0]).sort(), ['data', 'type']);
  const facts = factsOf(['id', ...Object.keys(put.body), ...Object.keys(put.headers).filter((h) => !PLAIN_HEADERS.includes(h))]);
  const [common, own] = developers[0].split('A self-hosted machine adds ');
  assert.deepEqual(named(common + own.split(', a managed one ')[0], 'en'), facts);
});

test("a managed machine: each field of a report's file for the console is in the form", async () => {
  const setup = crypto.randomBytes(32).toString('base64url');
  const door = await frontDoor({ FRONT_DOOR_MANAGED: '1', FRONT_DOOR_FIRST_ACCOUNT: 'owner', FRONT_DOOR_SETUP_KEY: setup });
  const b = await signUp(door, `/sign-up/${setup}`, 'owner');
  assert.equal((await b.post('/front-door/feedback-to-developers', { on: true })).status, 200);
  const sent = await b.post('/front-door/feedback', REPORT);
  assert.equal(sent.status, 201, sent.text);
  const file = JSON.parse(fs.readFileSync(path.join(door.data, 'outbox', `feedback-${sent.data.id}.json`), 'utf8'));
  assert.deepEqual(Object.keys(file.screenshots[0]).sort(), ['data', 'type']);
  const [common, rest] = developers[0].split('A self-hosted machine adds ');
  assert.deepEqual(named(common + rest.split(', a managed one ')[1], 'en'), factsOf(Object.keys(file)));
});

test('every language names all that the English does, the token with a self-hosted machine and the account and the time with a managed one', () => {
  const folders = fs.readdirSync(path.join(ROOT, 'lib/i18n'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const language of folders) {
    const words = wordsOf(language);
    for (const area of ['web', 'android']) {
      const strings = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/i18n', language, `${area}.json`), 'utf8'));
      for (const english of [...developers, ...admins]) {
        const text = strings[english];
        if (text === undefined && area === 'android') continue; // the phones take it from web.json then
        assert.ok(text, `${language}/${area}.json has no text for "${english}"`);
        assert.deepEqual(named(text, language), named(english, 'en'), `${language}/${area}.json: ${text}`);
      }
      const text = strings[developers[0]];
      if (!text) continue;
      const order = ['self-hosted', 'token', 'managed', 'account', 'time'].map((p) => [p, text.indexOf(words[PHRASES.indexOf(p)])]);
      assert.ok(order.every(([, at]) => at >= 0), `${language}: ${JSON.stringify(order)}`);
      const at = Object.fromEntries(order);
      assert.ok(at['self-hosted'] < at.token && at.token < at.managed && at.managed < at.account && at.managed < at.time, `${language}: the token is the self-hosted machine's, the account's name and the time the managed one's: ${text}`);
    }
  }
});
