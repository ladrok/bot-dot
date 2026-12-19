// Comments on a bot's file on the web page (ADR 329, #2109; public/file-comments.js, public/viewer.js): a passage is found
// again in the page's text by what was kept of it, a comment's words and a bot's answer are text and never markup, the bar
// says how many are not sent, only a Markdown file of a bot's folder shown rendered takes comments, and the viewer reads
// them with the file and again when botdot says they changed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { read, esc, element, words } = require('./web-page');

function page(features = ['document-viewer', 'file-comments'], answers = {}) {
  const calls = [];
  const ctx = vm.createContext({
    ...words, esc, state: { features, bots: [{ id: 'qa', name: 'QA Tester', color: '#2f9e6e' }] }, msgTime: () => '09:14',
    api: async (p, o = {}) => { calls.push([p, o.method || 'GET', o.body]); const a = answers[`${o.method || 'GET'} ${p}`]; if (a instanceof Error) throw a; return a ?? {}; },
  });
  vm.runInContext(read('quote.js'), ctx);
  vm.runInContext(`${read('file-comments.js')}\nthis.FileComments = FileComments;`, ctx);
  return { FC: ctx.FileComments, ctx, calls };
}
const parts = (...texts) => texts.map((t, i) => (Array.isArray(t) ? { text: t[0], block: t[1] } : { text: t, block: i }));

test('web: the page\'s text is one line, a space where a block ends, and a passage is found again in it', () => {
  const { FC } = page();
  const map = FC.textMap(parts('First  point.\n', 'Second point.'));
  assert.equal(map.norm, 'First point. Second point.');
  const i = FC.locate(map.norm, 'Second point.');
  assert.equal(i, 13);
  assert.deepEqual(JSON.parse(JSON.stringify(FC.pieces(map, i, 'Second point.'.length))), [{ n: 1, from: 0, to: 13 }]);
  // A passage over two blocks is a piece in each.
  const two = FC.locate(map.norm, 'point. Second');
  assert.deepEqual(JSON.parse(JSON.stringify(FC.pieces(map, two, 'point. Second'.length))), [{ n: 0, from: 7, to: 14 }, { n: 1, from: 0, to: 6 }]);
  assert.equal(FC.locate(map.norm, 'nowhere'), -1);
  assert.equal(FC.locate(map.norm, '   '), -1);
});

test('web: of two like passages, the one whose words around it were kept', () => {
  const { FC } = page();
  const norm = 'See the report. Fine. Then see the appendix. Fine.';
  assert.equal(FC.locate(norm, 'Fine.', 'Then see the appendix.', ''), 45);
  assert.equal(FC.locate(norm, 'Fine.', 'See the report.', 'Then'), 16);
  assert.equal(FC.locate(norm, 'Fine.', '', ''), 16, 'the first of equals');
});

test('web: a selection is a passage with the words around it, as the server keeps them', () => {
  const { FC } = page();
  const map = FC.textMap(parts(['One two three four five six.', 0]));
  const p = JSON.parse(JSON.stringify(FC.passage(map, { first: { n: 0, o: 8 }, last: { n: 0, o: 18 } })));
  assert.deepEqual(p, { quote: 'three four', before: 'One two', after: 'five six.' });
  assert.equal(FC.passage(map, { first: { n: 0, o: 3 }, last: { n: 0, o: 3 } }), null);
  assert.equal(FC.passage(FC.textMap(parts(['   ', 0])), { first: { n: 0, o: 0 }, last: { n: 0, o: 3 } }), null, 'space is no passage');
});

test('web: a card shows the owner\'s words and the bot\'s answer as text, never as markup', () => {
  const { FC, ctx } = page();
  const c = { fc: { botId: 'qa', path: 'a.md', comments: [], editing: null } };
  const evil = '<img src=x onerror=alert(1)> **bold** [link](javascript:alert(1))';
  const html = FC.threadHTML(c, { id: 'c1', quote: '<b>q</b>', text: evil, state: 'done', reply: evil, repliedAt: '2026-12-08T09:00:00Z' });
  assert.doesNotMatch(html, /<img|<b>q|<a /);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /\*\*bold\*\*/, 'what the bot wrote stays as written');
  assert.match(html, /Done/);
  assert.match(html, /<span class="dv-av bot" style="--bc:#2f9e6e"[^>]*>Q<\/span>/);
  // A bot's colour that is not a colour is dropped, not put into a style.
  ctx.state.bots[0].color = 'red;background:url(x)';
  assert.match(FC.threadHTML(c, { id: 'c1', quote: 'q', text: 't', state: 'done', reply: 'r' }), /style="--bc:"/);
});

