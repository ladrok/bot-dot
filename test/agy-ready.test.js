// agy answers session/new before it has taken in the tools its MCP servers listed (ADR 357): a turn's prompt waits until each of the run's
// tool servers has answered agy its tools/list, and a moment after. A stand-in for agy's side of the protocol, so no binary is needed.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const agy = require('../lib/agy-run');

// What agy's process looks like to drive(): its stdin, where botdot writes, and its stdout, where it answers. `sent` is each method botdot asked.
function fakeAgy() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = () => {};
  const sent = [];
  let buffer = '';
  child.stdin.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      if (!message.method) continue;
      sent.push({ method: message.method, at: Date.now() });
      const answer = (result) => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n');
      if (message.method === 'initialize') answer({ protocolVersion: 1 });
      if (message.method === 'session/new') answer({ sessionId: 's1', configOptions: [{ id: 'model', currentValue: 'agy-fixture', options: [{ value: 'agy-fixture' }] }] });
      if (message.method === 'session/prompt') {
        child.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } } }) + '\n');
        answer({ stopReason: 'end_turn' });
      }
    }
  });
  return { child, sent };
}

const drive = (child, ready, events) => agy.drive(child, { cwd: '/tmp', model: 'agy-fixture', instructions: '', prompt: 'Hi', offered: new Set(), lang: 'en',
  onEvent: (event) => events.push(event), onActivity() {}, ready });

test('the prompt waits until every tool server has answered agy its list, and a moment more', async () => {
  const { child, sent } = fakeAgy();
  const listed = Promise.withResolvers();
  const events = [];
  drive(child, listed.promise, events);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(sent.some((m) => m.method === 'session/new'), 'the session was made');
  assert.ok(!sent.some((m) => m.method === 'session/prompt'), 'no prompt before the list');
  const at = Date.now();
  listed.resolve();
  const result = await new Promise((resolve) => { const check = () => { const r = events.find((e) => e.type === 'result'); if (r) resolve(r); else setTimeout(check, 20); }; check(); });
  assert.equal(result.result, 'Done.');
  const prompt = sent.find((m) => m.method === 'session/prompt');
  assert.ok(prompt.at - at >= agy.SETTLE_MS - 20, `the prompt came ${prompt.at - at} ms after the list`);
});

test('Stop while the turn waits for its tools ends it without a prompt', async () => {
  const { child, sent } = fakeAgy();
  const events = [];
  const control = drive(child, new Promise(() => {}), events);
  await new Promise((resolve) => setTimeout(resolve, 100));
  control.interrupt();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(!sent.some((m) => m.method === 'session/prompt'));
  assert.ok(!events.some((e) => e.type === 'result' && !e.is_error), 'no answer');
});
