// Feedback from the web page (#216, ADR 048): beside Settings, an icon shown when the front door says Feedback goes to
// an admin page, which opens a form (Bug or Feature request, and text). Send posts it to the front door; a send that
// fails keeps the form and its text, and says why. The page's own code, cut out of public/app.js and run against
// stand-ins.
// The page writes a day in the zone it runs in, and these notes' times sit near midnight: the day is read in UTC, whatever zone the tests run in.
process.env.TZ = 'UTC';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut, read, element, answer, words } = require('./web-page');

function page({ fetch = answer(201, { ok: true }), session = answer(200, { admin: false, feedback: true }), kind = 'bug', text = 'Approve button does nothing on my phone' } = {}) {
  const calls = [];
  const toasts = [];
  const timers = []; // what the page put off (the Fixed notice waits while another dialog is open)
  const urls = { made: [], revoked: [] };
  const adminLink = element({}, { classes: ['hidden'] });
  const button = element({}, { classes: ['hidden'] });
  const said = element({}, { classes: ['hidden'] });
  const send = element();
  // The screenshots' box: what the page draws in it, and its remove buttons, one per data-unshot it drew.
  const shots = element({}, { classes: ['hidden'] });
  const kinds = ['bug', 'feature'].map((value) => ({ value, checked: false, disabled: false }));
  shots.querySelectorAll = () => (shots.drawn = [...shots.innerHTML.matchAll(/data-unshot="(\d+)"/g)].map(([, i]) => ({ dataset: { unshot: i } })));
  const add = element();
  const input = element({}, { files: [], clicked: 0, click() { input.clicked++; } });
  // My reports (#1568): the button in the form, and the list, with its "Send feedback" button, in the dialog that follows.
  const mineButton = element();
  const list = element({}, { innerHTML: '<li>Loading…</li>' });
  const newButton = element();
  const reader = element(); // the form's line that says who reads it
  // The question once Feedback goes to another reader: its sentence, and the box that says yes.
  const moved = element({}, { classes: ['hidden'], focused: 0, seen: 0, focus() { moved.focused++; }, scrollIntoView() { moved.seen++; } });
  const movedSaid = element(), yes = element({}, { checked: false }), yesSaid = element();
  // A close is told at once, or with `late` when the test says so (`tell`), as a browser tells it after the script ran.
  const api = {}, told = [];
  const tellClose = () => { for (const fn of [...(modal.listeners.close || [])]) fn(); };
  api.tell = async () => { while (told.length) { told.pop(); tellClose(); } };
  const parts = { '#feedback-moved': moved, '#feedback-moved-said': movedSaid, '#feedback-yes': yes, '#feedback-yes-said': yesSaid, '#feedback-to': reader, '#feedback-mine': mineButton, '#my-reports': list, '#my-reports-new': newButton, '#feedback-send': send, '#feedback-said': said, '#feedback-shots': shots, '#feedback-add': add, '#feedback-file': input, 'input[name="kind"]': kinds };
  // Each opening draws a new form, as a browser does: an empty one, but for the first, where the owner typed `text`.
  // The other elements are the same ones, put back as the page's HTML has them. Another dialog has no form.
  const draw = (html) => {
    const first = !api.drawn;
    if (!/id="feedback-form"/.test(html)) { parts['#feedback-form'] = null; return; }
    api.drawn = true;
    parts['#feedback-form'] = element({}, { kind: { value: kind }, text: { value: first ? text : '', readOnly: false } });
    send.disabled = yes.disabled = yes.checked = add.disabled = false;
    shots.innerHTML = '';
    for (const el of [moved, said, shots]) el.classList.add('hidden');
  };
  const modal = element(parts, {
    open: false, close() { modal.open = false; if (api.late) told.push(1); else tellClose(); },
    removeEventListener(type, fn) { modal.listeners[type] = (modal.listeners[type] || []).filter((x) => x !== fn); },
  });
  const ctx = vm.createContext({
    ...words,
    state: { features: ['accounts'] },
    I18n: { locale: 'en' },
    esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    btoa: (b) => Buffer.from(b, 'latin1').toString('base64'),
    URL: { createObjectURL: (file) => { const u = `blob:${file.name}`; urls.made.push(u); return u; }, revokeObjectURL: (u) => urls.revoked.push(u) },
    $$: (sel, root) => root.querySelectorAll(sel),
    $: (sel, root) => (root ? root.querySelector(sel) : { '#admin-link': adminLink, '#feedback-btn': button, '#modal': modal }[sel] || null),
    openModal: (html) => { draw(html); modal.html = html; modal.open = true; return modal; },
    location: { assign: () => {} },
    toast: (t, err) => toasts.push([t, !!err]),
    setTimeout: (fn) => timers.push(fn),
    fetch: async (url, opts) => { calls.push([url, opts]); return (url === '/front-door/session' ? session : fetch)(url, opts); },
  });
  vm.runInContext(`${cut('async function signOutVia(', '// ---------- the subscription ----------')}
    ${cut('// ---------- the way to the admin page ----------', '// ---------- backups ----------')}
    Object.assign(this, { signOutVia, showAdminLink, openFeedback, sendFeedback, addFeedbackShots, openMyReports, showFixedNotice });`, ctx);
  Object.defineProperty(api, 'form', { get: () => parts['#feedback-form'] });
  return Object.assign(api, { ctx, calls, toasts, timers, button, adminLink, modal, said, send, shots, kinds, add, input, urls, mineButton, list, newButton, reader, moved, movedSaid, yes, yesSaid });
}