test('web: a draft can be edited or deleted, a sent one waits for the bot, a card being written has its box', () => {
  const { FC } = page();
  const c = { fc: { botId: 'qa', path: 'a.md', comments: [], editing: null } };
  const draft = FC.threadHTML(c, { id: 'c1', quote: 'q', text: 'w', state: 'draft' });
  assert.match(draft, /Not sent/);
  assert.match(draft, /data-fc="edit"/);
  assert.match(draft, /data-fc="delete"/);
  const sent = FC.threadHTML(c, { id: 'c1', quote: 'q', text: 'w', state: 'sent' });
  assert.match(sent, /Sent/);
  assert.match(sent, /class="dv-typing" role="img" aria-label="Writing"/);
  assert.doesNotMatch(sent, /data-fc="edit"/);
  const editing = FC.threadHTML(c, { id: '', quote: 'q', text: 'x < y', state: 'editing' });
  assert.match(editing, /<textarea aria-label="Comment" placeholder="Comment for QA Tester">x &lt; y<\/textarea>/);
  assert.match(editing, /ref-source.*ref-text.*q.*textarea/);
  assert.match(editing, /data-fc="save"/);
  assert.match(editing, /data-fc="cancel"/);
});

test('web: the bar says how many comments are not sent, and for whom; none, no bar', () => {
  const { FC } = page();
  const mk = (n, over = {}) => ({ fc: { botId: 'qa', path: 'a.md', comments: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, state: 'draft' })).concat([{ id: 'x', state: 'done' }]), sending: false, ...over } });
  assert.equal(FC.bar(mk(0)), '');
  assert.match(FC.bar(mk(1)), /1 comment not sent yet/);
  assert.match(FC.bar(mk(1)), />Send to QA Tester</);
  assert.match(FC.bar(mk(3)), /3 comments not sent yet/);
  assert.match(FC.bar(mk(3)), />Send 3 to QA Tester</);
  assert.match(FC.bar(mk(2)), /data-fc="discard"/);
  assert.match(FC.bar(mk(2, { sending: true })), /data-fc="send" disabled/);
});

test('web: only a Markdown file of a bot\'s folder, shown rendered, from a server with comments, takes them', () => {
  const file = (over = {}) => ({ src: '/bots/qa/path?path=reports%2Fqa.md', mode: 'rendered', page: null, view: { kind: 'markdown', text: '# x' }, ...over });
  const { FC } = page();
  assert.deepEqual(JSON.parse(JSON.stringify(FC.target(file()))), { botId: 'qa', root: 'server', project: '', path: 'reports/qa.md' });
  assert.equal(FC.target(file({ mode: 'source' })), null, 'not in Source code');
  assert.equal(FC.target(file({ view: { kind: 'text' } })), null);
  assert.equal(FC.target(file({ view: { kind: 'markdown', parts: [] } })), null, 'not a bot\'s page');
  assert.equal(FC.target(file({ page: { botId: 'qa', slug: 'x' } })), null);
  assert.equal(FC.target(file({ src: '/files/run1/report.md' })), null, 'a copy attached to a reply is not the bot\'s file to edit');
  assert.equal(FC.target(file({ src: '/bots/qa/path?path=%2Fhome%2Fbox%2Freport.md' })), null, 'a file on the computer takes none');
  assert.equal(FC.target(file({ src: '/bots/qa/path?path=~%2Freport.md' })), null);
  assert.equal(FC.target(file({ src: '/chief/chats/c/uploads/a.md' })), null);
  assert.equal(page(['document-viewer']).FC.target(file()), null, 'an older server');
  assert.equal(FC.body(file({ mode: 'source' }), '<article></article>'), null);
  assert.match(FC.body(file(), '<article class="md dv-md">x</article>'), /<div class="dv-cbody"><article class="md dv-md">x<\/article><aside class="dv-rail"[^>]*><\/aside><\/div><button type="button" class="dv-pop"/);
});

