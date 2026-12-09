// One run's access to OpenAI. The project key stays in botdot, outside the bot's process and workspace.
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const chatgpt = require('../chatgpt-plan');
const { readBody, send } = require('./http');

const BASE = '/api/codex';
const PATH = `${BASE}/responses`;
const sessions = new Map();
const { responsesUrl, eventStream } = require('../openai-project-key');
const destination = require('../responses-destination');
const { modelStream } = require('../custom-responses');

function open({ route, principal, tools, role }) {
  const token = crypto.randomBytes(24).toString('hex');
  const abort = new AbortController();
  sessions.set(token, { route, principal, tools, role, abort });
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

async function forward(req, res, { who, enabled, fromFrontDoor, projectKeyFailed, customResponsesFailed }) {
  if (fromFrontDoor) return send(res, 404, { error: 'Unknown endpoint' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not supported' });
  const session = sessions.get(/^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization || '')?.[1]);
  if (!session || (enabled && (who === 'chief' ? who : who?.bot) !== session.principal)) return send(res, 401, { error: 'This run is over, or this is not its token.' });

  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([session.abort.signal, disconnected.signal]);
  const { connection, model, key, projectKeyVersion, customResponses } = session.route;
  try {
    const body = await readBody(req, 16 * 1024 * 1024);
    if (body?.model !== model || body.stream !== true || body.background) return send(res, 400, { error: 'Invalid request for this run' });
    const tools = allowedTools(body.tools, session.tools);
    const payload = { ...body, store: false, tools, tool_choice: tools.length ? 'auto' : 'none' };
    if (session.route.plan) return await forwardPlan(req, res, session, payload, signal);
    if (customResponses) {
      // The service gets only the stateless Responses input and the tools permitted for this run.
      const { input, instructions, parallel_tool_calls } = payload;
      const upstream = await destination.request(customResponses.baseUrl, 'responses', { ...customResponses, signal,
        body: { model, input, instructions, parallel_tool_calls, stream: true, store: false, tools, tool_choice: payload.tool_choice } });
      const status = upstream.statusCode;
      if (status < 200 || status >= 300 || !/^text\/event-stream(?:\s*;|$)/i.test(upstream.headers['content-type'] || '')) {
        customResponsesFailed(connection, customResponses.version, status, upstream.headers['retry-after']);
        upstream.destroy();
        return send(res, status >= 400 && status < 500 ? status : 502, { error: { message: 'The model connection refused the request or returned an invalid response.' } });
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      await pipeline(modelStream(upstream, customResponses.key), res, { signal });
      return;
    }
    const upstream = await fetch(responsesUrl(), {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!upstream.ok) {
      if (projectKeyVersion) projectKeyFailed(projectKeyVersion, upstream.status, upstream.headers.get('retry-after'));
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
    if (customResponses && e.code === 'responses-destination') customResponsesFailed(connection, customResponses.version, 403);
    if (res.destroyed || signal.aborted) { res.destroy(); return; }
    if (res.headersSent) { res.destroy(); return; }
    send(res, e.status || 502, { error: { message: 'The model request could not be completed.' } });
  }
}

// The public HTTP plan route requires the full input on each request. Codex's own thread lives inside
// this run; botdot supplies eligible prior turns from its ledger when a later run starts.
const planUnsupported = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent',
  'previous_response_id', 'prompt', 'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p',
  'truncation', 'user',
];
async function forwardPlan(req, res, session, payload, signal) {
  for (const key of planUnsupported) delete payload[key];
  if (!Array.isArray(payload.input)) return send(res, 400, { error: 'Invalid request for this run' });
  payload.input = payload.input.filter((item) => item?.type !== 'additional_tools').map((item) =>
    item?.role === 'system' ? { ...item, role: 'developer' } : item);
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 256);
  const { stream, inspect, close } = await chatgpt.response(session.route.plan, session.role, payload, signal, userAgent);
  try {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    await pipeline(stream, async function* (chunks) {
      for await (const chunk of chunks) { inspect(chunk); yield chunk; }
    }, res, { signal });
  } finally { close(); }
}

function revoke(matching) {
  for (const [token, session] of sessions) if (matching(session.route)) {
    sessions.delete(token);
    session.abort.abort();
  }
}
const revokeProjectKey = () => revoke((route) => !!route.projectKeyVersion);
const revokeCustomResponses = (id, version) => revoke((route) => route.connection === id && (!version || route.customResponses?.version === version));

module.exports = { PATH, open, forward, revokeProjectKey, revokeCustomResponses };
