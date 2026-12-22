const http = require('node:http');
const { once } = require('node:events');
const { trackStandIn } = require('../helpers');

const model = 'mistral-small-fixture';
const modelId = 'vibe:mistral:' + model;
const first = 'fixture-mistral-key-1234';
const second = 'fixture-mistral-key-5678';
const rejected = 'fixture-mistral-key-rejected';
const answer = 'Reply from the Mistral test provider.';

function textReply(res, model, text) {
  streamReply(res, model, { text });
}

function streamReply(res, model, { text, tool, callId = 'fixture-call' }) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const content = tool ? { tool_calls: [{ index: 0, id: callId, type: 'function',
    function: { name: tool.name, arguments: JSON.stringify(tool.input) } }] } : { content: text };
  for (const [delta, finish_reason] of [[{ role: 'assistant' }, null], [content, null], [{}, tool ? 'tool_calls' : 'stop']]) {
    res.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model,
      choices: [{ index: 0, delta, finish_reason }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
}

async function mistralProvider({ onChat } = {}) {
  const requests = [];
  const invalid = new Set();
  const denied = new Set();
  const visible = new Set([model]);
  let held = false;
  let closed = false;
  const provider = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw && JSON.parse(raw);
    const key = req.headers.authorization?.replace(/^Bearer /, '');
    requests.push({ path: req.url, body, key });
    if (invalid.has(key) || ![first, second].includes(key)) return res.writeHead(401).end();
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [
      ...[...visible].map(id => ({ id, capabilities: { completion_chat: true, function_calling: true } })),
      { id: 'mistral-embed', capabilities: { embedding: true } },
      { id: 'mistral-text-only', capabilities: { completion_chat: true } },
      { id: 'mistral-archived', archived: true, capabilities: { completion_chat: true, function_calling: true } },
    ] }));
    if (req.url !== '/v1/chat/completions' || !visible.has(body?.model) || !body?.stream) return res.writeHead(400).end();
    // Mistral's Chat Completions accepts the stream index on response deltas only.
    if (body.messages.some(message => message.role === 'assistant' && message.tool_calls?.some(call => Object.hasOwn(call, 'index')) ||
        message.role === 'tool' && Object.hasOwn(message, 'name'))) {
      return res.writeHead(400).end();
    }
    if (denied.has(body.model)) return res.writeHead(403).end();
    if (body.messages.at(-1)?.content === 'HOLD_MISTRAL') {
      held = true;
      res.once('close', () => { closed = true; });
      return;
    }
    if (onChat?.(res, body)) return;
    return textReply(res, body.model, answer);
  });
  trackStandIn(provider);
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  return { url: `http://127.0.0.1:${provider.address().port}/v1/`, requests, invalid, denied, visible,
    held: () => held, closed: () => closed,
    close() { provider.closeAllConnections(); return new Promise(resolve => provider.close(resolve)); },
  };
}

module.exports = { mistralProvider, textReply, streamReply, model, modelId, first, second, rejected, answer };
