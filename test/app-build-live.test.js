// What a build's run does now and what is kept when it fails (#2248, ADR 360): the live line the Building card draws
// (thinking, reading, writing a file, trying it, putting it on the Board) from each line of Claude Code's, partial messages
// included; and for a failed build its line, how long it ran, on which model, botdot's log line and the run's own log.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const apps = require('../lib/app-builds');
const appBoard = require('../lib/app-board');

const partial = (event) => ({ type: 'stream_event', event });
const start = (block) => partial({ type: 'content_block_start', index: 0, content_block: block });
const json = (s) => partial({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: s } });

test('the live line: thinking, a call as it starts, the file a write names as soon as its path is written', () => {
  const watch = apps.watcher();
  assert.deepEqual(watch({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 400 }), { kind: 'thinking', what: '' });
  assert.equal(watch({ type: 'system', subtype: 'init' }), null);
  assert.deepEqual(watch(start({ type: 'thinking', thinking: '' })), { kind: 'thinking', what: '' });
  assert.deepEqual(watch(start({ type: 'tool_use', name: 'mcp__botdot__write_app_file', input: {} })), { kind: 'write', what: '' });
  assert.equal(watch(json('{"pa')), null, 'no path yet');
  assert.deepEqual(watch(json('th": "js/app\\u002ejs", "content": "<!doc')), { kind: 'write', what: 'js/app.js' });
  assert.equal(watch(json('type html>')), null, 'the file is named once');
  assert.deepEqual(watch({ type: 'user', message: { content: [{ type: 'tool_result' }] } }), { kind: 'thinking', what: '' }, 'after a tool answered, it thinks');
  assert.deepEqual(watch(start({ type: 'tool_use', name: 'mcp__botdot__read_app_file' })), { kind: 'read', what: '' });
  assert.deepEqual(watch(start({ type: 'tool_use', name: 'mcp__botdot__try_app' })), { kind: 'try', what: '' });
  assert.deepEqual(watch({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__botdot__publish_app', input: {} }] } }), { kind: 'publish', what: '' });
  assert.equal(watch({ type: 'result' }), null);
});

function store(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const events = [];
  const made = apps.create({ dataDir: dir, emit: (...a) => events.push(a), now: () => new Date('2026-12-11T10:00:00Z') });
  return { dir, events, made };
}

test('the Board has what a build does now and since when, in memory only; a failed one keeps how long it ran', (t) => {
  const { dir, events, made } = store(t);
  const b = made.add({ ask: 'A to-do list' });
  made.questions(b.id, { title: 'To-do', questions: [] });
  assert.equal(made.now(b.id, { kind: 'thinking', what: '' }), true);
  assert.equal(made.now(b.id, { kind: 'thinking', what: '' }), false, 'the same twice is told once');
  assert.equal(made.now(b.id, { kind: 'dancing', what: '' }), false);
  const v = made.views()[0];
  assert.equal(v.startedAt, '2026-12-11T10:00:00.000Z');
  assert.deepEqual(v.now, { kind: 'thinking', what: '', at: '2026-12-11T10:00:00.000Z' });
  assert.ok(events.some(([name, e]) => name === 'app-build' && e.id === b.id && e.state === 'building'), 'the apps are told');
  assert.equal(apps.create({ dataDir: dir, emit() {} }).views()[0].now, undefined, 'never in the file');
  made.fail(b.id, 'It stopped making progress', { elapsedMs: 312_000.4, model: 'deepseek-v4.1-flash', kind: 'idle', detail: 'x'.repeat(3000) });
  const failed = made.get(b.id);
  assert.deepEqual([failed.elapsedMs, failed.model, failed.kind, failed.detail.length], [312_000, 'deepseek-v4.1-flash', 'idle', 2000]);
  const fv = made.views()[0];
  assert.equal(fv.now, undefined);
  assert.equal(fv.elapsedMs, 312_000);
  assert.equal(fv.model, undefined, "the model and the run's words are botdot's, not the apps'");
  assert.equal(fv.detail, undefined);
  // It survives a restart, and a build again clears it.
  const again = apps.create({ dataDir: dir, emit() {} });
  assert.equal(again.get(b.id).model, 'deepseek-v4.1-flash');
  again.building(b.id, []);
  assert.equal(again.get(b.id).elapsedMs, undefined);
});

// app-board with fakes: the run is a function that hands events and then ends as the test says.
function board(t, runApp) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-board-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const builds = apps.create({ dataDir: dir, emit() {} });
  const said = [];
  const made = appBoard.create({
    builds, runApp, dataDir: dir, askClaude: async () => '{"title":"To-do","questions":[]}',
    pages: {}, board: {}, findPage: () => null, kit: { files: () => [] }, appData: { get: () => null },
    say: (chatId, text) => said.push(text),
  });
  return { dir, builds, made, said };
}
const until = async (fn) => { for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); } throw new Error('never'); };

