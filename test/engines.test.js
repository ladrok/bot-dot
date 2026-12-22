// The one seam of the engines (lib/engines.js, ADR 370): every engine answers the same questions, and one botdot does not know is an error.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const engines = require('../lib/engines');

const identity = { enabled: false }; // a server that runs as an ordinary user, as the tests do
const ROUTES = {
  claude: { engine: 'claude', connection: 'claude' },
  codex: { engine: 'codex', connection: 'codex', model: 'gpt-5.4', key: 'k' },
  vibe: { engine: 'vibe', connection: 'mistral', model: 'm', vibeCredential: { key: 'k' } },
  agy: { engine: 'agy', connection: 'agy-google', model: 'g', google: { dir: '/nowhere' } },
};
const run = (more = {}) => ({ kind: 'run', routed: true, stopped: null, sideQuestion: false, memoryOnly: false, ...more });
const look = (what) => ({ kind: 'look', what });

// What each engine does, one row for each kind of work. Google's terms keep short calls and replays off agy (ADR 358).
const MAY = [
  ['a bot run', run(), { claude: true, codex: true, vibe: true, agy: true }],
  ['a run that is none of its work', run({ routed: false }), { claude: true, codex: false, vibe: false, agy: false }],
  ['a side question of a bot', run({ sideQuestion: true }), { claude: true, codex: true, vibe: true, agy: false }],
  ['a memory run', run({ memoryOnly: true }), { claude: true, codex: true, vibe: true, agy: false }],
  ['a run that carries on after another engine', run({ stopped: { model: 'agy:pilot' } }), { claude: true, codex: true, vibe: true, agy: false }],
  ['a turn of the Chief', { kind: 'turn' }, { claude: true, codex: true, vibe: true, agy: true }],
  ['a look', look('look'), { claude: true, codex: true, vibe: true, agy: true }],
  ['a card', look('card'), { claude: true, codex: true, vibe: true, agy: true }],
  ['the memory review', look('review'), { claude: true, codex: true, vibe: true, agy: false }],
  ['a look nobody listed', look('app'), { claude: true, codex: false, vibe: false, agy: false }],
  ['a /btw beside the Chief', { kind: 'aside' }, { claude: true, codex: true, vibe: true, agy: false }],
  ['a replay', { kind: 'replay' }, { claude: true, codex: true, vibe: true, agy: false }],
  ['a short call', { kind: 'short', what: 'for icons' }, { claude: true, codex: true, vibe: true, agy: false }],
];

test('every engine says what work it does, and gives a reason for what it does not', () => {
  assert.deepEqual(Object.keys(engines.ENGINES).sort(), Object.keys(ROUTES).sort(), 'a new engine has its row here');
  for (const [name, work, expected] of MAY) {
    for (const [engine, yes] of Object.entries(expected)) {
      const it = engines.of(ROUTES[engine]);
      assert.equal(it.may(work), yes, `${engine}: ${name}`);
      if (!yes) assert.ok(it.problem({ route: ROUTES[engine], identity, lang: 'en', work }), `${engine} says why not: ${name}`);
    }
  }
});

test('every engine has the whole interface', () => {
  for (const [name, engine] of Object.entries(engines.ENGINES)) {
    assert.equal(engine.name, name);
    for (const fn of ['may', 'problem', 'failed', 'tools', 'open', 'ask']) assert.equal(typeof engine[fn], 'function', `${name}.${fn}`);
    const turn = engine.open({ identity, principal: 'b', cwd: '/', route: ROUTES[name], lang: 'en', role: 'owner' });
    for (const fn of ['start', 'drive', 'nudge', 'interrupt', 'close']) assert.equal(typeof turn[fn], 'function', `${name} turn.${fn}`);
    assert.equal(turn.driving, false);
    assert.equal(turn.interrupt(), false, 'nothing runs yet: the caller ends the process itself');
    turn.nudge();
    turn.close();
    // An app server's plain failure is a sentence of botdot's; Claude Code's own words say its failures.
    assert.equal(!!engine.failed('en'), engine.appServer, name);
  }
});

test('an engine botdot does not know is an error, never Claude', () => {
  for (const route of [{ engine: 'gemini' }, { engine: 'constructor' }, {}, null]) assert.throws(() => engines.of(route), /no engine called/);
  assert.equal(engines.isAppServer('chief-user'), false, 'a chat whose session lives with a user is Claude Code’s');
  assert.equal(engines.isAppServer('toString'), false);
});

test('only Claude Code is started by the caller’s own function', async () => {
  let asked = 0;
  const claude = async () => { asked++; return 'from Claude'; };
  assert.equal(await engines.of(ROUTES.claude).ask({ claude }), 'from Claude');
  await assert.rejects(engines.of(ROUTES.agy).ask({ route: ROUTES.agy, identity, lang: 'en', claude, work: { kind: 'replay' } }), /Google sign-in/);
  await assert.rejects(engines.of({ engine: 'vibe' }).ask({ identity, principal: 'chief', route: { engine: 'vibe', connection: 'mistral' }, lang: 'en', prompt: 'x', ms: 1000, claude, work: { kind: 'aside' } }), /Mistral/);
  assert.equal(asked, 1);

  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough() });
  const turn = engines.of(ROUTES.claude).open({});
  assert.equal(turn.start({ claude: () => child }), child, 'at once: a process that fails to start is heard');
  turn.drive(child, { prompt: 'the message' });
  assert.equal(String(child.stdin.read()), 'the message');
});

test('a record names the engine it ran on, also by an id no longer offered', () => {
  for (const [model, name] of [['codex:gpt-5.4', 'codex'], ['chatgpt:gpt-5.4', 'codex'], ['vibe:gone', 'vibe'], ['agy:google:g', 'agy'], ['agy:pilot', 'agy'], ['sonnet', 'claude'], ['', 'claude'], [null, 'claude']]) {
    assert.equal(engines.ofModel(model).name, name, String(model));
  }
});

test('the callers ask the seam and name no engine', () => {
  for (const file of ['bots.js', 'chief.js', 'dresser.js', 'routes/room-turn.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', file), 'utf8');
    assert.doesNotMatch(src, /\bengine\s*[!=]==?\s*['"]|\[[^\]\n]*['"](codex|vibe|agy)['"][^\]\n]*\]\.includes\(/, `${file} compares an engine’s name: ask lib/engines.js`);
  }
});
