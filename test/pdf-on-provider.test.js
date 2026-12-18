// A PDF attached on another model provider (#2319): on OpenCode Go's DeepSeek, the PDF Claude Code's Read sends was
// refused ("unknown variant `file`"), and so was every later turn of that chat. Now a run on a provider is pointed at
// the PDF's readable copy and may not Read a PDF, a run on Claude reads the PDF as before, and a chat whose session
// the model's server refused starts a new session on its next turn, handed the chat as records.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { startServer, makeBot } = require('./helpers');
const { textPdf } = require('./fixtures/make-pdf');
const { kit, LIST } = require('./carry-on-helpers');

const KEY = 'sk-go-provider-KEY-0123456789-wxyz';
const REFUSED = 'API Error: 400 Upstream request failed: [400] Failed to deserialize the JSON body into the target type: messages.83: unknown variant `file`, expected one of `text`, `refusal`, `image_url`, `video_url`';
const stand = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url.endsWith('/v1/models') ? { data: [{ id: 'model-a' }, { id: 'model-b' }] } : { content: [{ type: 'text', text: 'OK' }] }));
  });
});

let srv;
before(async () => {
  await new Promise((r) => stand.listen(0, '127.0.0.1', r));
  srv = await startServer({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'subscription-token-AAAA' } });
  const saved = await srv.api('/setup/claude/provider', { method: 'PUT', body: { preset: 'custom', url: `http://127.0.0.1:${stand.address().port}`, key: KEY, big: 'model-a', small: 'model-b' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
});
after(async () => {
  for (const f of ['error-result-once.txt', 'uuid-sessions']) fs.rmSync(path.join(srv.out, f), { force: true });
  await srv?.stop();
  stand.closeAllConnections();
  stand.close();
});

const PDF = textPdf([['Home insurance policy', 'Policy number GC-2026-12']]);
const upload = async (to) => {
  const up = await srv.api(`/uploads?to=${to}`, { method: 'POST', raw: PDF, headers: { 'X-File-Name': 'policy.pdf' } });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  return up.data;
};
const chiefReply = async (chatId) => {
  for (let i = 0; i < 200; i++) {
    const c = (await srv.api(`/chief/chats/${chatId}`)).data;
    const last = c.messages.at(-1);
    if (!c.busy && last.role === 'chief' && !last.pending) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no Chief reply');
};
const send = async (chatId, text, attachments = []) => {
  const sent = await srv.api(`/chief/chats/${chatId}/messages`, { method: 'POST', body: { text, attachments } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const run = await srv.nextRun((x) => x.stdin.includes(text), `the Chief turn "${text}"`);
  return { run, reply: await chiefReply(chatId) };
};
const denied = (run) => run.args.slice(run.args.indexOf('--disallowedTools') + 1).filter((a) => a.startsWith('Read('));

test('an attached PDF gets a readable copy of its text', async () => {
  const up = await upload('chief');
  assert.match(up.readable, /policy\.pdf\.txt$/);
  assert.equal(fs.readFileSync(path.join(srv.data, 'workspaces', '_chief', up.readable), 'utf8'), '## Page 1\nHome insurance policy\nPolicy number GC-2026-12');
});

test('the Chief on Claude reads the PDF itself, as before', async () => {
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'sonnet' } });
  const up = await upload('chief');
  srv.reply('Noted.');
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  const { run } = await send(chat.id, 'remember this on claude', [up]);
  assert.match(run.stdin, new RegExp(`- policy\\.pdf: ${up.file.replace(/\./g, '\\.')}$`, 'm'));
  assert.doesNotMatch(run.stdin, /policy\.pdf\.txt/);
  assert.deepEqual(denied(run), []);
});

test('the Chief on a provider reads the PDF\'s copy and may not Read a PDF; a chat whose session the provider refuses starts a new one in the same turn', async () => {
  await srv.api('/settings', { method: 'PUT', body: { chiefModel: 'provider:custom:model-a' } });
  const up = await upload('chief');
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  srv.reply('Hello.');
  const first = await send(chat.id, 'hello before the file');

  // The chat's session is refused (as one that already holds a PDF the model can't take): the same turn starts again
  // at once in a new session, handed the chat as records.
  fs.writeFileSync(path.join(srv.out, 'error-result-once.txt'), REFUSED);
  srv.reply('I remember: policy GC-2026-12.');
  const sent = await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'remember this', attachments: [up] } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const tried = await srv.nextRun((x) => x.stdin.includes('remember this'), 'the turn in the chat\'s session');
  const fresh = await srv.nextRun((x) => x.stdin.includes('remember this'), 'the turn in a new session');
  const reply = await chiefReply(chat.id);
  assert.equal(tried.args[tried.args.indexOf('--resume') + 1], `fake-${first.run.n}`, 'it went on in the chat\'s session first');
  assert.ok(!fresh.args.includes('--resume'), 'then in a new session');
  assert.match(fresh.stdin, /<chat-history>[\s\S]*Owner: hello before the file[\s\S]*Chief: Hello\.[\s\S]*<\/chat-history>/);
  for (const run of [tried, fresh]) {
    assert.match(run.stdin, /- policy\.pdf: \S+policy\.pdf\.txt \(the text of the PDF \S+policy\.pdf: read this copy, not the PDF, which your model can't open\)/);
    assert.match(run.stdin, /<file name="policy\.pdf">\n## Page 1\nHome insurance policy/);
    assert.deepEqual(denied(run), ['Read(//**/*.pdf)', 'Read(//**/*.PDF)']);
  }
  assert.equal(reply.error, undefined);
  assert.equal(reply.text, 'I remember: policy GC-2026-12.');
  assert.equal((await srv.api(`/chief/chats/${chat.id}`)).data.messages.filter((m) => m.role === 'chief').length, 2, 'one reply to the message');

  // The turn after that goes on in that new session, without the records again.
  srv.reply('Yes.');
  const after = await send(chat.id, 'still there?');
  assert.equal(after.run.args[after.run.args.indexOf('--resume') + 1], `fake-${fresh.n}`);
  assert.doesNotMatch(after.run.stdin, /<chat-history>/);
});

test('a turn the provider refused in a new session leaves the chat to start a new one on the next message', async () => {
  const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
  fs.writeFileSync(path.join(srv.out, 'error-result-once.txt'), REFUSED);
  const failed = await send(chat.id, 'first words');
  assert.ok(!failed.run.args.includes('--resume'));
  assert.ok(failed.reply.error, 'the provider refused it');
  srv.reply('Back.');
  const next = await send(chat.id, 'are you back');
  assert.ok(!next.run.args.includes('--resume'), 'a new session, not the refused one');
  assert.match(next.run.stdin, /<chat-history>[\s\S]*Owner: first words[\s\S]*<\/chat-history>/);
  assert.equal(next.reply.text, 'Back.');
});

test('a bot on a provider reads the PDF\'s copy and may not Read a PDF; one on Claude reads the PDF', async () => {
  const onProvider = await makeBot(srv, { name: 'Paper Clerk', emoji: '📎', model: 'provider:custom:model-a' });
  const onClaude = await makeBot(srv, { name: 'Claude Clerk', emoji: '📄', model: 'sonnet' });
  for (const [bot, readsPdf] of [[onProvider, false], [onClaude, true]]) {
    const up = await upload(`bot:${bot.id}`);
    srv.reply('Filed.');
    const r = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: `file the policy ${bot.name}`, attachments: [up] } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await srv.finished(r.data.id);
    const run = await srv.nextRun((x) => x.stdin.includes(`file the policy ${bot.name}`), `${bot.name}'s run`);
    if (readsPdf) {
      assert.doesNotMatch(run.stdin, /policy\.pdf\.txt/);
      assert.deepEqual(denied(run), []);
    } else {
      assert.match(run.stdin, /policy\.pdf\.txt \(the text of the PDF/);
      assert.deepEqual(denied(run), ['Read(//**/*.pdf)', 'Read(//**/*.PDF)']);
    }
  }
});

test("a bot on a provider whose run carries on in a session the provider refuses starts afresh, once", async () => {
  const { asksOf, answer, refused, carriedOn } = kit(srv);
  fs.writeFileSync(path.join(srv.out, 'uuid-sessions'), ''); // sessions with ids as Claude Code writes them (ADR 166)
  const bot = await makeBot(srv, { name: 'Filer', emoji: '🗂️', allowedTools: ['Read'], model: 'provider:custom:model-a' });
  srv.reply("I can't run commands yet.");
  const first = await refused(bot, [LIST], { prompt: 'File the insurance papers' });
  const [card] = await asksOf(bot);
  fs.writeFileSync(path.join(srv.out, 'error-result-once.txt'), REFUSED);
  srv.reply('Filed.');
  await answer(card, true);
  const next = await carriedOn(bot, first);
  const runs = srv.runs().filter((x) => x.args.includes(`${bot.emoji} ${bot.name}`));
  const [tried, fresh] = runs.slice(-2);
  assert.equal(tried.args[tried.args.indexOf('--resume') + 1], first.sessionId, 'it tried the session first');
  assert.ok(!fresh.args.includes('--resume'), 'then started afresh');
  assert.ok(fresh.stdin.includes(`<request>\n${first.prompt}\n</request>`));
  assert.deepEqual([next.status, next.result, next.error], ['success', 'Filed.', null]);
});
