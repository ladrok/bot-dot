const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, makeBot, heldRun, waitFor } = require('./helpers');

test('Chief waiting activity survives HTTP reload and SSE reconnect, then clears on tool results and stop', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const bot = await makeBot(srv, { name: 'Proxmox Keeper' });
  const { run } = await heldRun(srv, bot);
  const otherBot = await makeBot(srv, { name: 'Backup Keeper' });
  const { run: otherRun } = await heldRun(srv, otherBot);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Check Proxmox' } });
  const rec = await srv.nextRun((r) => !!r.botdot);
  const events = [];
  const send = (event) => { events.push(event); fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events)); };
  const use = (id, name, input = {}) => send({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id) => send({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'Done' }] } });
  const message = async () => (await srv.api(`/chief/chats/${chat.id}`)).data.messages.at(-1);
  const activity = (text) => waitFor(async () => (await message()).activity?.text === text, { what: text, timeout: 2000 });
  use('wait1', 'mcp__botdot__wait_for_run', { runId: run.id });
  await activity('Waiting for Proxmox Keeper');
  for (let connection = 0; connection < 2; connection++) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 2000);
    try {
      const response = await fetch(`${srv.base}/api/chief/chats/${chat.id}/stream`, { signal: abort.signal });
      let stream = '';
      for await (const chunk of response.body) {
        stream += Buffer.from(chunk).toString();
        if (stream.includes('Waiting for Proxmox Keeper')) break;
      }
      assert.match(stream, /Waiting for Proxmox Keeper/);
    } finally { clearTimeout(timer); abort.abort(); }
  }
  use('read', 'Read', { file_path: '/tmp/example' });
  use('wait2', 'mcp__botdot__wait_for_run', { runId: otherRun.id });
  result('wait1');
  await activity('Waiting for Backup Keeper');
  result('wait2');
  await waitFor(async () => (await message()).activity?.tool === 'Read');
  result('read');
  await activity('Thinking');
  use('unknown', 'mcp__botdot__wait_for_run', { runId: 'missing' });
  await activity('Waiting for the bot to finish');
  await srv.api(`/chief/chats/${chat.id}/stop`, { method: 'POST' });
  await waitFor(async () => !(await message()).pending);
  assert.equal((await message()).activity, undefined);

  // Normal completion also drops a pending tool's activity, even without a tool result.
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'Try again' } });
  const next = await srv.nextRun((r) => !!r.botdot);
  fs.writeFileSync(path.join(srv.out, `events-${next.n}.json`), JSON.stringify([
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'last', name: 'mcp__botdot__wait_for_run', input: { runId: run.id } }] } },
  ]));
  await activity('Waiting for Proxmox Keeper');
  srv.release(next);
  await waitFor(async () => !(await message()).pending);
  assert.equal((await message()).activity, undefined);
  assert.equal((await message()).text, 'Done.');
});

// ADR 328, "What is said while it works": a voice conversation with the Chief says what it is doing after a long silence, in a
// spoken form the server gives a fixed phrase. It is on the chat's stream (and in what it replays), never in the chat.
test("the Chief's activity carries how a voice says it for a fixed phrase, and nothing for a name", async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const bot = await makeBot(srv, { name: 'Proxmox Keeper' });
  const { run } = await heldRun(srv, bot);
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'What bots do I have?' } });
  const rec = await srv.nextRun((r) => !!r.botdot);
  const events = [];
  const send = (event) => { events.push(event); fs.writeFileSync(path.join(srv.out, `events-${rec.n}.json`), JSON.stringify(events)); };
  const use = (id, name, input = {}) => send({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const message = async () => (await srv.api(`/chief/chats/${chat.id}`)).data.messages.at(-1);
  const seen = async () => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 3000);
    try {
      const response = await fetch(`${srv.base}/api/chief/chats/${chat.id}/stream`, { signal: abort.signal });
      let stream = '';
      for await (const chunk of response.body) { stream += Buffer.from(chunk).toString(); if (stream.includes('"type":"activity"')) break; }
      return JSON.parse(stream.match(/data: (\{"type":"activity".*\})/)[1]);
    } finally { clearTimeout(timer); abort.abort(); }
  };
  use('t1', 'mcp__botdot__list_bots');
  await waitFor(async () => (await message()).activity?.text === 'Checking your bots', { what: 'its line', timeout: 2000 });
  const fixed = await seen(); // a client that comes now gets it as it was sent last
  assert.equal(fixed.text, 'Checking your bots');
  assert.equal(fixed.spoken, 'Checking your bots.');
  assert.equal((await message()).activity.spoken, undefined, 'it is not in the chat');
  await new Promise((r) => setTimeout(r, 1100)); // a change is sent at most once a second
  use('t2', 'mcp__botdot__wait_for_run', { runId: run.id });
  await waitFor(async () => (await message()).activity?.text === 'Waiting for Proxmox Keeper', { what: 'a name', timeout: 2000 });
  const named = await seen();
  assert.equal(named.spoken, undefined, 'a line with a name has none: no name is said aloud');
  srv.release(rec);
  await waitFor(async () => !(await message()).pending);
  srv.unhold?.();
});
