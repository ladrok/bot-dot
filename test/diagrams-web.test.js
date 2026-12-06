// Diagrams in replies on the web page (#177, ADR 041): public/diagrams.js and public/diagram-frame.js loaded the way the
// browser loads them (plain scripts), against a small stand-in page, a stand-in frame and a stand-in Mermaid. A
// ```mermaid block (mdHTML's <pre class="mermaid-src">) becomes its drawing with "Show code" under it; the frame Mermaid
// draws in is made the first time a block is on the page, and never for a page without one; Mermaid is set to its
// strict security level; a block it can't draw stays its code with "Diagram could not be drawn". The real Mermaid in a
// real browser, under the page's and the frame's policies, is walked in test/browser/diagram.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { words } = require('./web-page');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const ORIGIN = 'https://box.tail.ts.net';
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

// A stand-in page: elements in a tree, as much of the DOM as diagrams.js uses.
function page() {
  const doc = { frames: [] };
  const make = (tag) => {
    const el = {
      tagName: tag.toUpperCase(), className: '', dataset: {}, hidden: false, children: [], parent: null, listeners: {}, attrs: {}, type: '',
      _text: '', innerHTML: '', ownerDocument: doc,
      get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v); this.children = []; },
      get isConnected() { let e = this; while (e.parent) e = e.parent; return e === doc.root; },
      append(...kids) {
        for (const k of kids) {
          if (k.tagName === '#FRAGMENT') { this.innerHTML += k.innerHTML; continue; }
          k.parent?.children.splice(k.parent.children.indexOf(k), 1);
          k.parent = this;
          this.children.push(k);
          if (k.tagName === 'IFRAME') doc.frames.push(k);
        }
      },
      after(k) { const sib = this.parent.children; k.parent = this.parent; sib.splice(sib.indexOf(this) + 1, 0, k); },
      replaceWith(k) { const sib = this.parent.children; k.parent = this.parent; sib[sib.indexOf(this)] = k; this.parent = null; },
      remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; },
      setAttribute(n, v) { this.attrs[n] = String(v); },
      matches(sel) { return sel === '.diagram' ? this.className.split(' ').includes('diagram') : sel === 'pre.mermaid-src' && this.tagName === 'PRE' && this.className.split(' ').includes('mermaid-src'); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) { const out = []; const walk = (e) => { for (const c of e.children) { if (c.matches(sel)) out.push(c); walk(c); } }; walk(this); return out; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      click() { for (const fn of this.listeners.click || []) fn({}); },
    };
    // A <template>'s markup is its content's, which the page adds as it is (the stand-in has no SVG to clean).
    if (tag === 'template') Object.defineProperty(el, 'innerHTML', { set(v) { el.content = Object.assign(make('#fragment'), { innerHTML: v }); } });
    // A frame's window, which keeps what the page sends it.
    if (tag === 'iframe') el.contentWindow = { sent: [], postMessage(data, origin) { this.sent.push({ data, origin }); } };
    return el;
  };
  doc.createElement = make;
  doc.root = make('html');
  doc.head = make('head');
  doc.body = make('body');
  doc.root.append(doc.head, doc.body);
  return doc;
}
// A reply as mdHTML draws it: a paragraph, then each source as <pre class="mermaid-src"><code>…</code></pre>.
function reply(doc, ...sources) {
  const md = doc.createElement('div');
  md.className = 'md';
  const p = doc.createElement('p');
  p.textContent = 'Here it is:';
  md.append(p);
  for (const s of sources) {
    const pre = doc.createElement('pre');
    pre.className = 'mermaid-src';
    const code = doc.createElement('code');
    code.textContent = s;
    pre.append(code);
    md.append(pre);
  }
  doc.body.append(md);
  return md;
}
// diagrams.js in a page of its own, with its console's errors kept. The frame answers as diagram-frame.js would:
// ready (or not), then each source drawn as an SVG that holds it, and a source that says "oops" not read.
function load(mq, extra = {}) {
  const doc = page();
  const errors = [], listeners = [], looks = [];
  const ctx = vm.createContext({
    ...words, document: doc, ...(mq ? { matchMedia: () => mq } : {}), console: { error: (...a) => errors.push(a.join(' ')) }, location: { origin: ORIGIN },
    setTimeout: (...a) => setTimeout(...a), clearTimeout: (...a) => clearTimeout(...a), // the test's, which a test may mock
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); if (type === 'themechange') looks.push(fn); },
    removeEventListener: (type, fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
    ...extra,
  });
  vm.runInContext(read('diagrams.js'), ctx);
  const message = (source, data) => { for (const fn of [...listeners]) fn({ source, data }); };
  const frame = () => doc.frames.at(-1);
  const ready = (ok = true) => message(frame().contentWindow, ok ? { ready: true } : { ready: false, error: 'Mermaid did not load: mermaid is not defined' });
  // Every drawing asked of the frame so far, answered.
  const drawn = [], asked = [];
  const answer = () => {
    const w = frame().contentWindow;
    for (const { data } of w.sent.splice(0)) {
      drawn.push(data.source);
      asked.push(data.dark);
      message(w, data.source.includes('oops') ? { id: data.id, error: 'Parse error on line 1' } : { id: data.id, svg: `<svg id="diagram-${data.id}">${data.source}</svg>` });
    }
  };
  const turned = () => { for (const fn of looks) fn(); }; // the page says its look changed (theme.js)
  return { doc, errors, Diagrams: ctx.Diagrams, frame, ready, answer, drawn, asked, message, turned };
}
const figureOf = (md) => md.children.find((c) => c.className === 'diagram');
const noteOf = (md) => md.children.find((c) => c.className === 'diagram-note');

