#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const home = process.env.VIBE_HOME;
const write = (...values) => process.stdout.write(values.map(value => JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n').join(''));
const config = path.resolve(home, '../..');
const token = path.join(home, 'oidc_tokens.json');
const fixture = name => fs.existsSync(path.join(config, name));
let answerSession, polled = false, probeReply = 'OK';
async function tool(method, params) {
  const socket = require('node:net').createConnection(process.argv[3]);
  socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n');
  let reply = '';
  for await (const chunk of socket) reply += chunk;
  return JSON.parse(reply).result;
}
const run = process.argv[2] === '--agent-socket';
const read = require('node:readline').createInterface({ input: process.stdin });
read.on('line', async line => {
  const { id, method, params, result } = JSON.parse(line);
  const answer = result => write({ id, result });
  assert.equal(process.env.MISTRAL_API_KEY, undefined);
  assert.equal(process.env.BOTDOT_VIBE_TOKEN, undefined);
  if (run) {
    assert.ok(!fs.existsSync(token));
    if (method === 'initialize') {
      assert.equal(params.capabilities.platformCredentials.kind, 'oidc_id_token');
      answer({ protocolVersion: 1, serverInfo: { version: '3.2.2' } });
    }
    if (method === 'session/start') {
      answerSession = () => answer({ state: { session: { id: 'session' } } });
      assert.equal(params.model, undefined);
      write({ id: 'auth', method: 'platformCredentials/resolve', params: { audience: 'https://api.mistral.ai', minimumValidityMs: 60000 } });
    }
    if (id === 'auth') {
      if (result.status !== 'ready') process.exit(1);
      if (result.organizationId === 'wrong-answer') probeReply = 'wrong answer';
      else assert.equal(result.organizationId, 'org');
      assert.match(result.token, /^test[.].+[.]short$/);
      answerSession();
    }
    if (method === 'turn/start') {
      const started = { id, result: { turnId: 'turn' } };
      const update = (method, fields) => ({ method, params: { sessionId: 'session', turnId: 'turn', ...fields } });
      const mail = params.message[0].text.includes('Send the Vibe fixture message.');
      let text = params.message[0].text.includes('Reply from the Chief.') ? 'The Chief replied through Vibe.' : probeReply;
      if (mail) {
        write(started);
        const { tools } = await tool('agent/initialize', { protocolVersion: 2, vibeVersion: '3.2.2' });
        assert.ok(tools.some(t => t.name === 'connector_run'));
        const result = await tool('tools/call', { caller: { sessionId: 'session', rootSessionId: 'session' },
          name: 'botdot.connector_run', input: { app: 'gmail', action: 'GMAIL_SEND_EMAIL',
            arguments: { recipient_email: 'owner@example.test', subject: 'Vibe', body: 'Test' } } });
        assert.ok(!result.error);
        text = 'Sent through Vibe.';
      }
      // A quick verification can deliver all three JSON-RPC lines in a single pipe read.
      write(...(mail ? [] : [started]),
        update('history/entryAdded', { entry: { id: 'answer', type: 'message', role: 'assistant', content: [{ type: 'text', text }] } }),
        update('turn/completed', { turn: { id: 'turn', status: 'completed' } }));
    }
    return;
  }
  if (method === 'platformCredentials/headers') {
    assert.equal(fs.readFileSync(token, 'utf8'), 'private-refresh');
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + (fixture('short-token') ? 3 : 3600) })).toString('base64url');
    answer({ headers: { Authorization: 'Bearer test.' + payload + '.short', 'x-external-organization-id': fixture('bad-answer') ? 'wrong-answer' : 'org' } });
  }
  if (method === 'setup/oidc-clear') answer({});
  if (method === 'initialize') {
    assert.equal(process.env.VIBE_TOKEN_STORE, 'file');
    assert.equal(params.clientInfo.entrypoint, 'cli');
    answer({ protocolVersion: 1, serverInfo: { version: '3.2.2' } });
  }
  if (method === 'setup/oidc-start') {
    assert.deepEqual(params, { flow: 'device', delegated: true });
    answer({ attemptId: 'private-attempt', flow: 'device' });
  }
  if (method === 'setup/oidc-poll') {
    assert.equal(params.attemptId, 'private-attempt');
    if (polled && fixture('deny-vibe')) return answer({ status: 'failed' });
    polled = true;
    if (fixture('approve-vibe')) {
      fs.writeFileSync(token, 'private-refresh', { mode: 0o600 });
      answer({ status: 'completed', cliAuthMechanism: 'oidc' });
    } else answer({ status: 'waiting', verificationUriComplete: 'https://auth.mistral.ai/activate?code=ABCD',
      userCode: 'ABCD', expiresIn: fixture('expire-vibe') ? 1 : 300 });
  }
  if (method === 'setup/oidc-cancel') answer({});
});
