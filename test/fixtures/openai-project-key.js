const http = require('node:http');
const { once } = require('node:events');

const model = 'gpt-5.4-mini';
const firstKey = 'sk-proj-test-initial-1234';
const secondKey = 'sk-proj-test-rotation-5678';
const badKey = 'sk-proj-test-refused-0000';

async function projectKeyProvider() {
  const requests = [];
  const revoked = new Set();
  const limited = new Set();
  const forbidden = new Set();
  const truncated = new Set();
  const noCredits = new Set(); // keys of an account with no credits: a stream `error` after HTTP 200, as OpenAI answers
  const noCredits429 = new Set(); // the same as an HTTP 429 with its error's code
  const replies = new Map();
  const catalogs = new Map();
  const delays = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const key = req.headers.authorization?.replace(/^Bearer /, '');
    requests.push({ path: req.url, body, key });
    const delay = delays.get(body?.observed?.prompt);
    if (delay) await delay;
    if (![firstKey, secondKey, badKey, 'operator-preview'].includes(key) || revoked.has(key) || (key === badKey && body)) {
      res.writeHead(401).end(`Refused ${key}`);
      return;
    }
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: (catalogs.get(key) || ['whisper-1', 'gpt-5.4', model]).map((id) => ({ id })) }));
      return;
    }
    if (req.url !== '/v1/responses' || body?.stream !== true || body?.store !== false) {
      res.writeHead(400).end();
      return;
    }
    if (noCredits429.has(key)) { res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota.' } })); return; }
    if (noCredits.has(key)) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'resp_1', status: 'in_progress', output: [] } })}\n\n`);
      res.end(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'insufficient_quota', code: 'credit_balance_exhausted', message: 'Your credit balance is too low.' } })}\n\n`);
      return;
    }
    if (limited.has(key)) { res.writeHead(429, { 'Retry-After': '60' }).end('Try later'); return; }
    if (forbidden.has(body.model)) { res.writeHead(403).end('Model permission denied'); return; }
    const text = 'Reply from the local OpenAI test provider.';
    const item = { id: 'msg_1', type: 'message', phase: 'final_answer', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }], status: 'completed' };
    const response = { id: 'resp_1', status: 'completed', model: body.model, output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (type, fields) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
    if (body.observed) res.write(`data: ${JSON.stringify({ fixture: replies.get(body.observed.prompt) || { text } })}\n\n`);
    send('response.created', { response: { ...response, status: 'in_progress', output: [] } });
    send('response.output_item.added', { output_index: 0, item: { ...item, content: [], status: 'in_progress' } });
    send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: text });
    if (truncated.has(key)) { res.end(); return; }
    send('response.output_item.done', { output_index: 0, item });
    send('response.completed', { response });
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { requests, revoked, limited, forbidden, truncated, noCredits, noCredits429, replies, catalogs, delays, url: `http://127.0.0.1:${server.address().port}/v1/responses`,
    close() { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); } };
}

module.exports = { projectKeyProvider, firstKey, secondKey, badKey, model };
