// The setup's changes on their way to botdot (public/company.js, Company.save): each PATCH carries a whole list, so they
// go one after another in the order they were made, stay drawn over what botdot says meanwhile, and one that is refused
// says why and holds up none of the others.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read } = require('./web-page');

const later = () => { let done; const promise = new Promise((r) => { done = r; }); return { promise, done }; };
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const plain = (x) => JSON.parse(JSON.stringify(x));

// company.js against a stand-in page: `answer` is what botdot says to each call.
function page(answer, { projects, features = ['company', 'projects-many'] }) {
  const calls = [];
  const toasts = [];
  const state = { features, bots: [], view: 'chat', projects, company: projects[0] };
  const ctx = vm.createContext({
    state, window: {}, document: {}, location: { hash: '' }, matchMedia: () => ({ matches: false }), localStorage: { getItem: () => null, setItem() {} },
    $: () => null, $$: () => [], tr: (t) => t, trn: (n, a, b) => (n === 1 ? a : b), esc: String, console, setTimeout, clearTimeout, addEventListener() {},
    toast: (m) => toasts.push(m),
    api: async (path, o = {}) => { const call = { path, method: o.method || 'GET', body: o.body && plain(o.body) }; calls.push(call); return answer(call); },
  });
  const src = read('company.js');
  // The page's drawing is not under test: nothing is on screen.
  vm.runInContext(`${src}\n;globalThis.Company = Company;`, ctx);
  return { Company: ctx.Company, state, calls, toasts, patches: () => calls.filter((c) => c.method === 'PATCH') };
}
const story = (text) => ({ stories }) => ({ stories: [...stories.filter((t) => t !== text), text] });

test('web: quick answers reach botdot in the order they were given and stay drawn', async () => {
  let botdot = { id: 'p1', stories: [] };
  const gates = [later(), later()];
  let n = 0;
  const p = page(async (c) => { if (c.method === 'PATCH') { await gates[n++].promise; botdot = { ...botdot, ...c.body }; } return plain(botdot); }, { projects: [botdot] });
  const one = p.Company.save(story('Plant'));
  const two = p.Company.save(story('Water'));
  assert.deepEqual(plain(p.state.company.stories), ['Plant', 'Water'], 'drawn at once');
  assert.equal(p.Company.saving(), 2);
  gates[1].done(); // the second would be answered first, were it sent
  await tick();
  assert.equal(p.patches().length, 1, 'one at a time');
  p.Company.projectChanged({ id: 'p1', project: { id: 'p1', stories: [], name: 'Garden' } });
  assert.deepEqual(plain(p.state.company.stories), ['Plant', 'Water'], 'the feed does not undo them');
  assert.equal(p.state.company.name, 'Garden', 'and its own news is shown');
  gates[0].done();
  assert.equal(await one, true);
  assert.deepEqual(plain(p.state.company.stories), ['Plant', 'Water'], 'nor does the answer to the first');
  assert.equal(await two, true);
  assert.deepEqual(p.patches().map((c) => c.body.stories), [['Plant'], ['Plant', 'Water']]);
  assert.deepEqual(botdot.stories, ['Plant', 'Water']);
  assert.equal(p.Company.saving(), 0);
});

test('web: a refused save says why, goes off the screen, and the one after it is saved without it', async () => {
  let botdot = { id: 'p1', stories: [] };
  const p = page(async (c) => {
    if (c.path.startsWith('/company/list')) return { projects: [plain(botdot)] };
    if (c.body.stories.includes('Plant')) throw new Error('That story is too long.');
    botdot = { ...botdot, ...c.body };
    return plain(botdot);
  }, { projects: [botdot] });
  const one = p.Company.save(story('Plant'));
  const all = p.Company.settled();
  const two = p.Company.save(story('Water'));
  assert.equal(await one, false);
  assert.equal(await all, false, 'what waits for it hears that one was refused');
  assert.equal(await two, true);
  assert.deepEqual(p.toasts, ['That story is too long.']);
  assert.deepEqual(botdot.stories, ['Water']);
  assert.deepEqual(plain(p.state.company.stories), ['Water']);
  assert.equal(await p.Company.settled(), true, 'nothing on its way');
});

