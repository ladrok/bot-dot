// The operator pilot's model traffic. Vibe gets a run token, while the Mistral key stays in botdot.
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { readBody, send } = require('./http');
const { eventStream } = require('../openai-project-key');
const { readModelKey } = require('../model-key-file');

const BASE = '/api/vibe';
const PATH = `${BASE}/chat/completions`;
const MISTRAL = 'https://api.mistral.ai/openai/v1/chat/completions';
const sessions = new Map();
const tools = new Set(['list_jobs']);
function modelUrl() {
  const override = process.env.BOT_DOT_VIBE_TEST_CHAT_URL;
  if (override === undefined) return MISTRAL;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/chat\/completions$/.test(override)) throw Error('Invalid Vibe test model address');
  return new URL(override).href;
}

function open(model, principal) {
  const url = modelUrl();
  const key = url === MISTRAL ? readModelKey('vibe-api-key') : '';
  if (url === MISTRAL && !key) throw Error('vibe-api-key is missing');
  const token = crypto.randomBytes(24).toString('hex');
  const abort = new AbortController();
  sessions.set(token, { model, principal, url, key, abort });
  return {
    token, url: `http://127.0.0.1:${Number(process.env.PORT) || 4747}${BASE}`,
    close() { sessions.delete(token); abort.abort(); },
  };
}

async function forward(req, res, { local, fromFrontDoor, enabled, who }) {
  if (!local || fromFrontDoor) return send(res, 404, { error: 'Unknown endpoint' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not supported' });
  const session = sessions.get(/^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization || '')?.[1]);
  if (!session || enabled && who?.bot !== session.principal) return send(res, 401, { error: 'This run is over, or this is not its token.' });
  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([session.abort.signal, disconnected.signal]);
  try {
    const body = await readBody(req, 2 * 1024 * 1024);
    if (body?.model !== session.model || body.stream !== true || !Array.isArray(body.messages)) return send(res, 400, { error: 'Invalid request for this run' });
    const allowed = Array.isArray(body.tools) ? body.tools.filter(t => t?.type === 'function' && tools.has(t.function?.name)) : [];
    const upstream = await fetch(session.url, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(session.key ? { Authorization: `Bearer ${session.key}` } : {}) },
      body: JSON.stringify({ model: session.model, messages: body.messages, stream: true, stream_options: { include_usage: true },
        ...(allowed.length ? { tools: allowed, tool_choice: 'auto' } : {}) }),
    });
    if (!upstream.ok || !eventStream(upstream) || !upstream.body) {
      await upstream.body?.cancel();
      return send(res, upstream.ok ? 502 : upstream.status, { error: 'The model request could not be completed.' });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    await pipeline(upstream.body, res, { signal });
  } catch (e) {
    if (res.destroyed || signal.aborted || res.headersSent) res.destroy();
    else send(res, e.status || 502, { error: 'The model request could not be completed.' });
  }
}

module.exports = { PATH, open, forward };
