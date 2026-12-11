// The operator pilot's model traffic. Vibe gets a run token, while the Mistral key stays in botdot.
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { readBody, send } = require('./http');
const { eventStream } = require('../openai-project-key');
const { readModelKey } = require('../model-key-file');
const mistral = require('../mistral-api-key');

const BASE = '/api/vibe';
const PATH = `${BASE}/chat/completions`;
const MISTRAL = 'https://api.mistral.ai/openai/v1/chat/completions';
const sessions = new Map();
const imageBudget = 24 * 1024 * 1024; // Base64 bytes of images remembered for one turn.

function toolContent() {
  const outputs = new Map();
  let used = 0;
  return {
    put(parts) {
      const withoutImage = reason => [parts.filter(part => part.type === 'text').map(part => part.text).join('\n'),
        `The action completed. Its image is unavailable because ${reason}. Do not repeat the action to get the image.`].filter(Boolean).join('\n');
      const chunks = parts.map(part => {
        if (part.type === 'text') return part;
        if (part.type !== 'image' || !/^image\/(?:png|jpeg|webp|gif)$/.test(part.mimeType) ||
            typeof part.data !== 'string' || !/^[a-zA-Z0-9+/]+={0,2}$/.test(part.data)) return null;
        return { type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.data}` } };
      });
      if (chunks.includes(null)) return withoutImage('its format is unsupported');
      const size = chunks.reduce((n, chunk) => n + (chunk.image_url?.url.length || chunk.text?.length || 0), 0);
      if (used + size > imageBudget) return withoutImage('this turn has reached its image limit');
      used += size;
      const ref = `botdot-image:${crypto.randomBytes(24).toString('hex')}`;
      outputs.set(ref, chunks);
      return ref;
    },
    apply(messages) {
      const included = new Set();
      return messages.map(message => {
        const chunks = message?.role === 'tool' && outputs.get(message.content);
        if (!chunks) return message;
        if (included.has(message.content)) throw Object.assign(Error('Repeated image result'), { status: 400 });
        included.add(message.content);
        return { ...message, content: chunks };
      });
    },
    clear: () => { outputs.clear(); used = 0; },
  };
}

function modelUrl() {
  const override = process.env.BOT_DOT_VIBE_TEST_CHAT_URL;
  if (override === undefined) return MISTRAL;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/chat\/completions$/.test(override)) throw Error('Invalid Vibe test model address');
  return new URL(override).href;
}

function open(model, principal, credential, toolNames = ['list_jobs']) {
  const url = credential ? mistral.endpoint('chat/completions') : modelUrl();
  const key = credential?.key ?? (url === MISTRAL ? readModelKey('vibe-api-key') : '');
  if (url === MISTRAL && !key) throw Error('vibe-api-key is missing');
  const token = crypto.randomBytes(24).toString('hex');
  const abort = new AbortController();
  const content = toolContent();
  const session = { model, principal, url, key, abort, content, tools: new Set(toolNames), version: credential?.version, failure: null };
  sessions.set(token, session);
  return {
    token, url: `http://127.0.0.1:${Number(process.env.PORT) || 4747}${BASE}`,
    toolOutput: content.put,
    close() { sessions.delete(token); content.clear(); abort.abort(); },
    failure: () => session.failure,
  };
}

async function forward(req, res, { local, fromFrontDoor, enabled, who, mistralCurrent, mistralFailed }) {
  if (!local || fromFrontDoor) return send(res, 404, { error: 'Unknown endpoint' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not supported' });
  const token = /^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization || '')?.[1];
  const session = sessions.get(token);
  const principal = who === 'chief' ? who : who?.bot;
  if (!session || (enabled && principal !== session.principal) || (session.version && !mistralCurrent(session.version))) return send(res, 401, { error: 'This run is over, or this is not its token.' });
  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([session.abort.signal, disconnected.signal]);
  try {
    const body = await readBody(req, 2 * 1024 * 1024);
    if (body?.model !== session.model || body.stream !== true || !Array.isArray(body.messages)) return send(res, 400, { error: 'Invalid request for this run' });
    const allowed = Array.isArray(body.tools) ? body.tools.filter(t => t?.type === 'function' && session.tools.has(t.function?.name)) : [];
    const upstream = await fetch(session.url, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(session.key ? { Authorization: `Bearer ${session.key}` } : {}) },
      body: JSON.stringify({ model: session.model, messages: session.content.apply(body.messages), stream: true, stream_options: { include_usage: true },
        ...(allowed.length ? { tools: allowed, tool_choice: 'auto' } : {}) }),
    });
    if (!upstream.ok || !eventStream(upstream) || !upstream.body) {
      if (session.version && !upstream.ok) {
        session.failure = upstream.status;
        mistralFailed(session.version, upstream.status, upstream.headers.get('retry-after'), token);
      }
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

function revoke(version, except) {
  for (const [token, session] of sessions) if (session.version === version && token !== except) {
    sessions.delete(token);
    session.content.clear();
    session.abort.abort();
  }
}

module.exports = { PATH, open, forward, revoke };