test('web: a change is saved to its own project after another one is shown', async () => {
  const gate = later();
  const p = page(async (c) => { await gate.promise; return { id: 'p1', ...c.body }; }, { projects: [{ id: 'p1', stories: [] }, { id: 'p2', stories: [] }] });
  const one = p.Company.save(story('Plant'));
  const two = p.Company.save(story('Water'));
  p.state.company = p.state.projects[1];
  gate.done();
  await Promise.all([one, two]);
  assert.deepEqual(p.patches().map((c) => c.path), ['/company?project=p1', '/company?project=p1']);
  assert.equal(p.state.company.id, 'p2', 'the one shown stays');
  assert.deepEqual(plain(p.state.projects.find((x) => x.id === 'p1').stories), ['Plant', 'Water']);
});

test('web: a project read before botdot answered a change is read again, not put back', async () => {
  let botdot = { id: 'p1', stories: [] };
  const old = later();
  let lists = 0;
  const p = page(async (c) => {
    if (c.method === 'PATCH') { botdot = { ...botdot, ...c.body }; return plain(botdot); }
    const then = plain(botdot);
    if (++lists === 1) await old.promise;
    return { projects: [then] };
  }, { projects: [botdot] });
  const read = p.Company.load();
  await p.Company.save(story('Plant'));
  old.done();
  await read;
  assert.equal(lists, 2);
  assert.deepEqual(plain(p.state.company.stories), ['Plant']);
});

test('web: a read that never ends after a refused save holds up none of the later ones', async () => {
  const p = page(async (c) => {
    if (c.method !== 'PATCH') return new Promise(() => {});
    if (c.body.stories.includes('Plant')) throw new Error('No.');
    return { id: 'p1', ...c.body };
  }, { projects: [{ id: 'p1', stories: [] }] });
  p.Company.save(story('Plant'));
  assert.equal(await p.Company.save(story('Water')), true);
});

test('web: a change asked of the team goes in its turn, and an edit made meanwhile stays', async () => {
  const chief = later();
  let botdot = { id: 'p1', stories: [] };
  const p = page(async (c) => { botdot = { ...botdot, ...c.body }; return plain(botdot); }, { projects: [botdot] });
  const change = p.Company.save(() => ({}), async () => { await chief.promise; botdot = { id: 'p1', stories: [], team: 'new' }; return plain(botdot); });
  const edit = p.Company.save(story('Plant'));
  await tick();
  assert.equal(p.patches().length, 0, 'after the Chief');
  chief.done();
  assert.equal(await change, true);
  await edit;
  assert.deepEqual(botdot, { id: 'p1', stories: ['Plant'], team: 'new' });
  assert.match(read('company-team.js'), /if \(await call\('\/company\/proposal\/chat', \{ text \}\)\) ui\.draft = '';/);
});

test('web: the setup saves its answers and its team through Company.save, and asks the Chief once they are saved', () => {
  const about = read('company-about.js');
  const team = read('company-team.js');
  for (const js of [about, team]) assert.doesNotMatch(js, /'PATCH'[^\n]*(about|stories|never|starter|deliverBy)/, 'no PATCH of its own');
  assert.match(about, /const save = \(edit\) => \{ Company\.save\(edit\); Company\.redraw\(\); \};/);
  assert.match(about, /async function swot\(\) \{[\s\S]*?const url = Company\.at\('\/company\/swot'\);[\s\S]*?await Company\.settled\(\);[\s\S]*?await ask\(url,/, 'of the project it was asked in');
  assert.match(team, /async function propose\(\) \{[\s\S]*?await Company\.settled\(\);[\s\S]*?await api\(url/);
  assert.match(team, /async function create\(shownReview\) \{[\s\S]*?if \(!\(await Company\.settled\(\)\)\) return refused\(\);/, 'no team without what its cards show');
});

test('web: a name typed and left by a press on a button does not draw that button again, and a refused team leaves another project where it is', () => {
  const team = read('company-team.js');
  const blur = team.split('\n').find((l) => l.includes('rf.name.onblur'));
  assert.match(blur, /rf\.outerHTML = named\(done\(true\)\); wireRename\(\);/);
  assert.doesNotMatch(blur, /redraw/, 'the press would lose its click');
  assert.doesNotMatch(team.split('\n').find((l) => l.includes('const done = (keep)')), /redraw/);
  assert.match(team, /const refused = \(\) => \{ ui\.creating = false; if \(state\.company\?\.id === id\) Company\.go\('team'\); \};/);
});
