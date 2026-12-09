// Comments on a bot's file, by its real place, on the web page (ADR 329, #2117; public/file-comments.js): every way the
// viewer opens a file of the bot's folder or of a project the bot is in gives the same place, so the same comments: a chip
// in the bot's chat (public/file-mentions.js), the Files panel (public/files.js) and a path in a reply, whose real place the
// server says in the view. A file on the computer takes none. The addresses are the ones the page's own code builds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc, words } = require('./web-page');

const FEATURES = ['document-viewer', 'file-comments', 'file-comments-places', 'file-mentions', 'files-explorer', 'projects'];
const BOT = { id: 'qa', name: 'QA Tester', color: '#2f9e6e', computer: 'linux' };
const FILE = 'reports/qa.md';

function pages(features = FEATURES, answers = {}) {
  const opened = [];
  const calls = [];
  const ctx = vm.createContext({
    ...words, esc, String, Date, Math, Promise, setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, URLSearchParams, JSON,
    state: { features, bots: [BOT], computers: {} }, msgTime: () => '09:14', localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }),
    document: { createElement: () => ({ innerHTML: '', firstChild: null, childNodes: [] }), getElementById: () => null, body: null, addEventListener() {} },
    toast() {}, askFirst: async () => true, askName: async () => null, fmtSize: (n) => `${n} B`,
    DocViewer: { open: (o) => { opened.push(o); }, isPdf: () => false, now: () => null },
    api: async (u, o = {}) => {
      calls.push([u, o.method || 'GET', o.body]);
      const hit = Object.keys(answers).find((k) => `${o.method || 'GET'} ${u}` === k);
      if (hit) return answers[hit];
      if (u.includes('/workspace?')) return { root: 'server', path: '', more: 0, readOnly: false, entries: [{ name: 'qa.md', path: FILE, type: 'file', size: 20, at: '2026-12-08T07:00:00Z' }] };
      return {};
    },
  });
  vm.runInContext(`${read('mentions.js')}\n${read('file-mentions.js')}\n${read('files.js')}\n${read('file-comments.js')}\nthis.FileMentions = FileMentions; this.Files = Files; this.FileComments = FileComments;`, ctx);
  return { ctx, opened, calls, FM: ctx.FileMentions, Files: ctx.Files, FC: ctx.FileComments };
}
const plain = (x) => JSON.parse(JSON.stringify(x));
// The viewer's file as it is once read: Markdown, shown rendered.
const viewing = (src, view = {}) => ({ src, name: 'qa.md', mode: 'rendered', page: null, view: { kind: 'markdown', text: '# x', ...view } });
// A chip in the bot's chat: the address its data-view carries.
const chip = (FM, f) => {
  const html = FM.chipHTML({ name: f.path.split('/').pop(), ...f }, BOT.id);
  return html.match(/data-view="([^"]+)"/)[1].replace(/&amp;/g, '&');
};
// The Files panel: the address of the file it opens, in `place`.
async function panel(p, place) {
  await p.Files.open(BOT, { place, path: 'reports' });
  await new Promise((r) => setTimeout(r, 0));
  p.opened.length = 0;
  await p.Files.act({ dataset: { fx: 'open' }, closest: () => ({ dataset: { path: FILE } }) });
  return p.opened.at(-1)?.src;
}
const server = { botId: 'qa', root: 'server', project: '', path: FILE };
const project = { botId: 'qa', root: 'project', project: 'Website', path: FILE };

test("web: a file of the bot's folder takes comments from a chip, the Files panel and a path in a reply, as one place", async () => {
  const p = pages();
  const fromChip = chip(p.FM, { path: FILE, root: 'server' });
  const fromPanel = await panel(p, { root: 'server' });
  const fromReply = '/bots/qa/path?path=reports%2Fqa.md';
  assert.equal(fromChip, '/bots/qa/workspace/file?root=server&path=reports%2Fqa.md');
  assert.equal(fromPanel, fromChip, 'the panel and the chip open the same address');
  assert.deepEqual(plain(p.FC.target(viewing(fromChip))), server);
  assert.deepEqual(plain(p.FC.target(viewing(fromPanel))), server);
  // A path in a reply: the server says where it is; an older server says nothing, and it is the bot's folder.
  assert.deepEqual(plain(p.FC.target(viewing(fromReply, { place: { root: 'server', path: FILE } }))), server);
  assert.deepEqual(plain(p.FC.target(viewing(fromReply))), server);
  // A bare name found elsewhere in the folder is that file.
  assert.deepEqual(plain(p.FC.target(viewing('/bots/qa/path?path=qa.md', { place: { root: 'server', path: FILE } }))), server);
  // Each reads and writes the one set of comments.
  for (const src of [fromChip, fromPanel, fromReply]) {
    const c = viewing(src, src === fromReply ? { place: { root: 'server', path: FILE } } : {});
    p.calls.length = 0;
    await p.FC.read(c);
    assert.deepEqual(p.calls[0].slice(0, 2), [`/bots/qa/file-comments?path=reports%2Fqa.md`, 'GET'], src);
  }
});

