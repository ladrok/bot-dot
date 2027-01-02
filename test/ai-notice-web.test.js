// The AI notice on the web page and in the desktop app (public/ai-notice.js), and what it shares with the phones
// (AiNotice.kt): the same facts and version, the same rule of what waits for it, accepted once per browser and version,
// and nothing sent, and nothing lost, before it is. test/browser/ai-notice.cjs looks at it in a browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { read, cut, esc } = require('./web-page');
const AiNotice = require('../public/ai-notice.js');

const KT = fs.readFileSync(path.join(__dirname, '../android/shared/src/commonMain/kotlin/dev/botdot/app/data/AiNotice.kt'), 'utf8');

test('the page and the phones have one notice: its text, its version and what waits for it', () => {
  assert.equal(AiNotice.VERSION, Number(KT.match(/const val VERSION = (\d+)/)[1]), 'raised together, so that everyone is asked again');
  const facts = KT.match(/tr\("(Your bots send .+?)"\)/)[1];
  assert.ok(read('ai-notice.js').includes(`tr('${facts.replaceAll("'", "\\'")}')`));
  const quiet = [...KT.slice(KT.indexOf('val QUIET'), KT.indexOf('val ROOM_MESSAGE')).matchAll(/Regex\("""(.+?)"""\)/g)].map((m) => m[1]);
  assert.deepEqual(AiNotice.QUIET.map((r) => r.source.replaceAll('\\/', '/')), quiet);
});

test('what goes to a bot waits for the notice; what the page sends by itself, settings and reading do not', () => {
  const waits = ['/bots/b1/run', '/chief/chats', '/chief/chats/c1/messages', '/group-chats/g1/messages', '/uploads?to=b1', '/asks/a1', '/asks/batch/b', '/vault/requests/r1',
    '/voice/token', '/voice/speak', '/bots/b1/workspace/upload?path=x', '/company/decisions?project=p', '/dashboard/tiles/t/act', '/bots/b1/computer/done', '/bots/b1/jobs/j/run', '/drops', '/settings', '/bots/b1/pages/p/keep', '/a-route-of-tomorrow'];
  for (const p of waits) assert.equal(AiNotice.sends('POST', `/api${p}`), true, p);
  assert.equal(AiNotice.sends('PUT', '/api/bots/b1'), true);
  assert.equal(AiNotice.sends('PATCH', '/api/company'), true);
  const not = ['/presence', '/read', '/push/subscriptions', '/whats-new/seen', '/settings/computer', '/setup/claude/login', '/vault', '/vault/bitwarden/unlock', '/dashboard/refresh', '/dashboard/live',
    '/dashboard/tiles/t/move', '/bots/b1/computer', '/runs/r1/stop', '/chief/chats/c1/choices-dismissed', '/group-chats/g/stop-here', '/chief/chats/c1/messages/3/rating', '/company/chief-chat?project=p', '/company/layout', '/voice/key', '/backups/download'];
  for (const p of not) assert.equal(AiNotice.sends('POST', `/api${p}`), false, p);
  for (const m of [undefined, 'GET', 'DELETE']) assert.equal(AiNotice.sends(m, '/api/chief/chats/c1/messages'), false, `${m}: reading, and taking away`);
  assert.equal(AiNotice.sends('POST', '/front-door/rooms/r1/messages'), true);
  for (const p of ['/front-door/rooms/r1/read', '/front-door/rooms', '/front-door/feedback', '/sign-out']) assert.equal(AiNotice.sends('POST', p), false, p);
});

// The notice in a stand-in page. `storage`: what the browser keeps, or null where it keeps nothing.
function page(storage = {}) {
  const shown = [];
  const on = {};
  const kept = new Map();
  const ctx = vm.createContext({
    esc, tr: (s) => s, Response: function Response(t) { this.text = async () => t; },
    caches: { open: async () => ({ put: async (k, r) => kept.set(k, r) }), match: async (k) => kept.get(k) },
    localStorage: { getItem: (k) => { if (!storage) throw new Error('private'); return storage[k] ?? null; }, setItem: (k, v) => { if (!storage) throw new Error('private'); storage[k] = v; } },
    addEventListener: (type, fn) => { on[type] = fn; },
    document: {
      body: { append: (d) => shown.push(d) },
      createElement: () => {
        const parts = { '[data-go]': { focus() {} }, '[data-later]': {} };
        let closed;
        return { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: (s) => parts[s], addEventListener: (_, fn) => { closed = fn; }, showModal() { this.open = true; }, close() { this.open = false; closed(); }, remove() {}, parts };
      },
    },
  });
  vm.runInContext(read('ai-notice.js'), ctx);
  const press = (what) => shown.at(-1).parts[`[data-${what}]`].onclick();
  return { N: ctx.AiNotice, ctx, shown, press, storage, on };
}

