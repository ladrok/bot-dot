// A reply on the web page: md() cut out of public/app.js, as the Chief's tests cut it. mdBlocks reads a text into
// blocks by the rules the Android app shares (test/fixtures/markdown-cases.json); mdHTML draws them: a sub-list
// inside its item, numbers that go on, titles that stand out, quotes and rules. Nothing a bot writes is markup.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { read, cut, esc, words } = require('./web-page');

const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'markdown-cases.json'), 'utf8'));
const css = read('style.css');
const page = vm.createContext({ ...words, esc });
vm.runInContext(`${cut('function md(', '// Link bare web addresses after rendering')}
  this.md = md; this.mdBlocks = mdBlocks; this.previewLines = previewLines; this.mdPreview = mdPreview; this.tableView = tableView;`, page);
const { md, mdBlocks, previewLines, mdPreview, tableView } = page;
// A reply's HTML without the Copy buttons of its code blocks and their boxes (#285, test/code-copy-web.test.js).
const noCopy = (html) => html.replace(/<div class="code-block">(<pre[\s\S]*?<\/pre>)<button [^>]*code-copy[\s\S]*?<\/button><\/div>/g, '$1');
const plain = (v) => JSON.parse(JSON.stringify(v));
const source = (name) => cases.find((c) => c.name.startsWith(name)).source;

// The value of a property in the rule with exactly this selector, and a length in em as a number.
const rule = (selector) => {
  const m = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`));
  assert.ok(m, `style.css has "${selector} { … }"`);
  return m[1];
};
const prop = (selector, name) => (rule(selector).match(new RegExp(`(?:^|[;\\s])${name}: ([^;]+);`)) || [])[1];
const em = (v) => { assert.match(v, /^\d*\.?\d+em$|^0$/); return parseFloat(v); };

test('web: every case of the shared fixture is read into its blocks', () => {
  assert.ok(cases.length >= 30);
  for (const c of cases) {
    // The page escapes first, so its blocks hold escaped text.
    const expected = c.blocks.map((b) => ({ ...b, ...(b.text === undefined ? {} : { text: esc(b.text) }), ...(b.rows ? { rows: b.rows.map((r) => r.map(esc)) } : {}) }));
    assert.deepEqual(plain(mdBlocks(c.source)), expected, c.name);
  }
});

test('web: a sub-list is drawn inside its item, and a numbered list goes on after it', () => {
  assert.equal(md('1. one\n   - a\n   - b\n1. two'), '<ol><li>one<ul><li>a</li><li>b</li></ul></li><li>two</li></ol>');
  assert.equal(md('- a\n  1. x\n  1. y\n- b'), '<ul><li>a<ol><li>x</li><li>y</li></ol></li><li>b</li></ul>');
  assert.equal(md('- a\n  - b\n    - c\n- d'), '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>');
  assert.equal(md('1. one\n\n2. two\n\n3. three'), '<ol><li>one</li><li>two</li><li>three</li></ol>', 'one list, not three');
});

test('web: a numbered list starts at the number written; a bullet between numbers starts a new list', () => {
  assert.equal(md('3. a\n4. b'), '<ol start="3"><li>a</li><li>b</li></ol>');
  assert.equal(md('1. a\n- b\n5. c'), '<ol><li>a</li></ol>\n<ul><li>b</li></ul>\n<ol start="5"><li>c</li></ol>');
  // A list the parser ended (here at a table of nothing but its separator row) is not joined to the next one.
  assert.equal(md('1. a\n|---|\n1. b'), '<ol><li>a</li></ol>\n<ol><li>b</li></ol>');
});

test('web: a paragraph keeps its line breaks, and so do a continuation line and a quote', () => {
  assert.equal(md('One line\nand the next\n\nSecond.'), '<p>One line<br>and the next</p>\n<p>Second.</p>');
  assert.equal(md('1. one\n   more **about** one\n2. two'), '<ol><li>one<br>more <strong>about</strong> one</li><li>two</li></ol>');
  assert.equal(md('> one\n> *two*\nafter'), '<blockquote>one<br><em>two</em></blockquote>\n<p>after</p>');
});

test('web: a rule is a line, and headings 5 and 6 are drawn as 4', () => {
  assert.equal(md('above\n\n---\nbelow'), '<p>above</p>\n<hr>\n<p>below</p>');
  assert.equal(md('# a\n##### e\n###### f'), '<h1>a</h1>\n<h4>e</h4>\n<h4>f</h4>');
});

test('web: a bold-only line is a title, a bold sentence is not', () => {
  assert.equal(md('**Host (pve)**\n- a'), '<h3>Host (pve)</h3>\n<ul><li>a</li></ul>');
  assert.equal(md('**Do not restart the server.**\nIt is mid-backup.'), '<p><strong>Do not restart the server.</strong><br>It is mid-backup.</p>');
  assert.equal(md('**Done**'), '<p><strong>Done</strong></p>');
  // Sixty characters as the owner reads them: an ampersand counts once.
  assert.match(md(`**${'a&'.repeat(30)}**\nText.`), /^<h3>/);
  assert.match(md(`**${'a&'.repeat(30)}a**\nText.`), /^<p>/);
});

test("web: the owner's reply is a paragraph, a title, a list of three, a title, one list 1 to 4 and a paragraph", () => {
  const html = md(source("the owner's reply"));
  const shape = html.split('\n').map((b) => b.match(/^<(\w+)/)[1]);
  assert.deepEqual(shape, ['p', 'h3', 'ul', 'h3', 'ol', 'p']);
  const [, , bullets, , numbered] = html.split('\n');
  assert.equal(bullets.match(/<li>/g).length, 3);
  assert.doesNotMatch(numbered, /<\/ol>.*<ol/, 'one numbered list');
  assert.doesNotMatch(numbered, /start=/, 'it starts at 1');
  // Its four items, each with its own bullets inside it.
  assert.match(numbered, /^<ol><li>.*<\/ul><\/li><\/ol>$/);
  const items = numbered.slice('<ol>'.length, -'</ol>'.length).split('</ul></li>').filter(Boolean);
  assert.deepEqual(items.map((i) => i.match(/^<li>([^<]*)<ul>/)[1]), ['Free space on local-lvm', 'Update the kernel', 'Turn on backup verification', 'Renew the certificate']);
  assert.deepEqual(items.map((i) => i.match(/<li>/g).length - 1), [2, 2, 1, 1]);
});

test('web: nothing a bot writes is markup, in any block (Rule 6)', () => {
  const evil = '<script>alert(1)</script><img src=x onerror="alert(2)">';
  const html = md([
    evil, `# ${evil}`, `**${evil}**`, 'text', `- ${evil}`, `  ${evil}`, `  1. ${evil}`, '', `> ${evil}`, `> ${evil}`, '---',
    `| ${evil} | b |`, '|---|---|', `| c | ${evil} |`, '```', evil, '```', `[${evil}](https://example.com/"onmouseover="x)`, `3. ${evil}`,
  ].join('\n'));
  assert.doesNotMatch(html, /<script|<img|onerror="|onmouseover="/);
  assert.equal(html.match(/&lt;script&gt;/g).length, 13, 'every one of them is there, as text');
  // The only tags are the page's own.
  const tags = new Set([...html.matchAll(/<\/?([a-z0-9]+)[^>]*>/g)].map((m) => m[1]));
  assert.deepEqual([...tags].sort(), ['a', 'blockquote', 'br', 'button', 'code', 'div', 'h1', 'h3', 'hr', 'li', 'ol', 'p', 'path', 'pre', 'rect', 'svg', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul'].sort());
  assert.match(md('7. x'), /^<ol start="7">/);
  assert.doesNotMatch(md('99999999999999999999. x'), /start=/, 'a number too long to be one is text');
});