test('a build ended by its silence says so on its card and in the chat, logs why, and keeps its run\'s log', async (t) => {
  const logged = [];
  const error = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  t.after(() => { console.error = error; });
  let seen = null;
  const { dir, builds, made, said } = board(t, async ({ onEvent }) => {
    onEvent({ type: 'system', subtype: 'init', model: 'deepseek-v4.1-flash' });
    onEvent({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 900 });
    onEvent(start({ type: 'tool_use', name: 'mcp__botdot__write_app_file' }));
    onEvent(json('{"path":"app.js","content":"'));
    seen = builds.views()[0];
    onEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__botdot__write_app_file', input: { path: 'app.js', content: '' } }] } });
    throw Object.assign(new Error('a app failed: Error: the provider hung up'), { timeout: true, endedBy: 'idle', elapsedMs: 301_000, model: 'deepseek-v4.1-flash', stderr: 'Error: the provider hung up' });
  });
  const { build } = await made.begin({ ask: 'A to-do list', chatId: 'c1' });
  const failed = await until(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id));
  assert.deepEqual(seen.now, { kind: 'write', what: 'app.js', at: seen.now.at }, 'the card said which file it wrote while it wrote it');
  assert.equal(failed.error, 'It stopped making progress');
  assert.equal(failed.tries, 1, 'built once more by itself before it failed (#2249)');
  assert.deepEqual([failed.kind, failed.elapsedMs, failed.model, failed.detail], ['idle', 301_000, 'deepseek-v4.1-flash', 'Error: the provider hung up']);
  assert.deepEqual(failed.steps, [{ kind: 'write', what: 'app.js' }]);
  await until(() => said.length);
  assert.match(said[0], /couldn't be built: It stopped making progress\./);
  const line = logged.find((l) => l.includes(build.id));
  assert.match(line, /\[apps\] build \w+ failed after 301 s on deepseek-v4\.1-flash: idle: a app failed: Error: the provider hung up/);
  const log = fs.readFileSync(path.join(dir, 'app-build-logs', `${build.id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(log[0].build, build.id);
  assert.ok(log.some((e) => e.type === 'system' && e.subtype === 'thinking_tokens'), 'its events are kept');
  assert.ok(!log.some((e) => e.type === 'stream_event'), 'not the partial messages');
  assert.deepEqual([log.at(-1).end, log.at(-1).kind, log.at(-1).endedBy, log.at(-1).stderr], ['failed', 'idle', 'idle', 'Error: the provider hung up']);
});

test('a build ended at its limit says it took too long; only the newest logs are kept', async (t) => {
  let n = 0;
  const { dir, builds, made } = board(t, async () => { n += 1; throw Object.assign(new Error('a app failed: no answer'), { timeout: true, endedBy: 'limit', elapsedMs: 1_800_000, model: 'm' }); });
  const logs = path.join(dir, 'app-build-logs');
  fs.mkdirSync(logs, { recursive: true });
  for (let i = 0; i < 25; i++) { const f = path.join(logs, `old${i}.jsonl`); fs.writeFileSync(f, '{}\n'); fs.utimesSync(f, new Date(2020, 0, 1 + i), new Date(2020, 0, 1 + i)); }
  const { build } = await made.begin({ ask: 'A big app' });
  const failed = await until(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id));
  assert.equal(failed.error, 'Took too long');
  assert.equal(n, 2, 'a failure that passes: built once more by itself (#2249)');
  assert.equal(failed.kind, 'too-long', "not `limit`, a usage limit's kind");
  const kept = fs.readdirSync(logs);
  assert.equal(kept.length, 20);
  assert.ok(kept.includes(`${build.id}.jsonl`));
  assert.ok(!kept.includes('old0.jsonl'), 'the oldest went');
});

test('a build that answers FAILED keeps its model from the start of its run, and says so in the log', async (t) => {
  const logged = [];
  const error = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  t.after(() => { console.error = error; });
  const { builds, made } = board(t, async ({ onEvent }) => { onEvent({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-5' }); return 'I tried.\nFAILED: the kit was missing'; });
  const { build } = await made.begin({ ask: 'A to-do list' });
  const failed = await until(() => builds.get(build.id)?.state === 'failed' && builds.get(build.id));
  assert.deepEqual([failed.error, failed.kind, failed.model], ['the kit was missing', 'failed', 'claude-sonnet-5-5']);
  assert.ok(logged.some((l) => /on claude-sonnet-5-5: failed:/.test(l)));
});