test('web: the Feedback icon shows when the front door says Feedback goes to an admin page, and only then', async () => {
  const on = page();
  await on.ctx.showAdminLink();
  assert.equal(on.button.classList.contains('hidden'), false);
  assert.equal(on.adminLink.classList.contains('hidden'), true, 'the Admin icon stays the admin\'s');
  for (const session of [answer(200, { admin: false, feedback: false }), answer(200, { admin: true }), answer(401, { error: 'Sign in first.' }), answer(404), async () => { throw new TypeError('Failed to fetch'); }]) {
    const off = page({ session });
    await off.ctx.showAdminLink();
    assert.equal(off.button.classList.contains('hidden'), true);
  }
});

test('web: the form sends the kind and the text to the front door, says Sent and closes', async () => {
  for (const [kind, text] of [['bug', 'Approve button does nothing on my phone'], ['feature', 'Add a dark theme']]) {
    const p = page({ kind, text });
    p.ctx.openFeedback();
    assert.match(p.modal.html, /The admin of this machine reads it/);
    assert.match(p.modal.html, /value="bug" checked> Bug/);
    assert.match(p.modal.html, /value="feature"> Feature request/);
    await p.ctx.sendFeedback(p.modal);
    const [url, opts] = p.calls.at(-1);
    assert.equal(url, '/front-door/feedback', "the front door's own route, not botdot's /api");
    assert.equal(opts.method, 'POST');
    assert.equal(opts.headers['X-Bot-Dot'], '1');
    assert.deepEqual(JSON.parse(opts.body), { kind, text, feedbackTo: 'admin' }, 'with the reader the form named');
    assert.equal(p.modal.open, false);
    assert.deepEqual(p.toasts, [['Sent', false]]);
  }
});