test('web: tables, code blocks, links, bold, italic and inline code are drawn as before', () => {
  assert.equal(md('| A | B |\n|---|:-:|\n| 1 | **2** |'), '<div class="md-table"><table><thead><tr><th class="num">A</th><th>B</th></tr></thead><tbody><tr><td class="num">1</td><td><strong>2</strong></td></tr></tbody></table></div>');
  assert.equal(noCopy(md('```js\nconst a = 1 < 2;\n```')), '<pre><code>const a = 1 &lt; 2;</code></pre>');
  assert.equal(md('See [the page](https://example.com/a?b=1), **bold**, *italic* and `code`.'),
    '<p>See <a href="https://example.com/a?b=1" target="_blank" rel="noopener">the page</a>, <strong>bold</strong>, <em>italic</em> and <code>code</code>.</p>');
  assert.equal(md(''), '');
  assert.equal(md(null), '');
});

test('web: a Markdown link whose words are its address shows its site, the address its title', () => {
  assert.equal(md('[https://www.example.com/a?b=1](https://www.example.com/a?b=1)'),
    '<p><a class="web-link" href="https://www.example.com/a?b=1" title="https://www.example.com/a?b=1" target="_blank" rel="noopener">example.com</a></p>');
});

test('web: a table scrolls in its own box, and a column of only numbers lines up on the right', () => {
  const html = md('| Service | Count | Keys |\n|---|---|---|\n| Stripe | 9 | A, B |\n| AI | 1 234,5 | C |\n| R2 | | D |\n| Time | 12:30 | 5 |');
  assert.match(html, /^<div class="md-table"><table><thead>/);
  assert.deepEqual([...html.matchAll(/<t[hd]( class="num")?>([^<]*)</g)].filter((m) => m[1]).map((m) => m[2]), ['Count', '9', '1 234,5', '', '12:30']);
  assert.equal(md('| Only |\n|---|'), '<div class="md-table"><table><thead><tr><th>Only</th></tr></thead></table></div>', 'a header alone');
  assert.doesNotMatch(md('| A |\n|---|\n| 9 apples |'), /num/, 'a number with words is text');
});