test('index.html loads diagrams.js before app.js, and the page draws what is added to it and to the dialog', () => {
  const html = read('index.html');
  const at = (f) => html.indexOf(`<script src="/${f}"></script>`);
  assert.ok(at('diagrams.js') > 0 && at('diagrams.js') < at('app.js'));
  assert.match(read('app.js'), /Diagrams\.watch\(document\.getElementById\('app'\)\);\nDiagrams\.watch\(document\.getElementById\('modal'\)\);/);
});

test('a page without a diagram block makes no frame and loads no Mermaid', () => {
  const { doc, Diagrams } = load();
  const md = reply(doc);
  const plain = doc.createElement('pre');
  plain.append(Object.assign(doc.createElement('code'), { textContent: 'flowchart LR' }));
  md.append(plain);
  Diagrams.draw(md);
  assert.equal(doc.frames.length, 0);
});

test('a diagram block makes the frame once, out of sight, and is drawn in its place from what the frame sends back', async () => {
  const { doc, Diagrams, frame, ready, answer, drawn } = load();
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  Diagrams.draw(md); // drawn again by a second change of the page: still one frame, one drawing
  assert.equal(doc.frames.length, 1);
  assert.equal(frame().src, '/diagram-frame.html');
  assert.equal(frame().parent, doc.body);
  assert.equal(frame().className, 'diagram-frame');
  assert.equal(frame().attrs['aria-hidden'], 'true');
  assert.equal(frame().tabIndex, -1);
  ready();
  await settle();
  assert.deepEqual(frame().contentWindow.sent.map((s) => s.origin), [ORIGIN], 'sent to the frame of its own address only');
  answer();
  await settle();
  assert.deepEqual(drawn, ['flowchart LR\n  A --> B'], 'drawn from the text of the code, once');
  const figure = figureOf(md);
  assert.ok(figure, 'the drawing is where the block was');
  const [svg, pre, toggle] = figure.children;
  assert.equal(svg.className, 'diagram-svg');
  assert.match(svg.innerHTML, /^<svg id="diagram-\d+">/);
  assert.equal(svg.hidden, false);
  assert.ok(pre.matches('pre.mermaid-src') && pre.hidden, 'the code stays, hidden');
  assert.equal(toggle.tagName, 'BUTTON');
  assert.equal(toggle.type, 'button');
  assert.equal(toggle.textContent, 'Show code');
  assert.equal(md.children[0].textContent, 'Here it is:', 'the rest of the reply as it was');
});

