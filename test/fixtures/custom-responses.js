const http = require('node:http');
const { once } = require('node:events');

async function modelServer(t, prefix, key, model, text, { native = !!process.env.BOT_DOT_NATIVE_CODEX } = {}) {
  const calls = [];
  let mode = '';
  let redirect;
  let wait;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw && JSON.parse(raw);
    calls.push({ url: req.url, authorization: req.headers.authorization, body });
    if (mode === 'redirect') return res.writeHead(307, { Location: redirect }).end();
    if (mode === 'limited') return res.writeHead(429, { 'Retry-After': '60' }).end();
    if (mode === 'revoked' || req.headers.authorization !== (key ? `Bearer ${key}` : undefined)) return res.writeHead(401).end(key);
    if (req.url === `${prefix}/models`) {
      if (!key) return res.writeHead(404).end();
      return res.setHeader('Content-Type', 'application/json').end(JSON.stringify({ data: [{ id: model }] }));
    }
    if (req.url !== `${prefix}/responses` || body.model !== model || !body.stream || body.store !== false) return res.writeHead(400).end();
    if (mode === 'wrong-protocol') return res.setHeader('Content-Type', 'application/json').end(JSON.stringify({ choices: [] }));
    const tool = body.tools?.find(({ type, name }) => type === 'namespace' && name === 'mcp__self');
    const result = Array.isArray(body.input) && body.input.find(({ type }) => type === 'function_call_output');
    const name = tool?.tools.find(({ name }) => name === 'botdot_connection_check' || name === 'list_jobs')?.name;
    const probe = name === 'botdot_connection_check';
    if (!probe && wait) await wait;
    if (mode === 'stream-error') return res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(
      `data: ${JSON.stringify({ type: 'error', message: key })}\n\n`);
    const reply = probe && result ? result.output : text;
    const item = name && !result && mode !== 'ignore-tools'
      ? { id: 'fc_1', type: 'function_call', namespace: tool.name, name, call_id: 'call_1', arguments: '{}', status: 'completed' }
      : { id: 'msg_1', type: 'message', phase: 'final_answer', role: 'assistant', content: [{ type: 'output_text', text: reply, annotations: [] }], status: 'completed' };
    const response = { id: 'resp_1', status: 'completed', model, output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    // The usual suite uses the stdio stand-in. The native run below uses only Responses events.
    if (!native && !probe) res.write(`data: ${JSON.stringify({ fixture: { text } })}\n\n`);
    const send = (type, fields) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
    send('response.created', { response: { ...response, status: 'in_progress', output: [] } });
    send('response.output_item.added', { output_index: 0, item: { ...item, ...(item.type === 'function_call' ? { arguments: '' } : { content: [] }), status: 'in_progress' } });
    if (item.type === 'message') send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: reply });
    if (mode !== 'truncated' && !(mode === 'ignore-result' && result)) {
      send('response.output_item.done', { output_index: 0, item });
      send('response.completed', { response });
    }
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  return {
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}${prefix}`,
    mode: (value) => { mode = value; },
    redirectTo: (url) => { redirect = url; },
    block: (promise) => { wait = promise; },
    rotateKey: (value) => { key = value; },
  };
}

module.exports = { modelServer };