test('the notice shows once, until Continue; an older acceptance is asked again', async () => {
  const p = page({ [AiNotice.KEY]: String(AiNotice.VERSION - 1) });
  const first = p.N.start();
  const second = p.N.allow('POST', '/api/bots/b1/run');
  assert.equal(p.shown.length, 1, 'asked twice, shown once');
  assert.match(p.shown[0].innerHTML, /Anthropic for Claude[^]*Not now[^]*Continue/);
  assert.equal(p.shown[0].attrs['aria-labelledby'], 'ai-notice-text');
  assert.equal(await p.N.acceptedForWorker(), false);
  p.press('go');
  assert.equal(await first, true);
  await second;
  assert.equal(p.storage[AiNotice.KEY], String(AiNotice.VERSION));
  assert.equal(await p.N.acceptedForWorker(), true, 'the service worker knows');
  await p.N.allow('POST', '/api/bots/b1/run');
  assert.equal(await page(p.storage).N.ask(), true, 'the next page does not ask');
  assert.equal(p.shown.length, 1);
});

test('"Not now" sends nothing and says so; the next message asks again', async () => {
  const p = page();
  const started = p.N.start();
  p.press('later');
  assert.equal(await started, false);
  await p.N.allow('GET', '/api/bots');
  await p.N.allow('POST', '/api/read');
  assert.equal(p.shown.length, 1, 'reading goes on');
  const sent = p.N.allow('POST', '/api/chief/chats/c1/messages');
  assert.equal(p.shown.length, 2);
  p.press('later');
  await assert.rejects(sent, { message: 'Tap Continue on the notice in botdot first.', refused: true });
});

test('Continue in another tab closes it here; a private window keeps the acceptance for the page', async () => {
  const p = page();
  const asked = p.N.start();
  p.storage[AiNotice.KEY] = String(AiNotice.VERSION);
  p.on.storage({ key: AiNotice.KEY });
  assert.equal(await asked, true);
  const secret = page(null);
  const answer = secret.N.ask();
  secret.press('go');
  assert.equal(await answer, true);
  assert.equal(await secret.N.ask(), true);
});

test('every way the page sends passes the notice first', async () => {
  const gone = [];
  const ctx = vm.createContext({ tr: (s) => s, setAway() {}, encodeURIComponent, JSON, statusWords: String,
    AiNotice: { allow: async (method, address) => { throw new Error(`${method} ${address}`); } }, fetch: async (...a) => { gone.push(a); return { ok: true, json: async () => ({}) }; } });
  vm.runInContext(`${cut('async function api(path', '// A message box grows')}\n${read('rooms.js').match(/async function door[^]+?\n}\n/)[0]}\nObject.assign(this, { api, sendBytes, door });`, ctx);
  await assert.rejects(ctx.api('/bots/b1/run', { method: 'POST' }), /^Error: POST \/api\/bots\/b1\/run$/);
  await assert.rejects(ctx.sendBytes('/api/uploads?to=b1', { name: 'a' }), /POST \/api\/uploads/);
  await assert.rejects(ctx.door('/rooms/r1/messages', { method: 'POST' }), /POST \/front-door\/rooms\/r1\/messages/);
  assert.deepEqual(gone, []);
  // A file dropped on a bot's screen, whose code is the screen's (screen/viewer/drop.js).
  assert.match(read('computers.js'), /setupDrop\(\{[^\n]*consent: AiNotice\.ask/);
  const drop = fs.readFileSync(path.join(__dirname, '../screen/viewer/drop.js'), 'utf8');
  assert.ok(drop.indexOf('if (!await consent())') > 0 && drop.indexOf('if (!await consent())') < drop.indexOf('await fetch('));
  // Nothing else of the page posts on its own: these are the backup, the exports, the front door's forms and a voice
  // conversation's audio, which starts after the notice (voice.js).
  const posts = fs.readdirSync(path.join(__dirname, '../public')).filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...read(f).matchAll(/fetch\(([^,]+), \{ method: 'POST'/g)].map((m) => `${f} ${m[1]}`)).sort();
  assert.deepEqual(posts, ["app.js address", "document.js '/api/export'", "settings.js '/api/backups/upload'", "settings.js '/front-door/feedback'", 'settings.js `/front-door/feedback/${r.id}/fixed-seen`', 'settings.js path', 'settings.js route',
    "sw.js '/api/push/preview'", "sw.js '/api/push/subscriptions'", 'sw.js `/api/chief/chats/${encodeURIComponent(given.chat)}/messages`', "voice.js '/api/voice/speak'"]);
});