test('"Show code" switches to the code and "Show diagram" back', async () => {
  const { doc, Diagrams, ready, answer } = load();
  const md = reply(doc, 'sequenceDiagram\n  A->>B: hi');
  Diagrams.draw(md);
  ready();
  await settle();
  answer();
  await settle();
  const [svg, pre, toggle] = figureOf(md).children;
  toggle.click();
  assert.deepEqual([svg.hidden, pre.hidden, toggle.textContent], [true, false, 'Show diagram']);
  toggle.click();
  assert.deepEqual([svg.hidden, pre.hidden, toggle.textContent], [false, true, 'Show code']);
});

test('a block Mermaid cannot read stays its code with a note, says why in the console, and the next block is still drawn', async () => {
  const { doc, Diagrams, ready, answer, errors } = load();
  const md = reply(doc, 'flowchart oops', 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  ready();
  await settle();
  answer();
  await settle();
  const pres = md.querySelectorAll('pre.mermaid-src');
  assert.equal(pres[0].parent, md, 'the bad block is not moved');
  assert.equal(pres[0].hidden, false);
  assert.equal(noteOf(md).textContent, 'Diagram could not be drawn');
  assert.equal(md.children[md.children.indexOf(pres[0]) + 1], noteOf(md), 'right under the code');
  assert.equal(md.children.filter((c) => c.tagName === 'BUTTON').length, 0, 'no "Show code" on it');
  assert.ok(figureOf(md), 'the good block is drawn');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Parse error on line 1/);
});

test('only the frame answers: a message from anywhere else draws nothing', async () => {
  const { doc, Diagrams, frame, ready, message, answer } = load();
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  message({}, { ready: true }); // another window says it is ready
  await settle();
  assert.equal(frame().contentWindow.sent.length, 0);
  ready();
  await settle();
  const { id } = frame().contentWindow.sent[0].data;
  message({}, { id, svg: '<svg>not from the frame</svg>' });
  await settle();
  assert.equal(figureOf(md), undefined);
  answer(); // the frame's own answer still counts
  await settle();
  assert.match(figureOf(md).children[0].innerHTML, /^<svg id="diagram-\d+">flowchart/);
});

test('a thread drawn again draws no diagram again, and a block gone before its drawing came is left alone', async () => {
  const { doc, Diagrams, ready, answer, drawn } = load();
  const gone = reply(doc, 'flowchart LR\n  X --> Y');
  Diagrams.draw(gone);
  gone.remove();
  ready();
  await settle();
  answer();
  await settle();
  assert.equal(figureOf(gone), undefined, 'nothing put in a reply that is no longer on the page');
  const first = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(first);
  await settle();
  answer();
  await settle();
  first.remove();
  const again = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(again);
  await settle();
  answer();
  await settle();
  assert.ok(figureOf(again));
  assert.equal(drawn.filter((s) => s === 'flowchart LR\n  A --> B').length, 1, 'the same source is drawn once');
  assert.equal(figureOf(again).children[0].innerHTML, figureOf(first).children[0].innerHTML);
});

test('a frame that does not answer leaves the code with the note, and the next block makes a new frame and tries again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, Diagrams, frame, ready, answer, errors } = load();
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  const stuck = frame();
  ready();
  await settle();
  assert.equal(stuck.contentWindow.sent.length, 1, 'asked, never answered');
  t.mock.timers.tick(20000);
  await settle();
  assert.equal(noteOf(md).textContent, 'Diagram could not be drawn');
  assert.match(errors[0], /diagram-frame\.html did not answer/);
  assert.equal(stuck.parent, null, 'the stuck frame is taken away');
  const next = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(next);
  assert.equal(doc.frames.length, 2);
  ready();
  await settle();
  answer();
  await settle();
  assert.ok(figureOf(next), 'the same source, drawn by the new frame');
});

