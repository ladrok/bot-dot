// A run's tool servers, answered by botdot itself over MCP's Streamable HTTP (ADR 270): POST /api/mcp/<server>, with the
// run's token for that server as `Authorization: Bearer <token>` (lib/mcp-sessions.js). Claude Code calls it as it would
// call a process it had started; the tools themselves do what they did there, and call botdot's own routes.
const { send, readBody } = require('./http');
const mcp = require('../mcp-sessions');
const B = require('../bots');

// A tool may run as long as Claude Code waits for it (MCP_TOOL_TIMEOUT: 15 minutes for a bot's run, 10 to 15 for a Chief's
// turn), but Claude Code gives up on a call that has sent "no response or progress" for 300 seconds, and a comment in a
// stream is neither (measured with 2.1.330 and 2.1.331). So the answer to a call begins at once, as a stream, and every
// KEEP_ALIVE_MS a comment goes down it and, for a call that gave a progress token, a progress notification: that is what
// Claude Code counts. The notification is the call's own, which MCP allows a server to send before its result.
const KEEP_ALIVE_MS = () => Number(process.env.BOT_DOT_MCP_KEEPALIVE_MS) || 20_000;
// The biggest message a tool call may be (a file a computer tool writes): a process on stdin had no limit.
const BODY_MAX = 64 * 1024 * 1024;

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function create(ctx) {
  return async function routes(req, res, url) {
    const name = url.pathname.slice(mcp.PATH.length);
    if (!mcp.SERVERS[name]) return send(res, 404, { error: 'Unknown endpoint' });
    // Only the run's own tools come here, never the owner's request through the front door.
    if (ctx.fromFrontDoor(req)) return send(res, 404, { error: 'Unknown endpoint' });
    // The server has nothing to say that is not an answer: no stream of its own (GET), and no session to end (DELETE).
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'This server answers POST requests only.' }); }
    const session = mcp.find(mcp.bearer(req.headers), name);
    // A run of a bot's own user reaches its own tools only (server.js gate has let the address through).
    const who = B.identity.identify(req.socket);
    // A run on Google's `agy` is called by that program's own user, and by no command of the bot's or the Chief's (ADR 380).
    const caller = session?.agy ? who?.agy : who === 'chief' ? who : who?.bot;
    const other = (session?.only || session?.codex) && B.identity.enabled
      ? caller !== (session.botId || 'chief')
      : who && typeof who === 'object' && who.bot !== session?.botId;
    if (!session || other) return send(res, 401, { error: 'This run is over, or this is not its token.' });

    let message;
    try { message = await readBody(req, BODY_MAX); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    if (session.ended.signal.aborted) return send(res, 401, { error: 'This run is over, or this is not its token.' });
    if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.jsonrpc !== 'string') return send(res, 400, rpcError(null, -32600, 'Send one JSON-RPC message.'));
    // A notification, or an answer to something botdot did not ask: accepted, and nothing to say.
    if (message.method === undefined || message.id === undefined) { res.writeHead(202); return res.end(); }

    // The client of this call: gone when its connection closes before the answer was sent (agy cancels a call after its own timeout,
    // or its process dies). What the run steers into the result is taken only once the answer has been written to a client that is still there.
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    const signal = AbortSignal.any([session.ended.signal, gone.signal]);
    // The stream's keep-alive: stopped before anything ends the response, since a beat that fires after `end()` and before `close`
    // writes to an ended stream, and that is an unhandled 'error' on `res` that takes the server down.
    let beat = null;
    const stopBeat = () => { clearInterval(beat); beat = null; };
    // Writes the answer and says whether it was written: true when it went out whole, false when the client was gone or the write failed.
    const writeOut = (body, sse) => new Promise((resolve) => {
      if (res.destroyed || res.writableEnded || gone.signal.aborted) return resolve(false);
      stopBeat();
      res.once('close', () => resolve(res.writableFinished));
      const done = (err) => resolve(!err && !res.destroyed);
      if (sse) return res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`, done);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body), done);
    });
    const answer = async (sse) => {
      let delivered = false;
      try {
        session.ended.signal.throwIfAborted();
        const server = mcp.handler(session);
        if (message.method === 'tools/call' && session.codex && server.tools.includes(message.params?.name)) {
          const tool = `mcp__${name}__${message.params.name}`;
          if (session.roomToken) {
            const run = B.runSession(session.roomToken);
            if (!run) throw new Error('This run has ended.');
            await ctx.roomRuns.beforeTool(run, tool, message.params.arguments);
            session.ended.signal.throwIfAborted();
          }
          session.onTool?.(tool);
        }
        if (message.method === 'tools/call' && session.delayMs) await new Promise((resolve) => {
          const timer = setTimeout(resolve, session.delayMs);
          session.ended.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        session.ended.signal.throwIfAborted();
        if (message.method === 'tools/list' && session.shape) return { jsonrpc: '2.0', id: message.id, result: { tools: await mcp.list(session) } };
        const answered = await server.handle(message) || rpcError(message.id, -32600, 'Nothing to answer.');
        // A message the owner steered into this run is read with the result of its next tool call (ADR 040, ADR 355). It is
        // taken only as that result is written: `write(text)` writes the answer with it and says whether it went out, so a
        // call whose client is gone leaves the message in the queue, to run on its own.
        if (message.method === 'tools/call' && session.afterTool && answered.result && !signal.aborted && !res.destroyed) {
          // Only the steering is guarded: the tool's work is done by now, so a failure here (a steered message's files that
          // would not copy) must not turn its answer into an error, or the model would send a write again (ADR 355). The
          // message stays queued and unread, and runs on its own. A failure after the answer was written changes nothing either.
          try {
            await session.afterTool(signal, (text) => {
              delivered = true;
              return writeOut({ ...answered, result: { ...answered.result, content: [...(answered.result.content || []), { type: 'text', text }] } }, sse);
            });
          } catch (e) { console.error(`[mcp] steering into ${message.params?.name}: ${e.message}`); }
        }
        return delivered ? null : answered;
      } catch (e) { return delivered ? null : rpcError(message.id, -32603, e.message); }
    };
    const streams = message.method === 'tools/call' && /text\/event-stream/.test(String(req.headers.accept || ''));
    if (!streams) {
      const a = await answer(false);
      if (!a) return undefined;
      send(res, 200, a);
      if (message.method === 'tools/list' && a.result) session.listed?.resolve();
      return undefined;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(': botdot\n\n');
    // A client that went away ends nothing here: the tool runs on to its own end, and its answer has nowhere to go.
    const progressToken = message.params?._meta?.progressToken;
    let progress = 0;
    beat = setInterval(() => {
      if (res.destroyed || res.writableEnded) return;
      res.write(': keep-alive\n\n');
      if (progressToken !== undefined) res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: ++progress, message: 'The tool is still working.' } })}\n\n`);
    }, KEEP_ALIVE_MS());
    res.on('close', stopBeat);
    const a = await answer(true);
    stopBeat();
    if (a && !res.destroyed && !res.writableEnded) res.end(`event: message\ndata: ${JSON.stringify(a)}\n\n`);
  };
}

module.exports = { create };
