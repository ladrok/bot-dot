// One run's access to OpenAI. The project key stays in botdot, outside the bot's process and workspace.
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { readBody, send } = require('./http');

const BASE = '/api/codex';
const PATH = `${BASE}/responses`;
const sessions = new Map();
const { responsesUrl, eventStream } = require('../openai-project-key');

function open({ key, projectKeyVersion, model, principal, tools }) {
  const token = crypto.randomBytes(24).toString('hex');
  const abort = new AbortController();
  sessions.set(token, { key, projectKeyVersion, model, principal, tools, abort });
  return {
    token,
    url: `http://127.0.0.1:${Number(process.env.PORT) || 4747}${BASE}`,
    close() { sessions.delete(token); abort.abort(); },
  };
}

// App-server adds native tool definitions even in a short call. Forward only the MCP names botdot granted.
function allowedTools(requested, allowed) {
  return (Array.isArray(requested) ? requested : []).flatMap((tool) => {
    const names = tool?.type === 'namespace' && allowed.get(tool.name);
    if (!names || !Array.isArray(tool.tools)) return [];
    const tools = tool.tools.filter((member) => names.includes(member?.name));
    return tools.length ? [{ ...tool, tools }] : [];
  });
}

async function forward(req, res, { who, enabled, fromFrontDoor, projectKeyFailed }) {
  if (fromFrontDoor) return send(res, 404, { error: 'Unknown endpoint' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not supported' });
  const session = sessions.get(/^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization || '')?.[1]);
  if (!session || (enabled && (who === 'chief' ? who : who?.bot) !== session.principal)) return send(res, 401, { error: 'This run is over, or this is not its token.' });

  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([session.abort.signal, disconnected.signal]);
  try {
    const body = await readBody(req, 16 * 1024 * 1024);
    if (body?.model !== session.model || body.stream !== true || body.background) return send(res, 400, { error: 'Invalid request for this run' });
    const tools = allowedTools(body.tools, session.tools);
    const upstream = await fetch(responsesUrl(), {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${session.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, store: false, tools, tool_choice: tools.length ? 'auto' : 'none' }),
    });
    if (!upstream.ok) {
      if (session.projectKeyVersion) projectKeyFailed(session.projectKeyVersion, upstream.status, upstream.headers.get('retry-after'));
      await upstream.body?.cancel();
      return send(res, upstream.status, { error: { message: 'OpenAI refused the request.' } });
    }
    if (!eventStream(upstream) || !upstream.body) {
      await upstream.body?.cancel();
      return send(res, 502, { error: { message: 'OpenAI returned an invalid response.' } });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    await pipeline(upstream.body, res, { signal });
  } catch (e) {
    if (res.destroyed || signal.aborted) { res.destroy(); return; }
    if (res.headersSent) { res.destroy(); return; }
    send(res, e.status || 502, { error: { message: 'The model request could not be completed.' } });
  }
}

function revokeProjectKey() {
  for (const [token, session] of sessions) if (session.projectKeyVersion) {
    sessions.delete(token);
    session.abort.abort();
  }
}

module.exports = { PATH, open, forward, revokeProjectKey };
