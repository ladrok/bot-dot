// The document viewer on the web page (#251): a tap on a file chip opens public/viewer.js's viewer instead of a
// download, Markdown is drawn by the chat's own md() so HTML in a file stays text, a CSV is a table to sort and
// search, and a path in a bot's reply is a link (filePaths and linkPaths in public/app.js, against the cases the
// Android app shares, test/fixtures/file-paths.json), never one in a code block.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { cut, read, esc, element, words } = require('./web-page');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'file-paths.json'), 'utf8'));

// md() and the links of a reply, cut out of app.js, with the features the server named.
function chat(features = ['document-viewer']) {
  const ctx = vm.createContext({ ...words, URL, esc, state: { features } });
  vm.runInContext(`${cut('function md(', 'function linkifyChat(root)')}
    Object.assign(this, { md, filePaths, isFilePath, linkPaths });`, ctx);
  return ctx;
}

for (const c of fixture.cases) {
  test(`web: file paths in ${JSON.stringify(c.text)}`, () => {
    const found = JSON.parse(JSON.stringify(chat().filePaths(c.text)));
    assert.deepEqual(found.map((f) => f.text), c.paths);
    for (const f of found) assert.equal(c.text.slice(f.index, f.index + f.text.length), f.text);
  });
}
test('web: a `code` span is a path only when it is exactly one', () => {
  const page = chat();
  for (const [text, yes] of fixture.code) assert.equal(page.isFilePath(text), yes, text);
});

test("web: a path in a bot's reply becomes a link to open it, a path in a code block does not", () => {
  const page = chat();
  const reply = 'Saved to /workspace/news/report.md and `out/raw.csv`. A folder /workspace/news/ stays.\n\n```\ncat /workspace/news/secret.md\n```';
  const html = page.md(reply, 'news');
  const links = [...html.matchAll(/<a class="file-path" href="([^"]+)" data-view="([^"]+)"/g)].map((m) => m[2]);
  assert.deepEqual(links, ['/bots/news/path?path=%2Fworkspace%2Fnews%2Freport.md', '/bots/news/path?path=out%2Fraw.csv']);
  assert.match(html, /<pre><code>cat \/workspace\/news\/secret\.md<\/code><\/pre>/, 'the code block stays as it was');
  assert.match(html, /href="\/api\/bots\/news\/path\?path=%2Fworkspace%2Fnews%2Freport\.md"/, 'without the viewer, the link downloads');
  assert.match(html, /title="Open report\.md"/);
  // A server without the viewer: no links.
  const old = chat([]);
  assert.doesNotMatch(old.md(reply, 'news'), /file-path/);
});

