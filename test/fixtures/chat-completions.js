const http = require('node:http');
const { once } = require('node:events');

async function chatServer(t, {
  model, key, reply = 'A Chat Completions reply.', path = '/gateway/v1',
  tool = { name: 'list_jobs', args: {} }, toolFinish = 'tool_calls',
}) {
  const calls = [];
  let mode = '';
  let gate;
  let afterText;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || 'null');
    const call = { url: req.url, authorization: req.headers.authorization, body, closed: false };
    calls.push(call);
    res.on('close', () => { call.closed = true; });
    if (mode === 'revoked' || call.authorization !== (key ? `Bearer ${key}` : undefined)) return res.writeHead(401).end(key);
    if (mode === 'limited') return res.writeHead(429, { 'Retry-After': '60' }).end(key);
    if (req.url !== `${path}/chat/completions`) return res.writeHead(404).end();
    if (body?.model !== model || body.stream !== true || !Array.isArray(body.messages) ||
        'input' in body || 'store' in body || (body.tools || []).some((tool) => tool.type !== 'function')) {
      return res.writeHead(400).end();
    }
    const last = body.messages.at(-1);
    const probe = body.tools?.find(({ function: fn }) => fn.description === 'Return a short verification code.');
    const allowedTool = body.tools?.find(({ function: fn }) => fn.name.startsWith(`${tool.name}_`));
    const fn = probe?.function || (mode === 'use-tool' ? allowedTool?.function : undefined);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const send = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({
      id: 'chatcmpl-fixture', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }],
    })}\r\n\r\n`);
    send({ role: 'assistant', content: '' });
    if (!probe && gate) await gate;
    if (res.destroyed) return;
    if (mode === 'invalid-tool') {
      send({ tool_calls: [{ index: 0, id: 'call_fixture', type: 'custom', custom: { name: 'write' } }] });
      send({}, 'tool_calls');
    } else if (fn && last?.role !== 'tool' && mode !== 'ignore-tools') {
      // Split names and arguments across frames. The check passes a nonempty object.
      const args = JSON.stringify(probe ? { word: 'ready' } : tool.args);
      send({ tool_calls: [{ index: 0, id: 'call_fixture', type: 'function', function: { name: fn.name.slice(0, 8), arguments: args.slice(0, 1) } }] });
      send({ tool_calls: [{ index: 0, function: { name: fn.name.slice(8), arguments: args.slice(1) } }] });
      send({}, toolFinish);
    } else {
      const text = probe && last?.role === 'tool' && mode !== 'ignore-result' ? last.content : mode === 'echo-key' ? `Reply: ${key}` : reply;
      const split = mode === 'echo-key' ? 10 : afterText ? 40 : 2;
      send({ content: text.slice(0, split) });
      if (!probe && afterText) await afterText;
      if (res.destroyed) return;
      send({ content: text.slice(split) });
      if (mode === 'truncated') return res.end();
      send({}, 'stop');
    }
    res.end('data: [DONE]\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  return {
    calls, baseUrl: `http://127.0.0.1:${server.address().port}${path}`,
    mode: (value) => { mode = value; },
    block: (promise) => { gate = promise; },
    blockAfterText: (promise) => { afterText = promise; },
  };
}

module.exports = { chatServer };