test('web: the viewer reads a bot\'s file with its comments, and again when botdot says they changed', async () => {
  const { ctx, calls, FC } = page(['document-viewer', 'file-comments'], {
    'GET /bots/qa/file-comments?path=reports%2Fqa.md': { comments: [{ id: 'c1', file: 'reports/qa.md', quote: 'x', text: 't', state: 'draft' }] },
  });
  const c = { src: '/bots/qa/path?path=reports%2Fqa.md', mode: 'rendered', view: { kind: 'markdown' } };
  await FC.read(c);
  assert.deepEqual(calls, [['/bots/qa/file-comments?path=reports%2Fqa.md', 'GET', undefined]]);
  assert.deepEqual(JSON.parse(JSON.stringify(c.fc.comments.map((x) => x.id))), ['c1']);
  assert.equal(FC.edited(c), '');
  c.fc.comments = [{ id: 'c1', state: 'done', changed: true }];
  assert.equal(FC.edited(c), 'Edited after your comments');
  c.fc.comments = [{ id: 'c1', state: 'done', changed: false }];
  assert.equal(FC.edited(c), '', 'a question answered is no edit');
  // A server that fails leaves the file as it was.
  const bad = page(['file-comments'], { 'GET /bots/qa/file-comments?path=a.md': new Error('down') });
  const d = { src: '/bots/qa/path?path=a.md', mode: 'rendered', view: { kind: 'markdown' } };
  await bad.FC.read(d);
  assert.deepEqual(JSON.parse(JSON.stringify(d.fc.comments)), []);
  assert.ok(ctx);
});

test('web: the page listens for botdot\'s word that a comment changed, and the viewer is told', () => {
  const feed = read('feed.js');
  assert.match(feed, /es\.addEventListener\('file_comments'[\s\S]{0,200}DocViewer\.commentsChanged\(d\)/);
  const html = read('index.html');
  assert.ok(html.indexOf('/file-comments.js') > 0 && html.indexOf('/file-comments.js') < html.indexOf('/viewer.js'), 'before the viewer');
  const viewer = read('viewer.js');
  assert.match(viewer, /commentsChanged/);
  // Esc in a card's box cancels the comment and does not close the viewer.
  assert.match(viewer, /FileComments\.key\(e, box\(\)\)\) \{ e\.preventDefault\(\); e\.stopImmediatePropagation\(\)/);
});

test('web: Cmd or Ctrl and Enter saves a comment, Esc cancels it', () => {
  const { FC } = page();
  const clicked = [];
  const el = { querySelector: (sel) => ({ click: () => clicked.push(sel) }) };
  const ta = (key, extra = {}) => ({ key, ...extra, target: { matches: (s) => s === '.dv-thread textarea' } });
  assert.equal(FC.key(ta('Enter', { metaKey: true }), el), true);
  assert.equal(FC.key(ta('Enter', { ctrlKey: true }), el), true);
  assert.equal(FC.key(ta('Enter'), el), false, 'Enter alone is a new line');
  assert.equal(FC.key(ta('Escape'), el), true);
  assert.deepEqual(clicked, ['.dv-thread [data-fc="save"]', '.dv-thread [data-fc="save"]', '.dv-thread [data-fc="cancel"]']);
  assert.equal(FC.key({ key: 'Escape', target: { matches: () => false } }, el), false, 'elsewhere it closes the viewer');
});

test('web: in Source code a change of the comments draws no bar and no cards', () => {
  const { FC } = page();
  const prepended = [];
  const el = { querySelector: (s) => (s === '.dv-body' ? { prepend: (...n) => prepended.push(...n) } : null), querySelectorAll: () => [] };
  const c = { src: '/bots/qa/path?path=reports%2Fqa.md', mode: 'source', page: null, view: { kind: 'markdown', text: '# x' }, fc: { botId: 'qa', path: 'reports/qa.md', comments: [{ id: 'c1', state: 'draft', quote: 'x', text: 'y' }], sending: false } };
  FC.redraw(c, el);
  assert.equal(prepended.length, 0, 'the drafts bar stays out of the source');
});
