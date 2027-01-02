// Files added to a project's sources on the web page (#2624): they join the project they were picked for, whatever is
// shown by the time they are up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { read, cut, element, esc } = require('./web-page');

const settle = () => new Promise((r) => { setTimeout(r, 5); });

// The settings of `shown`, over a stand-in page and botdot: `server` holds each project as botdot has it.
function page(server, shown) {
  const calls = []; const toasts = []; const ups = [];
  const parts = {};
  const find = (sel) => (parts[sel] ||= element());
  const state = { features: [], company: server[shown] };
  const Company = {
    steps: {}, at: (p) => `${p}?project=${state.company?.id}`, redraw() {},
    changed: ({ company }) => { if (state.company?.id === company.id) state.company = company; },
  };
  const api = async (url, opts = {}) => {
    calls.push([opts.method || 'GET', url, opts.body]);
    const id = new URL(url, 'http://x').searchParams.get('project');
    if (opts.method === 'PATCH') { server[id] = { ...server[id], ...opts.body }; return server[id]; }
    return { company: server[id] || null };
  };
  const fetch = (url, opts) => new Promise((resolve) => { ups.push({ name: opts.body.name, done: () => resolve({ ok: true, json: async () => ({ file: `u-${opts.body.name}` }) }) }); });
  const words = { tr: (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), I18n: { upper: (s) => s.toUpperCase() } };
  const given = {
    state, Company, api, fetch, esc, ...words, $: find, $$: () => [], toast: (m) => toasts.push(m), document: { activeElement: null },
    botById: () => null, bots: [], statusWords: String, AiNotice: { allow: async () => {} },
  };
  new Function(...Object.keys(given), `${cut('async function sendBytes', '// A message box grows')}\n${read('company-settings.js')}`)(...Object.values(given));
  const root = element({}, { contains: () => false });
  const draw = () => Company.steps.settings(root, state.company);
  draw();
  const pick = (...names) => find('[data-ps-files]').onchange.call(null, find('[data-ps-files]').files = names.map((name) => ({ name })));
  return { calls, toasts, ups, state, root, draw, pick, find, said: () => find('.ps-uploading').textContent };
}
const project = (id, sources = []) => ({ id, name: id, start: id, color: '#ff6b35', sources, teams: [], bots: [], never: [], logins: [], standup: { on: false, time: '09:00' }, archived: false });
const link = { id: 's1', kind: 'link', name: 'site', url: 'https://a.test' };

for (const [then, shown] of [['another project is opened', 'taxes'], ['a new project is started', null]]) {
  test(`web: files go to the project they were picked for, though ${then} while they go up (#2624)`, async () => {
    const server = { garden: project('garden'), taxes: project('taxes', [link]) };
    const p = page(server, 'garden');
    p.pick('plan.pdf', 'list.txt');
    await settle();
    assert.equal(p.said(), 'Uploading 1 of 2');
    p.state.company = shown ? server[shown] : null;
    if (shown) { p.draw(); assert.doesNotMatch(p.root.innerHTML, /Uploading/, "not said in another project's settings"); }
    server.garden = project('garden', [link]); // a link the Chief added meanwhile
    p.ups[0].done(); await settle();
    p.ups[1].done(); await settle();
    const sent = p.calls.filter(([m]) => m === 'PATCH');
    assert.deepEqual(sent.map(([, url]) => url), ['/company?project=garden']);
    assert.deepEqual(sent[0][2].sources.map((s) => s.name), ['site', 'plan.pdf', 'list.txt'], 'added to the newest list');
    assert.deepEqual(server.taxes.sources, [link]);
    assert.deepEqual(p.toasts, []);
  });
}

test('web: a link added, or a source removed, while files are saved keeps them, and one too many is said (#2624)', async () => {
  const server = { garden: project('garden', [link]) };
  const p = page(server, 'garden');
  p.pick('a.txt');
  await settle();
  p.ups[0].done(); await settle();
  const form = p.find('[data-ps-link-form]'); form.url = { value: 'https://b.test', blur() {} };
  form.onsubmit({ preventDefault() {} }); // the page was not drawn again since the file came
  await settle();
  assert.deepEqual(server.garden.sources.map((s) => s.name), ['site', 'a.txt', 'b.test']);
  server.garden = project('garden', Array.from({ length: 20 }, (_, i) => ({ ...link, id: `s${i}` })));
  p.pick('c.txt'); await settle();
  p.ups[1].done(); await settle();
  assert.equal(server.garden.sources.length, 20);
  assert.deepEqual(p.toasts, ['Add at most 20 sources.']);
});

test('web: two batches for one project are both kept, and the settings say how far they are (#2624)', async () => {
  const server = { garden: project('garden') };
  const p = page(server, 'garden');
  p.pick('a.txt'); p.pick('b.txt');
  await settle();
  p.draw();
  assert.match(p.root.innerHTML, /role="status">Uploading 1 of 1 · Uploading 1 of 1</);
  p.ups.forEach((u) => u.done());
  await settle(); await settle();
  assert.deepEqual(server.garden.sources.map((s) => s.name), ['a.txt', 'b.txt']);
  assert.equal(p.said(), '');
});