test("web: a project's file takes comments from a chip, the Files panel and a path in a reply, as one place", async () => {
  const p = pages();
  const fromChip = chip(p.FM, { path: FILE, root: 'project', project: 'Website' });
  const fromPanel = await panel(p, { root: 'project', project: 'Website' });
  assert.equal(fromChip, '/bots/qa/workspace/file?root=project&project=Website&path=reports%2Fqa.md');
  assert.equal(fromPanel, fromChip);
  assert.deepEqual(plain(p.FC.target(viewing(fromChip))), project);
  assert.deepEqual(plain(p.FC.target(viewing(fromPanel))), project);
  // A path in a reply, in the project's folder (by a relative name or in full): the server's word is the place.
  const reply = '/bots/qa/path?path=%2Fworkspace%2Fprojects%2FWebsite%2Freports%2Fqa.md';
  assert.deepEqual(plain(p.FC.target(viewing(reply, { place: { root: 'project', project: 'Website', path: FILE } }))), project);
  assert.deepEqual(plain(p.FC.target(viewing('/bots/qa/path?path=qa.md', { place: { root: 'project', project: 'Website', path: FILE } }))), project);
  // The project is named in every request.
  const c = viewing(fromChip);
  p.calls.length = 0;
  await p.FC.read(c);
  assert.equal(p.calls[0][0], '/bots/qa/file-comments?path=reports%2Fqa.md&root=project&project=Website');
  c.fc.editing = { id: null, quote: 'x', before: 'b', after: 'a', text: 'Say more' };
  const el = { querySelector: () => null, querySelectorAll: () => [] };
  await p.FC.act(c, { dataset: { fc: 'save' }, closest: () => null }, el);
  const post = p.calls.find((x) => x[1] === 'POST');
  assert.deepEqual(plain(post), ['/bots/qa/file-comments', 'POST', { path: FILE, root: 'project', project: 'Website', quote: 'x', before: 'b', after: 'a', text: 'Say more' }]);
  await p.FC.act(c, { dataset: { fc: 'discard' }, closest: () => null }, el);
  assert.deepEqual(plain(p.calls.find((x) => x[0].endsWith('/discard'))), ['/bots/qa/file-comments/discard', 'POST', { path: FILE, root: 'project', project: 'Website' }]);
  await p.FC.act(c, { dataset: { fc: 'send' }, closest: () => null }, el);
  assert.deepEqual(plain(p.calls.find((x) => x[0].endsWith('/send'))), ['/bots/qa/file-comments/send', 'POST', { path: FILE, root: 'project', project: 'Website' }]);
});

test("project Files loads and sends the Project Manager's comments", async () => {
  const src = '/projects/Web%20Site/workspace/file?root=project&project=Web%20Site&path=reports%2Fqa.md';
  const place = { root: 'project', project: 'Web Site', path: FILE, commentBot: BOT.id };
  const query = '?path=reports%2Fqa.md&root=project&project=Web%20Site';
  const api = '/bots/qa/file-comments';
  const p = pages([...FEATURES, 'project-file-comments'], {
    [`GET ${api}${query}`]: { comments: [{ id: 'c1', state: 'draft' }] },
  });
  const c = viewing(src, { place });
  assert.match(p.FC.body(c, '<article>QA</article>'), /data-fc="pop"/);
  await p.FC.read(c);
  assert.match(p.FC.body(c, '<article>QA</article>'), /Send to QA Tester/);
  const el = { querySelector: () => null, querySelectorAll: () => [] };
  await p.FC.act(c, { dataset: { fc: 'send' }, closest: () => null }, el);
  assert.deepEqual(plain(p.calls.at(-1)), [`${api}/send`, 'POST', { path: FILE, root: 'project', project: 'Web Site', projectFiles: true }]);
  assert.equal(p.FC.body(viewing(src, { place: { ...place, commentBot: null } }), ''), null);
  assert.equal(pages().FC.body(viewing(src, { place }), ''), null);
});