test('web: ~~text~~ is struck through wherever the other marks work, never in code (#267)', () => {
  assert.equal(md('~~struck~~'), '<p><del>struck</del></p>');
  assert.equal(md('# ~~a~~\n\n- ~~b~~\n\n> ~~c~~\n\n| ~~d~~ |\n|---|\n| **~~e~~** |'),
    '<h1><del>a</del></h1>\n<ul><li><del>b</del></li></ul>\n<blockquote><del>c</del></blockquote>\n<div class="md-table"><table><thead><tr><th><del>d</del></th></tr></thead><tbody><tr><td><strong><del>e</del></strong></td></tr></tbody></table></div>');
  assert.equal(md('`~~code~~` and ~~not~~'), '<p><code>~~code~~</code> and <del>not</del></p>');
  assert.equal(noCopy(md('```\n~~kept~~\n```')), '<pre><code>~~kept~~</code></pre>');
  assert.equal(md('~~open, ~one~ and ~~ spaced ~~'), '<p>~~open, ~one~ and ~~ spaced ~~</p>', 'unclosed, single or spaced tildes are text');
});

test('web: a task item is a checkbox in place of its marker, shown and never switched (#267)', () => {
  assert.equal(md('- [x] done\n- [ ] todo'),
    '<ul><li class="task"><input type="checkbox" disabled checked> done</li><li class="task"><input type="checkbox" disabled> todo</li></ul>');
  assert.equal(md('1. [X] one\n   - [ ] sub\n2. two'),
    '<ol><li class="task"><input type="checkbox" disabled checked> one<ul><li class="task"><input type="checkbox" disabled> sub</li></ul></li><li>two</li></ol>');
  assert.equal(md('- a [x] b\n\n[x] c'), '<ul><li>a [x] b</li></ul>\n<p>[x] c</p>');
  assert.equal(prop('.md li.task', 'list-style'), 'none');
  // Typed markup stays text: the only <input> and <del> are the page's own.
  const html = md('- [x] <input type=checkbox checked> <del>x</del>\n\n<input type="checkbox">');
  assert.equal(html.match(/<input/g).length, 1);
  assert.doesNotMatch(html, /<del>/);
  assert.match(html, /&lt;input type=checkbox checked&gt; &lt;del&gt;x&lt;\/del&gt;/);
});

test('web: a title is larger than the text and stands off from what is above it', () => {
  assert.deepEqual(['h1', 'h2', 'h3', 'h4'].map((h) => prop(`.md ${h}`, 'font-size')), ['1.35em', '1.2em', '1.08em', '1em']);
  const all = '.md h1, .md h2, .md h3, .md h4';
  assert.equal(prop(all, 'font-weight'), '600');
  const [above, sides, below] = prop(all, 'margin').split(' ');
  assert.equal(sides, '0');
  const [paraGap] = prop('.md p', 'margin').split(' ');
  // A heading's em is at least the text's, so its margin is at least this much of the text's size.
  assert.ok(em(above) >= 2 * em(paraGap), 'at least twice the space between two paragraphs');
  assert.ok(em(above) > em(below), 'more above than below');
  assert.equal(prop('.md > h1:first-child, .md > h2:first-child, .md > h3:first-child, .md > h4:first-child', 'margin-top'), '0', 'none above a title that opens a reply');
});

test('web: a sub-list is indented under its item and keeps the next item at a distance', () => {
  assert.ok(em(prop('.md ul, .md ol', 'padding-left')) > 0, 'a list inside an item starts right of the item\'s text');
  const [, , under] = prop('.md li > ul, .md li > ol', 'margin').split(' ');
  const [between] = prop('.md li', 'margin').split(' ');
  assert.ok(em(under) > em(between), 'more space after an item with sub-items than between two plain items');
});

test('web: a quote has a line on its left and muted text; a rule is one thin line', () => {
  assert.match(prop('.md blockquote', 'border-left'), /^\d+px solid var\(--line\)$/);
  assert.equal(prop('.md blockquote', 'color'), 'var(--muted)');
  assert.equal(prop('.md hr', 'border-top'), '1px solid var(--line)');
  assert.equal(prop('.md hr', 'border'), '0');
});