test('web: a delegated reply keeps cards and attachments and does not look for files in the asking bot’s folder', () => {
  const ctx = chat();
  const unread = vm.createContext({});
  vm.runInContext(read('unread.js'), unread);
  Object.assign(ctx, require('./web-page').noDrafts, {
    Unread: unread.Unread, msgTime: () => '09:14', copyBtn: () => '', learnedChips: () => '', dur: () => '',
    filesHTML: () => '', notesFoldHTML: () => '', escMentions: esc, choicesHTML: () => '', questionsHTML: () => '',
    sentTo: () => [], sender: () => null, $$: () => [],
  });
  vm.runInContext(`${read('products.js')}
    ${read('answer-view.js')}
    ${read('answer-text.js')}
    ${read('answer-view-draw.js')}
    ${cut('const fileHref = ', '// Files botdot already has')}
    ${cut('function botThreadHTML(bot, runs, newFirst = null) {', '// The notes other bots left for a bot')}
    this.botThreadHTML = botThreadHTML; this.AnswerViews = AnswerViews;`, ctx);
  ctx.AnswerViews.use(require('../lib/ui-catalog.json'));
  const bot = { id: 'manager', name: 'Manager' };
  const prose = 'Ready: \`03-setup.png\`. Waiting for \`04-pending.png\`.';
  const products = '\n\n\`\`\`products\n[{"name":"Desk","url":"https://shop.example/desk"}]\n\`\`\`';
  const view = { alt: 'Preview', root: { type: 'stack', children: [
    { type: 'image', src: '03-setup.png', alt: 'Setup' },
    { type: 'gallery', items: [{ src: 'out/preview.png', alt: 'Preview' }, { src: 'https://example.com/image.png', alt: 'Web image' }] },
    { type: 'file', src: '04-pending.png', title: 'Pending file' },
    { type: 'audio', src: 'out/voice.mp3', title: 'Voice' },
    { type: 'video', src: 'out/demo.mp4', alt: 'Demo' },
  ] } };
  const views = ['', '', '```ui', JSON.stringify(view), '```'].join('\n');
  const reply = { id: 'follow', botId: bot.id, trigger: 'replies', status: 'success', result: prose + products,
    files: [{ file: 'qa-run/03-setup.png', name: '03-setup.png', size: 68 }], linkFilePaths: false };
  const html = ctx.botThreadHTML(bot, [reply]);
  assert.match(html, /data-view="\/files\/qa-run\/03-setup\.png"/);
  assert.match(html, /<code>04-pending\.png<\/code>/);
  assert.doesNotMatch(html, /\/bots\/manager\/path/);
  assert.match(html, /data-product-save="manager"/);
  const withView = ctx.botThreadHTML(bot, [{ ...reply, result: reply.result + views }]);
  assert.match(withView, /data-product-save="manager"/);
  assert.match(withView, /<img[^>]+src="\/api\/files\/qa-run\/03-setup\.png"/);
  assert.match(withView, /<img[^>]+src="\/api\/product-image\?url=https%3A%2F%2Fexample\.com%2Fimage\.png"/);
  assert.match(withView, /<span class="av-missing">Pending file<\/span>/);
  assert.doesNotMatch(withView, /\/bots\/manager\/path/);
  assert.doesNotMatch(withView, /class="file-path"/);
  const older = ctx.botThreadHTML(bot, [{ ...reply, result: reply.result + views, linkFilePaths: undefined }]);
  assert.match(older, /class="file-path" href="\/api\/bots\/manager\/path\?path=04-pending\.png/);
  assert.match(older, /<img[^>]+src="\/api\/bots\/manager\/path\?path=out%2Fpreview\.png"/);
});

// The viewer: viewer.js run against stand-ins, with what botdot answers for each path.
function viewer(answers, { features = ['document-viewer'], board = false } = {}) {
  const md = chat().md;
  const box = element({}, { classes: ['hidden'] });
  const row = element(); const main = element();
  const listeners = {};
  const calls = [];
  const ctx = vm.createContext({
    ...words, state: { features, bots: [{ id: 'news', name: 'News Monitor' }], view: 'bot', botId: 'news' },
    esc, md, msgTime: () => '09:14', fmtSize: (n) => `${n} B`, toast() {}, copyText: async () => true, encodeURIComponent,
    $: (sel) => ({ '#doc-viewer': box, '#chat-row': row, '.main': main, '#app.place-company.proj-chat': board ? row : null }[sel] || null),
    matchMedia: () => ({ matches: board }),
    api: async (p, opts = {}) => { calls.push([p, opts.method || 'GET']); const a = answers[p]; if (a instanceof Error || a?.constructor?.name === 'Error') throw a; if (a === undefined) throw Object.assign(new Error('not found'), { status: 404 }); return a; },
    document: { addEventListener: (type, fn) => (listeners[type] ||= []).push(fn) },
  });
  vm.runInContext(`${read('viewer.js')}
;this.DocViewer = DocViewer;`, ctx);
  // A click on an element that holds `data` (its data-view attributes), as the page's capture listener sees it.
  const click = async (data) => {
    const el = { dataset: data };
    const e = { target: { closest: (sel) => (sel === '[data-view]' ? el : null) }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    for (const fn of listeners.click) fn(e);
    await new Promise((r) => setImmediate(r));
    return e;
  };
  return { ctx, box, row, calls, click, listeners };
}

const REPORT = { name: 'weekly-report.md', size: 12000, at: '2026-10-21T09:14:00Z', kind: 'markdown', type: 'text/markdown', truncated: false, text: '# Weekly report\n\n<script>alert(1)</script>\n\n- **EU AI rules** take effect\n- [x] ~~draft~~ sent' };

test('web: a file chip opens the viewer, which draws Markdown with the chat\'s renderer and runs no HTML from the file', async () => {
  const v = viewer({ '/files/r1/weekly-report.md?view=1': REPORT });
  const e = await v.click({ view: '/files/r1/weekly-report.md', viewName: 'weekly-report.md' });
  assert.ok(e.prevented && e.stopped, 'no download, and no other handler');
  assert.deepEqual(v.calls, [['/files/r1/weekly-report.md?view=1', 'GET']]);
  assert.equal(v.box.classList.contains('hidden'), false);
  assert.equal(v.row.classList.contains('with-viewer'), true);
  const html = v.box.innerHTML;
  assert.match(html, /<b>weekly-report\.md<\/b><span>From News Monitor · 12000 B · 09:14<\/span>/);
  assert.match(html, /<h1>Weekly report<\/h1>/);
  assert.match(html, /<strong>EU AI rules<\/strong>/);
  assert.match(html, /<li class="task"><input type="checkbox" disabled checked> <del>draft<\/del> sent<\/li>/, 'a task and a strikethrough too (#267)');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, 'the file\'s HTML is text');
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /aria-label="Open in full window"/);
  assert.match(html, /href="\/api\/files\/r1\/weekly-report\.md" download="weekly-report\.md"/);
  // Source: its text with line numbers, still escaped.
  v.ctx.DocViewer.now().mode = 'source';
  const src = v.ctx.DocViewer.html(v.ctx.DocViewer.now());
  assert.match(src, /<ol class="dv-lines"><li># Weekly report<\/li><li> <\/li><li>&lt;script&gt;/);
});

test('web: without the viewer on the server, a chip downloads as before', async () => {
  const v = viewer({}, { features: [] });
  const e = await v.click({ view: '/files/r1/a.md', viewName: 'a.md' });
  assert.equal(e.prevented, false);
  assert.deepEqual(v.calls, []);
});

test('web: a CSV is a table with its rows and columns counted, sorted by a column, and searched', async () => {
  const csv = { name: 'sources.csv', size: 300, at: null, kind: 'csv', type: 'text/csv', truncated: false, text: 'source,stories,note\nReuters,6,"big, fast"\nLocal paper,12,"says ""hi"""\nBlogs,3,x\n' };
  const v = viewer({ '/files/r1/sources.csv?view=1': csv });
  await v.click({ view: '/files/r1/sources.csv', viewName: 'sources.csv' });
  const D = v.ctx.DocViewer;
  let html = v.box.innerHTML;
  assert.match(html, /3 rows · 3 columns/);
  assert.match(html, /placeholder="Find in table"/);
  assert.match(html, /<td>big, fast<\/td>/, 'a quoted comma stays in its cell');
  assert.match(html, /<td>says &quot;hi&quot;<\/td>/);
  const order = (h) => [...h.matchAll(/<tr><td class="dv-n">(\d+)<\/td><td>([^<]*)<\/td>/g)].map((m) => m[2]);
  assert.deepEqual(order(html), ['Reuters', 'Local paper', 'Blogs']);
  D.now().sort = { col: 1, dir: 1 };
  assert.deepEqual(order(D.html(D.now())), ['Blogs', 'Reuters', 'Local paper'], 'by number, not by text');
  D.now().sort = null; D.now().find = 'paper';
  html = D.html(D.now());
  assert.deepEqual(order(html), ['Local paper']);
  D.now().mode = 'source';
  assert.match(D.html(D.now()), /<li>source,stories,note<\/li>/);
  assert.deepEqual(JSON.parse(JSON.stringify(D.csvRows('a;b\r\n1;2', ';'))), [['a', 'b'], ['1', '2']]);
});

// The page's own api(), cut out of app.js, against one answer of botdot.
async function apiError(status, body) {
  const ctx = vm.createContext({ fetch: async () => ({ ok: false, status, json: async () => body }), setAway: () => {}, location: {}, JSON });
  vm.runInContext(`${cut('async function api(path, opts = {})', 'function esc(s)')}\nthis.api = api;`, ctx);
  return ctx.api('/x').then(() => null, (e) => e);
}

test('web: the states: gone, too large, no preview, and a computer that is off with a way to start it', async () => {
  // The server's word for the state reaches the viewer through the page's api().
  const off = await apiError(409, { error: 'The computer is off.', state: 'computer-off' });
  assert.equal(off.state, 'computer-off');
  assert.equal(off.status, 409);
  assert.equal((await apiError(500, { error: 'No.' })).state, undefined);
  const big = { ...REPORT, kind: 'text', name: 'all.log', truncated: true, text: 'a\nb' };
  const pdf = { name: 'contract.pdf', size: 9, at: null, kind: 'none', type: 'application/pdf', truncated: false };
  const v = viewer({ '/bots/news/path?path=x.log&view=1': big, '/files/r1/contract.pdf?view=1': pdf, '/bots/news/path?path=%2Fworkspace%2Fa.md&view=1': off });
  await v.click({ view: '/files/r1/gone.md', viewName: 'gone.md' });
  assert.match(v.box.innerHTML, /File not found/);
  await v.click({ view: '/bots/news/path?path=x.log', viewName: 'x.log', viewBot: 'news' });
  assert.match(v.box.innerHTML, /Too large to show whole\.<\/b> Showing its start/);
  await v.click({ view: '/files/r1/contract.pdf', viewName: 'contract.pdf' });
  assert.match(v.box.innerHTML, /<iframe class="dv-pdf" src="\/api\/files\/r1\/contract\.pdf" title="contract\.pdf"><\/iframe>/, "a PDF is drawn by the browser's own viewer");
  assert.match(v.box.innerHTML, /href="\/api\/files\/r1\/contract\.pdf" download="contract\.pdf"/, 'its Download downloads');
  assert.doesNotMatch(v.box.innerHTML, /No preview/);
  // Open in full window keeps the frame, so the PDF stays on the page it was on.
  v.ctx.DocViewer.now().full = true;
  assert.match(v.ctx.DocViewer.html(v.ctx.DocViewer.now()), /dv-frame-body/);
  // A browser with no PDF viewer (a phone's): no preview, and Download opens it in a tab, which hands it to the phone.
  v.ctx.navigator = { pdfViewerEnabled: false };
  await v.click({ view: '/files/r1/contract.pdf', viewName: 'contract.pdf' });
  assert.match(v.box.innerHTML, /No preview for this kind of file/);
  assert.match(v.box.innerHTML, /href="\/api\/files\/r1\/contract\.pdf" target="_blank"/);
  delete v.ctx.navigator;
  await v.click({ view: '/bots/news/path?path=%2Fworkspace%2Fa.md', viewName: 'a.md', viewBot: 'news' });
  assert.match(v.box.innerHTML, /The computer is off/);
  assert.match(v.box.innerHTML, /data-dv="start">Start the computer</);
  assert.ok(!v.calls.some(([p]) => p.includes('/computer')), 'nothing started by opening it');
  // A file on the computer over 1 MB: no Download, which botdot would refuse.
  const huge = { name: 'screen.png', size: 3e6, at: null, kind: 'none', type: 'image/png', truncated: false, downloadable: false };
  const h = viewer({ '/bots/news/path?path=%2Fhome%2Fbox%2Fscreen.png&view=1': huge });
  await h.click({ view: '/bots/news/path?path=%2Fhome%2Fbox%2Fscreen.png', viewName: 'screen.png', viewBot: 'news' });
  assert.match(h.box.innerHTML, /Too large to bring out of the computer/);
  assert.doesNotMatch(h.box.innerHTML, /Download/);
});

// The settings panel and an open file take one place in the chat's row (viewer.js, `inFront`; app.js show() and
// setPanel call it): the one asked for last is shown, and the other waits.
test('web: a panel asked for while a file is open takes its place, and the file waits and comes back with the panel closed', async () => {
  const v = viewer({ '/files/r1/weekly-report.md?view=1': REPORT });
  await v.click({ view: '/files/r1/weekly-report.md', viewName: 'weekly-report.md' });
  const { DocViewer } = v.ctx;
  assert.ok(v.row.classList.contains('with-viewer') && !v.box.classList.contains('hidden'), 'the file is shown, the panel waits (css)');
  DocViewer.inFront(true); // the figure and name in the chat head, a settings link
  assert.ok(v.box.classList.contains('hidden'), 'the viewer gives its place');
  assert.ok(!v.row.classList.contains('with-viewer'), 'so the panel is no longer hidden by it');
  assert.equal(DocViewer.now()?.name, 'weekly-report.md', 'the file is not lost');
  DocViewer.inFront(false); // the panel closed
  assert.ok(!v.box.classList.contains('hidden') && v.row.classList.contains('with-viewer'), 'the file is back');
  assert.match(v.box.innerHTML, /Weekly report/, 'as it was');
});

test('web: a file opened while the panel is open is shown; a file in full window gives the row to the panel that comes after it', async () => {
  const v = viewer({ '/files/r1/weekly-report.md?view=1': REPORT });
  const { DocViewer } = v.ctx;
  DocViewer.inFront(true); // the panel was open first
  await v.click({ view: '/files/r1/weekly-report.md', viewName: 'weekly-report.md' });
  assert.ok(v.row.classList.contains('with-viewer') && !v.box.classList.contains('hidden'), 'the file asked for last is in front');
  assert.equal(DocViewer.coversPanel(), true);
  DocViewer.now().full = true; // "Open in full window" (act, 'full') draws again
  DocViewer.inFront(false);
  DocViewer.inFront(true);
  assert.ok(!v.row.classList.contains('viewer-full'), 'a file in full window does not hide the chat of the panel that came after it');
  DocViewer.inFront(false);
  assert.ok(v.row.classList.contains('viewer-full'), 'and fills the row again when the panel is closed');
  DocViewer.close();
  assert.ok(v.box.classList.contains('hidden') && !v.row.classList.contains('with-viewer'));
});

test("web: the file waits behind the panel's figure and name only in the chat's row, not on the project's board", async () => {
  const v = viewer({ '/files/r1/weekly-report.md?view=1': REPORT }, { board: true });
  await v.click({ view: '/files/r1/weekly-report.md', viewName: 'weekly-report.md' });
  v.ctx.DocViewer.inFront(true);
  assert.ok(!v.box.classList.contains('hidden'), 'the board keeps the file beside the chat, and the panel too');
  assert.equal(v.ctx.DocViewer.coversPanel(), false);
});

test('web: the figure and name bring an open panel that a file hides in front, and close it when it is in front', () => {
  const calls = [];
  const ctx = vm.createContext({
    panelPage: () => 'botsettings', state: {}, Panel: { next: (s, r) => ({ asked: r }) }, show: (to) => calls.push(['show', to.asked]),
    DocViewer: { coversPanel: () => ctx.covered, inFront: (on) => calls.push(['front', on]) },
  });
  vm.runInContext(`${cut('function setPanel(what)', 'function leaveBot()')}
    this.setPanel = setPanel;`, ctx);
  ctx.covered = true;
  ctx.setPanel('toggle');
  assert.deepEqual(calls.splice(0), [['front', true]], 'a file hides the panel: it comes forward, and stays open');
  ctx.covered = false;
  ctx.setPanel('toggle');
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['show', { panel: 'toggle' }]]);
  ctx.covered = true;
  ctx.setPanel('close');
  assert.deepEqual(JSON.parse(JSON.stringify(calls.splice(0))), [['show', { panel: 'close' }]], 'its own close button always closes');
});