test('a frame without Mermaid leaves the code with the note, and the next block makes a new frame', async () => {
  const { doc, Diagrams, frame, ready, answer, errors } = load();
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  const failed = frame();
  ready(false);
  await settle();
  assert.equal(noteOf(md).textContent, 'Diagram could not be drawn');
  assert.equal(failed.parent, null, 'the failed frame is taken away');
  assert.match(errors[0], /Mermaid did not load/);
  const next = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(next);
  assert.equal(doc.frames.length, 2);
  ready();
  await settle();
  answer();
  await settle();
  assert.ok(figureOf(next), 'drawn now');
});

// diagram-frame.js in a frame of its own, after a stand-in Mermaid (or none), with the page that holds it.
function frameWith(mermaid, { dark } = {}) {
  const said = [], listeners = [];
  const parent = { postMessage: (data, origin) => said.push({ data, origin }) };
  const settings = [];
  const ctx = vm.createContext({
    parent, location: { origin: ORIGIN },
    ...(dark === undefined ? {} : { matchMedia: (q) => ({ matches: q === '(prefers-color-scheme: dark)' && dark }) }),
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
    mermaid: mermaid && {
      initialize: (s) => settings.push(s),
      async render(id, source) { if (source.includes('oops')) throw new Error('Parse error on line 1'); return { svg: `<svg id="${id}">${source}</svg>` }; },
    },
  });
  vm.runInContext(read('diagram-frame.js'), ctx);
  const send = async (data, { source = parent, origin = ORIGIN } = {}) => { for (const fn of listeners) await fn({ source, origin, data }); };
  return { said, settings, send };
}

test('the frame sets Mermaid to strict, says it is ready, and draws what its page sends', async () => {
  const { said, settings, send } = frameWith(true);
  assert.equal(settings.length, 1);
  assert.equal(settings[0].securityLevel, 'strict');
  assert.equal(settings[0].startOnLoad, false);
  assert.equal(settings[0].suppressErrorRendering, true);
  assert.equal(settings[0].theme, 'dark');
  assert.deepEqual(JSON.parse(JSON.stringify(said)), [{ data: { ready: true }, origin: ORIGIN }]);
  await send({ id: 1, source: 'flowchart LR\n  A --> B' });
  await send({ id: 2, source: 'flowchart oops' });
  assert.deepEqual(JSON.parse(JSON.stringify(said.slice(1))), [
    { data: { id: 1, svg: '<svg id="diagram-1">flowchart LR\n  A --> B</svg>' }, origin: ORIGIN },
    { data: { id: 2, error: 'Parse error on line 1' }, origin: ORIGIN },
  ]);
});

test('the frame draws in the system\'s theme: Mermaid\'s dark on the dark page, its default on the light one (#1854), and again when the system changed', async () => {
  const light = frameWith(true, { dark: false });
  assert.equal(light.settings[0].theme, 'default');
  assert.equal(light.settings[0].themeVariables.background, '#cdcdcf');
  const dark = frameWith(true, { dark: true });
  assert.equal(dark.settings[0].theme, 'dark');
  assert.equal(dark.settings[0].themeVariables.background, '#000000');
  await light.send({ id: 1, source: 'flowchart LR' });
  assert.equal(light.settings.length, 2, 'asked again before each drawing');
  assert.equal(light.settings[1].theme, 'default');
});