test('web: a mermaid block is its escaped code, marked for the page to draw (#177); other code blocks are not marked', () => {
  assert.equal(noCopy(md('```mermaid\nflowchart LR\n  A["<b>x</b>"] --> B\n```')),
    '<pre class="mermaid-src"><code>flowchart LR\n  A[&quot;&lt;b&gt;x&lt;/b&gt;&quot;] --&gt; B</code></pre>');
  assert.equal(noCopy(md('```\nplain\n```\n\n```Mermaid\nx\n```')), '<pre><code>plain</code></pre>\n<pre><code>x</code></pre>', 'only the word mermaid, as written');
});

test('web: every preview case of the shared fixture is drawn as its lines (project overview)', () => {
  const { preview } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'markdown-cases.json'), 'utf8'));
  assert.ok(preview.length >= 5);
  for (const c of preview) {
    assert.deepEqual(plain(previewLines(c.source)), c.lines.map(esc), c.name);
    assert.equal(mdPreview(c.source).split('<br>').length, c.lines.length, c.name);
  }
  // Links show their words with the site's chip, bold is bold, and nothing a bot writes is markup.
  const html = mdPreview(preview[0].source);
  assert.match(html, /<a href="https:\/\/github.com\/o\/r\/issues\/252" target="_blank" rel="noopener">#252<\/a>/);
  assert.match(html, /<strong>PR #374<\/strong>/);
  assert.equal(html.split('<br>').length, 3);
  assert.equal(mdPreview('<b>x</b> [a](https://x.dev/a)'), '&lt;b&gt;x&lt;/b&gt; <a href="https://x.dev/a" target="_blank" rel="noopener">a</a>');
  assert.equal(mdPreview('```\nnpm test\n```'), '<code>npm test</code>');
  assert.equal(mdPreview('see https://www.example.com/a/b'), 'see https://www.example.com/a/b', 'a bare address is linked by the page, as in a chat');
});

// A table of a reply as the answer view's `table` (ADR 264, amendment): public/app.js tableView, drawn in test/answer-view-web.test.js.
const tableOf = (src) => { const b = mdBlocks(src).find((x) => x.type === 'table'); return b ? tableView(b) : null; };

test('web: every table case of the shared fixture is the view of its first table, or none', () => {
  const { tables } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'markdown-cases.json'), 'utf8'));
  assert.ok(tables.length >= 8);
  for (const c of tables) {
    // The page escapes first, so its view holds escaped text.
    const expected = c.view && { ...c.view, columns: c.view.columns.map((k) => ({ ...k, label: esc(k.label) })), rows: c.view.rows.map((r) => r.map(esc)) };
    assert.deepEqual(plain(tableOf(c.source)), expected ?? null, c.name);
  }
});

test("web: a table has the catalog's table limits; over them it stays the Markdown table", () => {
  const limits = require('../lib/ui-catalog.json').components.table.props;
  const row = (n, cell = 'x') => `| ${Array.from({ length: n }, () => cell).join(' | ')} |`;
  const table = (cols, rows, { label = 'h', cell = 'x' } = {}) => [row(cols, label), row(cols, '---'), ...Array.from({ length: rows }, () => row(cols, cell))].join('\n');
  assert.equal(limits.columns.max, 12);
  assert.equal(limits.rows.max, 100);
  assert.equal(limits.columns.of.props.label.max, 40);
  assert.equal(limits.rows.of.of.max, 200);
  assert.ok(tableOf(table(limits.columns.max, 1)), 'the most columns');
  assert.equal(tableOf(table(limits.columns.max + 1, 1)), null, 'one column more');
  assert.equal(tableOf(table(2, limits.rows.max))?.rows.length, limits.rows.max, 'the most rows');
  assert.equal(tableOf(table(2, limits.rows.max + 1)), null, 'one row more');
  assert.ok(tableOf(table(2, 1, { label: 'l'.repeat(limits.columns.of.props.label.max) })), 'the longest header cell');
  assert.equal(tableOf(table(2, 1, { label: 'l'.repeat(limits.columns.of.props.label.max + 1) })), null, 'one character more in a header cell');
  assert.ok(tableOf(table(2, 1, { cell: 'c'.repeat(limits.rows.of.of.max) })), 'the longest cell');
  assert.equal(tableOf(table(2, 1, { cell: 'c'.repeat(limits.rows.of.of.max + 1) })), null, 'one character more in a cell');
  // A character the page escapes counts once, as the owner reads it.
  assert.ok(tableOf(table(2, 1, { cell: '&'.repeat(limits.rows.of.of.max) })), 'ampersands');
});
