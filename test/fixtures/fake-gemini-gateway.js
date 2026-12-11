// The model server the tests give `agy` (AGY_LLM_GATEWAY_URL): the Gemini API's two calls it makes, answered from a script.
//   GET  /v1beta/models                              the models the account offers
//   POST /v1beta/models/<id>:streamGenerateContent   one model request, answered as server-sent events
// `respond(call)` says what the model does (`respondEmpty(call)`, when given, for a request that offers no tool: the title agy asks for, or a turn of an agent with none): call.send(parts, last) writes one chunk (the last one ends the answer), call.names are the
// tools the request offers, call.response is the result of the tool the model called before, call.closed is whether the client went.
const http = require('node:http');
const { once } = require('node:events');

async function gateway({ models = ['agy-fixture'], respond, respondEmpty }) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ models: models.map((name) => ({ name: `models/${name}`, displayName: name,
          supportedGenerationMethods: ['generateContent', 'streamGenerateContent'], inputTokenLimit: 1_000_000, outputTokenLimit: 65_536 })) }));
      }
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const names = (body.tools || []).flatMap((tool) => tool.functionDeclarations || []).map((declaration) => declaration.name);
      const last = body.contents?.at(-1);
      const response = last?.parts?.find((part) => part.functionResponse)?.functionResponse;
      const record = { url: req.url, body, names, response, authorization: req.headers.authorization, text: raw };
      requests.push(record);
      const call = {
        ...record, res, closed: false,
        send: (parts, last = true) => res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, ...(last ? { finishReason: 'STOP' } : {}) }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } })}\r\n\r\n`),
        end: () => res.end(),
        // An error as Google's API answers one, or the connection cut in the middle of an answer.
        fail: (status = 400, message = 'The request was refused.') => {
          if (res.headersSent) return res.destroy();
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: status, message, status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'INVALID_ARGUMENT' } }));
        },
      };
      const start = () => { if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream' }); };
      const send = call.send;
      call.send = (...args) => { start(); return send(...args); };
      res.once('close', () => { call.closed = true; });
      // The title agy asks for once, from a request that offers no tool.
      if (!names.length) {
        if (respondEmpty) return await respondEmpty(call);
        call.send([{ text: 'Chat' }]);
        return res.end();
      }
      await respond(call);
    } catch (e) { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`, requests,
    // The requests that offer tools: a turn's own, not the title's.
    turns: () => requests.filter((r) => r.names.length),
    close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); },
  };
}

module.exports = { gateway };