test('the frame answers only its page, from the same address, and says so when Mermaid is not there', async () => {
  const { said, send } = frameWith(true);
  await send({ id: 1, source: 'flowchart LR' }, { source: {} });
  await send({ id: 1, source: 'flowchart LR' }, { origin: 'https://elsewhere.example' });
  await send({ id: 'x', source: 'flowchart LR' });
  assert.equal(said.length, 1, 'only "ready"');
  const none = frameWith(null);
  assert.equal(none.said.length, 1);
  assert.equal(none.said[0].data.ready, false);
  assert.match(none.said[0].data.error, /^Mermaid did not load/);
});

test('the frame loads only its own scripts: Mermaid, then diagram-frame.js', () => {
  const html = read('diagram-frame.html');
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]), ['/vendor/mermaid/mermaid.min.js', '/diagram-frame.js']);
  assert.doesNotMatch(html, /<script>/, 'no script of its own in the page');
});

// A drawing as the frame might send it, as a tree: tag, attributes, children (text is a string). The SVG namespace
// unless `html`; querySelectorAll knows a list of tags and '*'.
const SVG = 'http://www.w3.org/2000/svg', HTML = 'http://www.w3.org/1999/xhtml';
function tree() {
  const doc = {};
  const node = (tag, attrs = {}, kids = [], ns = SVG) => {
    const el = {
      localName: tag, namespaceURI: ns, ownerDocument: doc, parent: null, childNodes: [], _attrs: new Map(Object.entries(attrs)), _text: '',
      get attributes() { return [...this._attrs].map(([name, value]) => ({ name, value })); },
      getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; },
      setAttribute(n, v) { this._attrs.set(n, String(v)); },
      removeAttribute(n) { this._attrs.delete(n); },
      get textContent() { return this._text + this.childNodes.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = v; this.childNodes = []; },
      append(...ks) { for (const k of ks) { k.parent?.childNodes.splice(k.parent.childNodes.indexOf(k), 1); k.parent = this; this.childNodes.push(k); } },
      remove() { this.parent?.childNodes.splice(this.parent.childNodes.indexOf(this), 1); this.parent = null; },
      replaceWith(k) { const sib = this.parent.childNodes; k.parent?.childNodes.splice(k.parent.childNodes.indexOf(k), 1); k.parent = this.parent; sib[sib.indexOf(this)] = k; this.parent = null; },
      querySelectorAll(sel) {
        const tags = sel.split(',').map((s) => s.trim().toLowerCase());
        const out = [];
        const walk = (e) => { for (const c of e.childNodes) { if (c.localName && (tags.includes('*') || tags.includes(c.localName.toLowerCase()))) out.push(c); if (c.childNodes) walk(c); } };
        walk(this);
        return out;
      },
    };
    for (const k of kids) el.append(typeof k === 'string' ? { textContent: k, parent: null } : k);
    return el;
  };
  doc.createElementNS = (ns, tag) => node(tag, {}, [], ns);
  return node;
}
const tagsIn = (el) => el.querySelectorAll('*').map((e) => e.localName);
const attrsIn = (el) => el.querySelectorAll('*').flatMap((e) => e.attributes.map((a) => `${e.localName} ${a.name}=${a.value}`));