test('web: a file on the computer takes no comments, from any entry point', async () => {
  const p = pages();
  assert.equal(p.FC.target(viewing(chip(p.FM, { path: FILE, root: 'computer' }))), null, 'a chip of the computer');
  assert.equal(p.FC.target(viewing(await panel(p, { root: 'computer' }))), null, "the Files panel's computer");
  assert.equal(p.FC.target(viewing('/bots/qa/path?path=notes.md', { place: { root: 'computer' } })), null, 'a path in a reply that is on the computer');
  assert.equal(p.FC.target(viewing('/bots/qa/path?path=%2Fhome%2Fbox%2Fa.md', { place: { root: 'computer' } })), null);
  assert.equal(p.FC.target(viewing('/bots/qa/path?path=%2Fhome%2Fbox%2Fa.md')), null, 'from an older server too');
  assert.equal(p.FC.target(viewing('/bots/qa/workspace/file?root=server&path=%2Fhome%2Fbox%2Fa.md')), null);
  assert.equal(p.FC.target(viewing('/bots/qa/workspace/file?root=server&path=~%2Fa.md')), null);
  assert.equal(p.FC.target(viewing('/bots/qa/workspace/file?root=project&path=a.md')), null, 'a project is named');
  assert.equal(p.FC.target(viewing('/chief/workspace/file?root=server&path=a.md')), null, "the Chief's own files are no bot's");
  assert.equal(p.FC.target(viewing('/projects/Website/workspace/file?root=project&path=a.md')), null, "a project's Files has no bot to answer");
});

test('web: a chip, the Files panel and a reply are the same file only with the server that keeps the place', () => {
  const old = pages(['document-viewer', 'file-comments']);
  assert.equal(old.FC.target(viewing('/bots/qa/workspace/file?root=server&path=reports%2Fqa.md')), null, 'an older server knows no workspace address');
  assert.deepEqual(plain(old.FC.target(viewing('/bots/qa/path?path=reports%2Fqa.md'))), server, 'its path link is as it was');
  assert.equal(pages(['document-viewer']).FC.target(viewing('/bots/qa/workspace/file?root=server&path=reports%2Fqa.md')), null, 'a server without comments');
  const p = pages();
  assert.equal(p.FC.target({ ...viewing('/bots/qa/workspace/file?root=server&path=reports%2Fqa.md'), mode: 'source' }), null, 'not in Source code');
  assert.equal(p.FC.target(viewing('/bots/qa/workspace/file?root=server&path=reports%2Fqa.csv', { kind: 'csv' })), null, 'only Markdown');
  assert.deepEqual(plain(p.FC.target(viewing('/bots/qa/workspace/file?root=server&path=.%2Freports%2Fqa.md'))), server, 'one name for one file');
});

test("web: the feed's word about a file names its place, so a project's file and a bot's of the same name are not mixed up", () => {
  const { FC } = pages();
  assert.equal(FC.isFile(server, { botId: 'qa', file: FILE }), true);
  assert.equal(FC.isFile(server, { botId: 'qa' }), true, 'no file: any');
  assert.equal(FC.isFile(server, { botId: 'qa', file: FILE, root: 'project', project: 'Website' }), false, "a project's file is not the bot's");
  assert.equal(FC.isFile(project, { botId: 'qa', file: FILE }), false);
  assert.equal(FC.isFile(project, { botId: 'qa', file: FILE, root: 'project', project: 'Website' }), true);
  assert.equal(FC.isFile(project, { botId: 'qa', file: FILE, root: 'project', project: 'Other' }), false);
  assert.equal(FC.isFile(server, { botId: 'other', file: FILE }), false);
  assert.equal(FC.isFile(server, { botId: 'qa', file: 'reports/other.md' }), false);
  // The viewer asks it of every event.
  assert.match(read('viewer.js'), /FileComments\.isFile\(fc, d\)/);
});