test("web: a refused or failed send keeps the form and its text, and says why", async () => {
  const refused = page({ fetch: answer(400, { error: 'That is 2001 characters: at most 2000 go in one report. Make it shorter.' }) });
  refused.ctx.openFeedback();
  await refused.ctx.sendFeedback(refused.modal);
  assert.equal(refused.modal.open, true);
  assert.equal(refused.form.text.value, 'Approve button does nothing on my phone');
  assert.equal(refused.said.classList.contains('hidden'), false);
  assert.match(refused.said.textContent, /at most 2000/);
  assert.equal(refused.send.disabled, false);

  const down = page({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  down.ctx.openFeedback();
  await down.ctx.sendFeedback(down.modal);
  assert.equal(down.modal.open, true);
  assert.match(down.said.textContent, /can't reach botdot\. Your text is still here/);
  assert.deepEqual(down.toasts, []);

  const odd = page({ fetch: answer(502) });
  odd.ctx.openFeedback();
  await odd.ctx.sendFeedback(odd.modal);
  assert.match(odd.said.textContent, /Couldn't send \(502\)/);
});

test('web: the Feedback icon sits beside Settings, after the Admin icon, hidden until the front door says so', () => {
  const html = read('index.html');
  const tools = html.slice(html.indexOf('<nav class="side-tools">'), html.indexOf('</nav>', html.indexOf('<nav class="side-tools">')));
  const b = tools.match(/<button [^>]*id="feedback-btn"[^>]*>/);
  assert.ok(b, 'the icon is in the top bar\'s tools (#635)');
  assert.match(b[0], /class="more-btn hidden"/);
  assert.match(b[0], /aria-label="Feedback"/);
  assert.ok(tools.indexOf('id="admin-link"') < tools.indexOf('id="feedback-btn"') && tools.indexOf('id="feedback-btn"') < tools.indexOf('id="more-btn"'), 'Settings last, at the right');
  assert.match(read('boot.js'), /\$\('#feedback-btn'\)\.onclick = \(\) => openFeedback\(\)/);
});

test('web: a form closed while it sent leaves the dialog opened since alone, and says the answer as a toast', async () => {
  const p = page({ fetch: answer(400, { error: 'Pick Bug or Feature request.' }) });
  p.ctx.openFeedback();
  const sending = p.ctx.sendFeedback(p.modal);
  p.modal.querySelector = () => null; // another dialog took the modal's place
  p.modal.open = true;
  await sending;
  assert.equal(p.modal.open, true);
  assert.deepEqual(p.toasts, [['Pick Bug or Feature request.', true]]);
});

// A picked file as the browser hands it: a name, a type, a size, and its bytes.
const file = (name, type, size = 10) => ({ name, type, size, arrayBuffer: async () => new Uint8Array(Buffer.from(`${name}:${size}`)).buffer });
const withShots = async (opts) => { const p = page({ ...opts, session: answer(200, { admin: false, feedback: true, feedbackScreenshots: true }) }); await p.ctx.showAdminLink(); p.ctx.openFeedback(); return p; };

test('web: with a front door that takes screenshots the form has Add screenshot and says the admin sees them whole; without, neither', async () => {
  const p = await withShots();
  assert.match(p.modal.html, /id="feedback-add">Add screenshot</);
  assert.match(p.modal.html, /accept="image\/png,image\/jpeg,image\/webp" multiple hidden/);
  assert.match(p.modal.html, /<p class="muted" id="feedback-to">The admin of this machine reads it and sees each screenshot whole, as it is\. Also sent: your account's name, the time, which app you use and botdot's version\.<\/p>/);
  p.add.onclick();
  assert.equal(p.input.clicked, 1, 'the button opens the picker');
  const old = page();
  await old.ctx.showAdminLink();
  old.ctx.openFeedback();
  assert.doesNotMatch(old.modal.html, /Add screenshot/);
  assert.match(old.modal.html, /<p class="muted" id="feedback-to">The admin of this machine reads it\. Also sent: your account's name, the time, which app you use and botdot's version\.<\/p>/);
});

test('web: a picked screenshot shows as a preview with a remove button; removed, it is not sent', async () => {
  const p = await withShots();
  p.input.files = [file('one.png', 'image/png'), file('two.jpg', 'image/jpeg')];
  p.input.onchange();
  assert.equal(p.shots.classList.contains('hidden'), false);
  assert.match(p.shots.innerHTML, /<img src="blob:one\.png" alt="Screenshot 1"><button type="button" data-unshot="0"/);
  assert.match(p.shots.innerHTML, /<img src="blob:two\.jpg"/);
  // Remove the first: its preview goes and its address is let go.
  p.shots.drawn[0].onclick();
  assert.deepEqual(p.urls.revoked, ['blob:one.png']);
  assert.doesNotMatch(p.shots.innerHTML, /one\.png/);
  assert.match(p.shots.innerHTML, /<img src="blob:two\.jpg" alt="Screenshot 1"><button type="button" data-unshot="0"/);
  await p.ctx.sendFeedback(p.modal);
  const body = JSON.parse(p.calls.at(-1)[1].body);
  assert.deepEqual(body.screenshots, [{ data: Buffer.from('two.jpg:10').toString('base64') }]);
  assert.equal(p.modal.open, false);
  assert.ok(p.urls.revoked.includes('blob:two.jpg'), 'closing lets the previews go');
});

test('web: a fourth screenshot, one over 5 MB and one that is no PNG, JPEG or WebP are refused in a sentence; the others stay', async () => {
  const p = await withShots();
  p.ctx.addFeedbackShots(p.modal, [file('a.png', 'image/png'), file('big.png', 'image/png', 6 * 1024 * 1024), file('logo.svg', 'image/svg+xml'), file('cat.gif', 'image/gif')]);
  assert.match(p.said.textContent, /big\.png is 6\.0 MB: each screenshot can be at most 5 MB\./);
  assert.match(p.said.textContent, /logo\.svg isn't a PNG, JPEG or WebP picture\./);
  assert.match(p.said.textContent, /cat\.gif isn't a PNG, JPEG or WebP picture\./);
  p.ctx.addFeedbackShots(p.modal, [file('b.webp', 'image/webp'), file('c.jpg', 'image/jpeg'), file('d.png', 'image/png')]);
  assert.equal(p.said.textContent, 'At most 3 screenshots go in one report.');
  assert.equal(p.modal._shots.length, 3);
  assert.equal(p.add.disabled, true, 'no more past three');
  assert.deepEqual(Array.from(p.modal._shots, (s) => s.file.name), ['a.png', 'b.webp', 'c.jpg']);
});

test('web: a failed send keeps the text and the screenshots, and says so', async () => {
  const p = await withShots({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  p.ctx.addFeedbackShots(p.modal, [file('a.png', 'image/png')]);
  await p.ctx.sendFeedback(p.modal);
  assert.equal(p.modal.open, true);
  assert.match(p.said.textContent, /can't reach botdot\. Your text and screenshots are still here\./);
  assert.equal(p.modal._shots.length, 1);
  assert.deepEqual(p.urls.revoked, []);
});

test('web: when the front door sends Feedback to botdot\'s developers the form says they read it, that its text may be published without personal details and that screenshots never are', async () => {
  for (const shots of [true, false]) {
    const p = page({ session: answer(200, { admin: false, feedback: true, feedbackTo: 'developers', ...(shots ? { feedbackScreenshots: true } : {}) }) });
    await p.ctx.showAdminLink();
    assert.equal(p.button.classList.contains('hidden'), false);
    p.ctx.openFeedback();
    assert.match(p.modal.html, /<p class="muted" id="feedback-to">botdot's developers read it\. Its text may be published without personal details; screenshots never are\. Also sent: which app you use, botdot's version and a random id\. A self-hosted machine adds its own random token, a managed one your account's name and the time\.<\/p>/);
    assert.doesNotMatch(p.modal.html, /The admin of this machine/);
  }
  // An admin page, or an older front door that says nothing, keeps the form as it was.
  for (const session of [answer(200, { feedback: true, feedbackTo: 'admin' }), answer(200, { feedback: true })]) {
    const p = page({ session });
    await p.ctx.showAdminLink();
    p.ctx.openFeedback();
    assert.match(p.modal.html, /The admin of this machine reads it/);
    assert.doesNotMatch(p.modal.html, /developers read it/);
  }
});

const MOVED = [
  { before: 'admin', now: 'developers', reads: /^botdot's developers read it\. Its text may be published/, notice: /^Not sent yet: Feedback now goes to botdot's developers, and they may publish its text\.$/, yes: "Yes, send it to botdot's developers" },
  { before: 'developers', now: 'admin', reads: /^The admin of this machine reads it/, notice: /^Not sent yet: Feedback now goes to the admin of this machine\.$/, yes: 'Yes, send it to the admin of this machine' },
];
// A form whose reader is still the one it named, and whose answers the test queues.
async function opened({ before = 'admin', reports = true } = {}) {
  const answers = [];
  const p = page({
    session: answer(200, { feedback: true, feedbackTo: before, feedbackScreenshots: true, feedbackReports: reports }),
    fetch: (url, opts) => (opts?.method === 'POST' && answers.shift() || answer(201, { ok: true, reports: [] }))(url, opts),
  });
  await p.ctx.showAdminLink();
  p.ctx.openFeedback();
  p.reports = () => p.calls.filter(([url, o]) => url === '/front-door/feedback' && o?.method === 'POST').map(([, o]) => JSON.parse(o.body));
  p.tick = (on) => { p.yes.checked = on; p.yes.onchange(); };
  p.answers = answers;
  return p;
}
// A form with a screenshot whose first Send is refused because Feedback goes to another reader by then.
async function refused({ before, now, reports = false }) {
  const p = await opened({ before, reports });
  p.ctx.addFeedbackShots(p.modal, [file('a.png', 'image/png')]);
  p.answers.push(answer(409, { error: "The front door's own words", feedbackTo: now }));
  await p.ctx.sendFeedback(p.modal);
  return p;
}

test('web: Feedback that goes to another reader since the form was opened is not sent; the form keeps the text and the screenshots, names the new reader where it is seen and read aloud, and sends only after a yes of its own', async () => {
  for (const m of MOVED) {
    const p = await refused(m);
    assert.equal(p.reports()[0].feedbackTo, m.before);
    assert.equal(p.modal.open, true);
    assert.equal(p.form.text.value, 'Approve button does nothing on my phone');
    assert.equal(p.modal._shots.length, 1);
    assert.match(p.reader.textContent, m.reads);
    assert.equal(p.moved.classList.contains('hidden'), false);
    assert.match(p.movedSaid.textContent, m.notice);
    assert.equal(p.yesSaid.textContent, m.yes);
    assert.equal(p.moved.focused, 1, 'focus goes to the question: a screen reader reads it');
    assert.equal(p.moved.seen, 1, 'and it is scrolled into view');
    assert.match(p.modal.html, /id="feedback-moved" role="group" tabindex="-1" aria-labelledby="feedback-moved-said" aria-describedby="feedback-to"/);
    assert.deepEqual(p.toasts, []);
    assert.equal(p.send.disabled, true, 'Send waits for the yes');
    p.tick(true);
    assert.equal(p.send.disabled, false);
    p.tick(false);
    assert.equal(p.send.disabled, true, 'taken back');
    p.tick(true);
    await p.ctx.sendFeedback(p.modal);
    const again = p.reports()[1];
    assert.equal(again.feedbackTo, m.now);
    assert.equal(again.screenshots.length, 1);
    assert.equal(p.modal.open, false);
    p.ctx.openFeedback();
    assert.match(p.modal.html, m.now === 'developers' ? /developers read it/ : /The admin of this machine reads it/);
  }
});

test('web: pressing Send again and again after the refusal sends nothing to the new reader', async () => {
  for (const m of MOVED) {
    const p = await refused(m);
    for (let i = 0; i < 3; i++) await p.ctx.sendFeedback(p.modal);
    assert.equal(p.reports().length, 1, 'only the refused one');
    assert.equal(p.modal.open, true);
  }
  // Both presses before the first answer: one report.
  const p = page();
  p.ctx.openFeedback();
  await Promise.all([p.ctx.sendFeedback(p.modal), p.ctx.sendFeedback(p.modal)]);
  assert.equal(p.calls.length, 1);
});

test('web: a yes is for the reader it names: Feedback that moved once more asks again, and a send that failed keeps the yes', async () => {
  const p = await refused(MOVED[0]);
  p.tick(true);
  p.answers.push(answer(502), answer(409, { error: 'x', feedbackTo: 'admin' }));
  await p.ctx.sendFeedback(p.modal);
  assert.match(p.said.textContent, /Couldn't send \(502\)/);
  assert.equal(p.send.disabled, false);
  await p.ctx.sendFeedback(p.modal);
  assert.equal(p.yes.checked, false);
  assert.equal(p.send.disabled, true);
  assert.match(p.movedSaid.textContent, MOVED[1].notice);
});

test('web: a refusal that comes after the form was closed is said as a toast', async () => {
  const p = page({ fetch: answer(409, { error: 'x', feedbackTo: 'developers' }) });
  p.ctx.openFeedback();
  const sending = p.ctx.sendFeedback(p.modal);
  p.modal.close();
  await sending;
  assert.equal(p.toasts.length, 1);
  assert.match(p.toasts[0][0], MOVED[0].notice);
  assert.equal(p.toasts[0][1], true);
});

test('web: the form sends the reader it named, also when the page has heard of another one since', async () => {
  const p = page();
  p.ctx.openFeedback();
  const later = page({ session: answer(200, { feedback: true, feedbackTo: 'developers' }) });
  p.ctx.fetch = later.ctx.fetch;
  await p.ctx.showAdminLink();
  await p.ctx.sendFeedback(p.modal);
  assert.equal(JSON.parse(later.calls.at(-1)[1].body).feedbackTo, 'admin');
});

// ---------- My reports (#1568) ----------

const REPORTS = [
  { id: 'a'.repeat(32), created: '2026-11-03T10:00:00.000Z', kind: 'bug', text: 'Approve does nothing\non my phone', status: 'fixed', fixedIn: '2026-11-25-the-fix', issue: 'https://github.com/ladrok/bot-dot/issues/1600', note: 'Thanks <b>so</b> much' },
  { id: 'b'.repeat(32), created: '2026-11-01T10:00:00.000Z', kind: 'feature', text: 'A dark theme', status: 'sent' },
];

test('web: My reports is offered in the form only when the front door lists them, and an older front door shows no button', async () => {
  const on = page({ session: answer(200, { feedback: true, feedbackTo: 'developers', feedbackReports: true }) });
  await on.ctx.showAdminLink();
  on.ctx.openFeedback();
  assert.match(on.modal.html, /<button type="button" class="btn ghost left" id="feedback-mine">My reports<\/button>/);
  for (const session of [answer(200, { feedback: true, feedbackTo: 'developers' }), answer(200, { feedback: true, feedbackReports: false }), answer(200, { feedback: true })]) {
    const off = page({ session });
    await off.ctx.showAdminLink();
    off.ctx.openFeedback();
    assert.doesNotMatch(off.modal.html, /My reports/);
  }
});

test('web: My reports lists each report with its status in plain words, the issue as a link opened in a tab of its own and the note as text', async () => {
  const p = page({ fetch: answer(200, { reports: REPORTS }) });
  await p.ctx.openMyReports();
  assert.equal(p.calls.at(-1)[0], '/front-door/feedback');
  assert.match(p.modal.html, /<h2>My reports<\/h2>/);
  const html = p.list.innerHTML;
  assert.match(html, /<b class="my-report-status">Fixed<\/b><span class="muted">Bug · (?:3 Nov|Nov 3)<\/span>/);
  assert.match(html, /<b class="my-report-status">Sent<\/b><span class="muted">Feature request · (?:1 Nov|Nov 1)<\/span>/);
  assert.match(html, /<a href="https:\/\/github\.com\/ladrok\/bot-dot\/issues\/1600" target="_blank" rel="noopener noreferrer">Public issue #1600<\/a>/);
  assert.match(html, /<p class="my-report-note muted">Thanks &lt;b&gt;so&lt;\/b&gt; much<\/p>/, 'the developers\' note is text, never markup');
  assert.doesNotMatch(html, /<b>so<\/b>/);
  assert.equal([...html.matchAll(/<a /g)].length, 1, 'a report with no issue has no link');
  for (const [status, word] of [['seen', 'Seen'], ['wontfix', "Won't fix"]]) {
    const q = page({ fetch: answer(200, { reports: [{ ...REPORTS[1], status }] }) });
    await q.ctx.openMyReports();
    assert.match(q.list.innerHTML, new RegExp(`<b class="my-report-status">${word.replace("'", '&#39;')}</b>`));
  }
});

test('web: My reports makes a link only for a public issue of botdot, and draws the report\'s own words as text', async () => {
  const evil = [{ ...REPORTS[0], text: '<img src=x onerror=alert(1)>', issue: 'javascript:alert(1)', note: '"><script>x</script>' }, { ...REPORTS[1], issue: 'https://github.com/other/repo/issues/1' }, { ...REPORTS[1], issue: 'https://github.com/Kordal/bot-dot/issues/1"onmouseover="x' }];
  const p = page({ fetch: answer(200, { reports: evil }) });
  await p.ctx.openMyReports();
  assert.doesNotMatch(p.list.innerHTML, /<a /);
  assert.doesNotMatch(p.list.innerHTML, /<img|<script/);
  assert.match(p.list.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('web: a report kept with the link of the repository\'s earlier owner is still a link', async () => {
  const p = page({ fetch: answer(200, { reports: [{ ...REPORTS[0], issue: 'https://github.com/Kordal/bot-dot/issues/12' }] }) });
  await p.ctx.openMyReports();
  assert.match(p.list.innerHTML, /<a href="https:\/\/github\.com\/Kordal\/bot-dot\/issues\/12" target="_blank" rel="noopener noreferrer">Public issue #12<\/a>/);
});

test('web: My reports says when there are none, and why a list could not be loaded', async () => {
  const none = page({ fetch: answer(200, { reports: [] }) });
  await none.ctx.openMyReports();
  assert.match(none.list.innerHTML, /You have not sent any report yet\./);
  const missing = page({ fetch: answer(404, { error: 'Not found' }) });
  await missing.ctx.openMyReports();
  assert.match(missing.list.innerHTML, /Not found/);
  const odd = page({ fetch: answer(502) });
  await odd.ctx.openMyReports();
  assert.match(odd.list.innerHTML, /Couldn&#39;t load your reports \(502\)\./);
  const down = page({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await down.ctx.openMyReports();
  assert.match(down.list.innerHTML, /Couldn&#39;t load your reports: can&#39;t reach botdot\./);
});

test('web: going to My reports and back keeps what was typed in the form', async () => {
  const p = page({ session: answer(200, { feedback: true, feedbackTo: 'developers', feedbackReports: true }), fetch: answer(200, { reports: REPORTS }), kind: 'feature', text: 'Half written' });
  await p.ctx.showAdminLink();
  p.ctx.openFeedback();
  p.mineButton.onclick();
  assert.doesNotMatch(p.modal.html, /id="feedback-form"/, 'the form gives way to the list');
  assert.match(p.modal.html, /My reports/);
  p.newButton.onclick();
  assert.match(p.modal.html, /id="feedback-form"/, 'Send feedback opens the form again');
  assert.equal(p.form.text.value, 'Half written');
});

async function asksAgain(p, sent, moved = MOVED[0]) {
  assert.equal(p.form.text.value, 'Approve button does nothing on my phone', 'what was typed is back');
  assert.equal(p.moved.classList.contains('hidden'), false, 'and so is the question');
  assert.match(p.movedSaid.textContent, moved.notice);
  assert.equal(p.send.disabled, true);
  await p.ctx.sendFeedback(p.modal);
  assert.equal(p.reports().length, sent, 'Send sends nothing');
  p.tick(true);
  await p.ctx.sendFeedback(p.modal);
  assert.equal(p.reports().length, sent + 1);
  assert.equal(p.reports().at(-1).feedbackTo, moved.now);
}

// Ways to leave the form, and to come back to it.
const AWAY = {
  reports: [(p) => p.mineButton.onclick(), (p) => p.newButton.onclick()],
  close: [(p) => p.modal.close(), (p) => p.ctx.openFeedback()],
};
const LEAVE = Object.fromEntries(Object.entries(AWAY).map(([name, [away, back]]) => [name, (p) => { away(p); back(p); }]));
// Send, with the answer held back: `reply(answer)` gives it, once the test has done what the owner does meanwhile.
async function held(p) {
  let give;
  p.answers.push(() => new Promise((r) => { give = (a) => r(a()); }));
  const sending = p.ctx.sendFeedback(p.modal);
  await new Promise((r) => setImmediate(r));
  return async (a) => { give(a); await sending; };
}
const moves = (m) => answer(409, { error: 'x', feedbackTo: m.now });
const nextIsEmpty = (p) => {
  p.ctx.openFeedback();
  assert.equal(p.form.text.value, '', 'sent: the next form is empty');
  assert.equal(p.moved.classList.contains('hidden'), true, 'and asks nothing');
  assert.equal(p.send.disabled, false);
};

test('web: the question about a new reader is still there after My reports and back, and after the form was closed', async () => {
  for (const m of MOVED) for (const leave of Object.values(LEAVE)) {
    const p = await refused({ ...m, reports: true });
    p.tick(true); // a yes that was not sent with is asked for again
    leave(p);
    leave(p);
    await asksAgain(p, 1, m);
    nextIsEmpty(p);
  }
});

test('web: a refusal is asked about whenever it comes: in My reports, in the form opened again, or with the form closed', async () => {
  for (const m of MOVED) for (const [when, go] of Object.entries({
    'in My reports': AWAY.reports,
    'in the form opened again': [LEAVE.reports, () => {}],
    'in the form opened again, left once more': [LEAVE.reports, LEAVE.reports],
    'in the form opened again, closed and opened': [LEAVE.reports, LEAVE.close],
    'with the form closed': AWAY.close,
    'in the form closed and opened': [LEAVE.close, LEAVE.reports],
  })) {
    const p = await opened(m);
    const reply = await held(p);
    go[0](p);
    await reply(moves(m));
    go[1](p);
    await asksAgain(p, 1, m).catch((err) => { err.message = `${when}: ${err.message}`; throw err; });
    nextIsEmpty(p);
  }
});

test('web: a refusal of a report the owner had said yes to asks about the reader it names, wherever it finds them', async () => {
  for (const leave of Object.values(LEAVE)) for (const leftFirst of [true, false]) {
    const p = await refused({ ...MOVED[0], reports: true });
    p.tick(true);
    const reply = await held(p);
    if (leftFirst) leave(p);
    await reply(moves(MOVED[1])); // back to the reader the form named first
    if (!leftFirst) leave(p);
    await asksAgain(p, 2, MOVED[1]);
  }
});

test('web: a form that comes back asks when the page has heard of another reader meanwhile, with nothing sent', async () => {
  const p = await opened();
  p.mineButton.onclick();
  const later = page({ session: answer(200, { feedback: true, feedbackTo: 'developers' }) });
  const own = p.ctx.fetch;
  p.ctx.fetch = later.ctx.fetch;
  await p.ctx.showAdminLink();
  p.ctx.fetch = own;
  p.newButton.onclick();
  await asksAgain(p, 0);
});

test('web: a report on its way is not sent again from the form opened meanwhile, which closes once the report went', async () => {
  for (const asked of [true, false]) for (const [name, leave] of Object.entries(LEAVE)) {
    const p = asked ? await refused({ ...MOVED[0], reports: true }) : await opened();
    if (asked) p.tick(true);
    const sent = p.reports().length;
    const reply = await held(p);
    leave(p);
    assert.equal(p.form.text.value, 'Approve button does nothing on my phone', name);
    assert.equal(p.send.disabled, true);
    assert.equal(p.form.text.readOnly, true, 'nothing typed now would go');
    await p.ctx.sendFeedback(p.modal);
    await reply(answer(201, { ok: true }));
    assert.equal(p.reports().length, sent + 1, 'one report');
    assert.equal(p.modal.open, false);
    assert.deepEqual(p.toasts.map(([t]) => t), ['Sent']);
    nextIsEmpty(p);
  }
});

test('web: a report that went while its form was left is not in the next form', async () => {
  for (const [away, back] of Object.values(AWAY)) {
    const p = await opened();
    const reply = await held(p);
    away(p);
    await reply(answer(201, { ok: true }));
    back(p);
    assert.equal(p.form.text.value, '');
    assert.equal(p.send.disabled, false);
  }
});

test('web: a report that could not be sent is still there, in the form opened meanwhile or later, and can be sent again', async () => {
  for (const leave of Object.values(LEAVE)) for (const leftFirst of [true, false]) {
    const p = await refused({ ...MOVED[0], reports: true });
    p.tick(true);
    const reply = await held(p);
    if (leftFirst) leave(p); else p.modal.close();
    await reply(answer(502));
    if (leftFirst) assert.match(p.said.textContent, /Couldn't send \(502\)/); else p.ctx.openFeedback();
    assert.equal(p.form.text.value, 'Approve button does nothing on my phone');
    assert.equal(p.form.text.readOnly, false);
    assert.equal(p.send.disabled, false, 'the yes was for this reader, and sent with');
    await p.ctx.sendFeedback(p.modal);
    assert.deepEqual(p.reports().map((b) => b.feedbackTo), ['admin', 'developers', 'developers']);
    nextIsEmpty(p);
  }
});

test('web: nothing in the form can be changed while its report is on its way, for it would not go', async () => {
  for (const leave of [() => {}, ...Object.values(LEAVE)]) {
    const p = await refused({ ...MOVED[0], reports: true });
    p.tick(true);
    const reply = await held(p);
    leave(p);
    const locked = () => [p.form.text.readOnly, p.yes.disabled, p.send.disabled, p.add.disabled, ...p.kinds.map((k) => k.disabled), ...p.shots.drawn.map((b) => b.disabled)];
    assert.deepEqual(locked(), Array(7).fill(true));
    await reply(answer(502));
    assert.deepEqual(locked(), Array(7).fill(false));
  }
});

test('web: an answer that comes before the browser tells of the close keeps the draft too', async () => {
  for (const [a, m] of [[moves(MOVED[0]), MOVED[0]], [answer(502), null]]) {
    const p = await opened();
    const reply = await held(p);
    p.late = true;
    p.modal.close();
    await reply(a);
    await p.tell();
    p.ctx.openFeedback();
    if (m) await asksAgain(p, 1, m); else assert.equal(p.form.text.value, 'Approve button does nothing on my phone');
  }
});

test('web: the screenshots come back with the text', async () => {
  for (const leave of Object.values(LEAVE)) {
    const p = await refused({ ...MOVED[0], reports: true });
    leave(p);
    assert.match(p.shots.innerHTML, /blob:a\.png/);
    assert.equal(p.shots.classList.contains('hidden'), false);
    p.tick(true);
    await p.ctx.sendFeedback(p.modal);
    assert.equal(p.reports()[1].screenshots.length, 1);
    assert.equal(p.urls.revoked.length, p.urls.made.length, 'each preview is let go');
    p.ctx.openFeedback();
    assert.equal(p.modal._shots.length, 0);
  }
});

test('web: a close told late, as browsers do, is not taken for the close of the form that came after it', async () => {
  const p = await refused({ ...MOVED[0], reports: true });
  p.late = true;
  p.mineButton.onclick();
  await p.tell();
  p.newButton.onclick();
  await p.tell(); // My reports closed, with the form open again
  assert.equal(p.urls.made.length - p.urls.revoked.length, 1, 'its preview is still shown');
  p.form.text.value += ', nor on my tablet';
  p.modal.close();
  await p.tell(); // and now the form itself
  p.ctx.openFeedback();
  assert.match(p.form.text.value, /nor on my tablet$/, 'what was typed after that close is kept');
  p.form.text.value = 'Approve button does nothing on my phone';
  await asksAgain(p, 1);
  await p.tell();
  nextIsEmpty(p);
});

test('web: a form closed with no question open starts empty the next time, as before', async () => {
  const p = page();
  p.ctx.openFeedback();
  p.modal.close();
  nextIsEmpty(p);
});

test('web: a draft is dropped on sign-out, and stays when the sign-out failed', async () => {
  for (const [status, kept] of [[200, false], [401, false], [500, true]]) {
    const p = await refused({ ...MOVED[0], reports: true });
    p.modal.close();
    p.answers.push(answer(status, {}));
    await p.ctx.signOutVia('/sign-out');
    p.ctx.openFeedback();
    assert.equal(p.form.text.value, kept ? 'Approve button does nothing on my phone' : '', String(status));
  }
  // The answer to a report sent before it leaves the next form alone.
  const p = await opened();
  const reply = await held(p);
  p.modal.close();
  await p.ctx.signOutVia('/sign-out');
  p.ctx.openFeedback();
  p.form.text.value = 'Another report';
  await reply(answer(201, { ok: true }));
  assert.equal(p.modal.open, true);
  assert.equal(p.form.text.value, 'Another report');
});

// ---------- the Fixed notice (#1569) ----------

const FIXED = { id: 'c'.repeat(32), created: '2026-11-03T10:00:00.000Z', kind: 'bug', text: 'Approve does nothing on my phone', status: 'fixed', fixedIn: '2026-11-25-the-fix', fixed: true };
const NOTICE = { session: answer(200, { feedback: true, feedbackTo: 'developers', feedbackReports: true }) };
const seenCalls = (p) => p.calls.filter(([url, opts]) => /fixed-seen$/.test(url) && opts?.method === 'POST');

test('web: a fixed report not yet seen is said once as "Fixed: your report from 3 Nov" with the first words of its text', async () => {
  const p = page({ ...NOTICE, fetch: answer(200, { reports: [FIXED, REPORTS[1]] }) });
  await p.ctx.showAdminLink();
  await new Promise((r) => setImmediate(r));
  assert.match(p.modal.html, /<h2>Fixed<\/h2>/);
  assert.match(p.modal.html, /<h3>Fixed: your report from (?:3 Nov|Nov 3)<\/h3><p>Approve does nothing on my phone<\/p>/);
  assert.doesNotMatch(p.modal.html, /A dark theme/, 'a report that is not fixed has no notice');
  assert.equal(seenCalls(p).length, 0, 'closed only when the owner closes it');
  p.modal.close();
  assert.deepEqual(seenCalls(p).map(([url]) => url), [`/front-door/feedback/${FIXED.id}/fixed-seen`]);
  assert.equal(seenCalls(p)[0][1].headers['X-Bot-Dot'], '1');
});

test('web: no notice for a report already seen, one the account does not run the fix of yet, or one fixed with no note of the fix; an older front door asks nothing', async () => {
  const none = [{ ...FIXED, fixedSeen: true }, { ...FIXED, id: 'd'.repeat(32), fixed: undefined }, { ...FIXED, id: 'e'.repeat(32), fixedIn: undefined, fixed: undefined }, { ...FIXED, id: 'f'.repeat(32), fixed: 'true' }];
  const p = page({ ...NOTICE, fetch: answer(200, { reports: none }) });
  await p.ctx.showAdminLink();
  await new Promise((r) => setImmediate(r));
  assert.equal(p.modal.open, false);
  const older = page({ session: answer(200, { feedback: true, feedbackTo: 'developers' }), fetch: answer(200, { reports: [FIXED] }) });
  await older.ctx.showAdminLink();
  await new Promise((r) => setImmediate(r));
  assert.equal(older.modal.open, false);
  assert.equal(older.calls.filter(([url]) => url === '/front-door/feedback').length, 0, 'no My reports, so no route to ask');
  const down = page({ ...NOTICE, fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await down.ctx.showAdminLink();
  await new Promise((r) => setImmediate(r));
  assert.equal(down.modal.open, false);
});

test('web: the notice waits while another dialog is open, and is said once however often the page asks', async () => {
  const p = page({ ...NOTICE, fetch: answer(200, { reports: [FIXED] }) });
  p.modal.open = true;
  await p.ctx.showAdminLink();
  await p.ctx.showFixedNotice();
  assert.equal(p.modal.html, undefined, 'the open dialog is left alone');
  assert.equal(p.timers.length, 1, 'asked once, put off once');
  p.modal.open = false;
  p.timers.shift()();
  assert.match(p.modal.html, /Fixed: your report from/);
  p.modal.close();
  await p.ctx.showFixedNotice();
  assert.equal(p.modal.open, false, 'not again in this page');
});

test('web: the notice draws a long text as its first words and a report\'s words as text, never as markup', async () => {
  const long = `${'word '.repeat(40)}end`;
  const p = page({ ...NOTICE, fetch: answer(200, { reports: [{ ...FIXED, text: `<img src=x onerror=alert(1)> ${long}` }] }) });
  await p.ctx.showAdminLink();
  await new Promise((r) => setImmediate(r));
  assert.match(p.modal.html, /<p>&lt;img src=x onerror=alert\(1\)&gt; word word/);
  assert.match(p.modal.html, /word…<\/p>/, 'cut at a word, with an ellipsis');
  assert.doesNotMatch(p.modal.html, /<img/);
  assert.doesNotMatch(p.modal.html, /end/);
});