test("the drawing is cleaned before it is shown: nothing that loads, opens or runs, and Mermaid's own parts kept", () => {
  const { Diagrams } = load();
  const h = tree();
  const label = h('foreignObject', {}, [h('div', { style: 'display: table; white-space: nowrap;' }, [
    h('span', { class: 'nodeLabel' }, [h('p', {}, [
      h('img', { src: 'https://example.invalid/a.png' }, [], HTML),
      h('b', { onmouseover: 'window.__ran=1' }, ['bold'], HTML),
      h('span', { style: "background:url(https://example.invalid/c.png)" }, ['styled'], HTML),
      h('span', { style: 'background:image-set("https://example.invalid/d.png" 1x)' }, ['set'], HTML),
      h('span', { style: 'background:\\75 rl(https://example.invalid/e.png)' }, ['escaped'], HTML),
      h('a', { href: 'javascript:window.__ran=2' }, ['link'], HTML),
    ], HTML)], HTML)], HTML)]);
  const svg = h('svg', { id: 'diagram-1', viewBox: '0 0 300 100' }, [
    h('style', {}, ['#diagram-1 .node rect{fill:#1f2020;stroke:#ccc;} #diagram-1 .neo{stroke:url(#diagram-1-gradient);}']),
    h('a', { 'xlink:href': 'https://example.invalid/', transform: 'translate(280, 44)' }, [h('g', { class: 'node clickable' }, [h('rect', { width: '10' }), label])]),
    h('path', { 'marker-end': 'url(#diagram-1_flowchart-pointEnd)', fill: 'url(https://example.invalid/f.svg)' }),
    h('image', { href: 'https://example.invalid/g.png' }),
    h('use', { href: '#diagram-1-gradient' }),
    h('use', { href: 'https://example.invalid/h.svg#x' }),
    h('script', {}, ['window.__ran=3']),
  ]);
  const content = h('#fragment', {}, [svg]);
  assert.equal(Diagrams.scrub(content), content);
  const tags = tagsIn(content);
  for (const gone of ['img', 'image', 'script', 'a']) assert.ok(!tags.includes(gone), `no ${gone}`);
  const attrs = attrsIn(content);
  assert.deepEqual(attrs.filter((a) => /example\.invalid|javascript:|onmouseover|image-set|\\/.test(a)), [], 'no outside address, handler or escape');
  // A link became a group in its place, with its transform; the label's words stay.
  const g = svg.childNodes[1];
  assert.equal(g.localName, 'g');
  assert.equal(g.namespaceURI, SVG);
  assert.equal(g.getAttribute('transform'), 'translate(280, 44)');
  assert.equal(g.getAttribute('xlink:href'), null);
  assert.match(content.textContent, /bold.*styled.*set.*escaped.*link/s);
  // Mermaid's own: its style sheet, its markers and gradients, its layout.
  assert.ok(attrs.includes('path marker-end=url(#diagram-1_flowchart-pointEnd)'));
  assert.ok(attrs.includes('use href=#diagram-1-gradient'));
  assert.ok(attrs.includes('div style=display: table; white-space: nowrap;'));
  assert.ok(tags.includes('style'));
});

test('a style sheet that could reach another address goes whole', () => {
  const { Diagrams } = load();
  for (const css of ['.x{background:url(https://example.invalid/a.png)}', '@import "https://example.invalid/b.css";', '@\\69mport "x.css";',
    '.x{background:\\75 rl(https://example.invalid/c.png)}', '.x{background:-webkit-image-set("https://example.invalid/d.png" 1x)}', '@font-face{src:url(https://example.invalid/f.ttf)}']) {
    const h = tree();
    const content = h('#fragment', {}, [h('svg', {}, [h('style', {}, [css]), h('rect')])]);
    Diagrams.scrub(content);
    assert.deepEqual(tagsIn(content), ['svg', 'rect'], css);
  }
});

test('a diagram has room on the page: its drawing fits the bubble, what is hidden is not shown, the frame is out of sight', () => {
  const css = read('style.css');
  assert.match(css, /\n\.md \.diagram \[hidden\] \{ display: none; \}/);
  assert.match(css, /\n\.md \.diagram-svg svg \{[^}]*max-width: 100%;[^}]*\}/);
  assert.match(css, /\n\.md \.diagram-note \{[^}]*color: var\(--muted\);[^}]*\}/);
  assert.match(css, /\n\.diagram-frame \{[^}]*position: fixed; left: -10000px;[^}]*visibility: hidden;[^}]*\}/);
});

// The system's scheme, as matchMedia gives it: dark until it is switched, with the page's change listeners.
function scheme(dark = true) {
  const listeners = [];
  return { matches: dark, addEventListener: (type, fn) => { if (type === 'change') listeners.push(fn); }, switch(to) { this.matches = to; for (const fn of listeners) fn({ matches: to }); } };
}

test('a drawing is drawn again when the system turns light or dark, as Mermaid draws in the theme of the scheme', async () => {
  const mq = scheme(true);
  const { doc, Diagrams, ready, answer, drawn } = load(mq);
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  ready();
  await settle();
  answer();
  await settle();
  const dark = figureOf(md);
  assert.ok(dark, 'drawn in the dark scheme');
  mq.switch(false);
  await settle();
  answer();
  await settle();
  assert.deepEqual(drawn, ['flowchart LR\n  A --> B', 'flowchart LR\n  A --> B'], 'asked of the frame again, not taken from the dark drawing');
  const light = figureOf(md);
  assert.ok(light && light !== dark, 'a new drawing in the place of the dark one');
  assert.equal(md.children.filter((c) => c.className === 'diagram').length, 1);
});

test('a thread drawn again in the same scheme takes the drawing it already has, and one in the other scheme asks again', async () => {
  const mq = scheme(true);
  const { doc, Diagrams, ready, answer, drawn } = load(mq);
  Diagrams.draw(reply(doc, 'flowchart TD\n  X --> Y'));
  ready();
  await settle();
  answer();
  await settle();
  Diagrams.draw(reply(doc, 'flowchart TD\n  X --> Y'));
  await settle();
  answer();
  assert.equal(drawn.length, 1, 'the same scheme: no new drawing');
  mq.matches = false;
  Diagrams.draw(reply(doc, 'flowchart TD\n  X --> Y'));
  await settle();
  answer();
  await settle();
  assert.equal(drawn.length, 2, 'the other scheme: drawn again');
});

test("the page tells the frame which scheme to draw in: the owner's choice (#1867) wins over the device's", async () => {
  const mq = scheme(false); // a light device
  let chosen = 'dark';
  const { doc, Diagrams, ready, answer, drawn, asked, turned } = load(mq, { Theme: { scheme: () => chosen } });
  const md = reply(doc, 'flowchart LR\n  A --> B');
  Diagrams.draw(md);
  ready();
  await settle();
  answer();
  await settle();
  assert.deepEqual(asked, [true], 'dark, on a light device');
  chosen = 'light';
  turned();
  await settle();
  answer();
  await settle();
  assert.deepEqual(asked, [true, false], 'drawn again, in the scheme now chosen');
  assert.equal(drawn.length, 2);
});

test('a device that turns while the owner has chosen draws nothing again, and one that turns under System does', async () => {
  const mq = scheme(false);
  let chosen = 'dark';
  const { doc, Diagrams, ready, answer, drawn } = load(mq, { Theme: { scheme: () => chosen } });
  Diagrams.draw(reply(doc, 'flowchart LR\n  A --> B'));
  ready();
  await settle();
  answer();
  await settle();
  mq.switch(true); // the device goes dark: the page is dark already
  await settle();
  answer();
  assert.equal(drawn.length, 1, 'the choice holds, so the drawing stays');
  chosen = 'light'; // the choice is System again, on a light device
  mq.switch(false);
  await settle();
  answer();
  assert.equal(drawn.length, 2, 'now the page turned');
});

test("the frame draws in the scheme its page says, and in the system's when it says none", async () => {
  const system = frameWith(true, { dark: true });
  await system.send({ id: 1, source: 'flowchart LR', dark: false });
  assert.equal(system.settings.at(-1).theme, 'default', "the owner chose Light on a dark device");
  await system.send({ id: 2, source: 'flowchart LR', dark: true });
  assert.equal(system.settings.at(-1).theme, 'dark');
  await system.send({ id: 3, source: 'flowchart LR' });
  assert.equal(system.settings.at(-1).theme, 'dark', "no word from the page: the system's");
  const light = frameWith(true, { dark: false });
  await light.send({ id: 1, source: 'flowchart LR', dark: true });
  assert.equal(light.settings.at(-1).theme, 'dark');
  assert.equal(light.settings.at(-1).themeVariables.background, '#000000');
});
