// Account connections for the custom Responses protocol. Keys stay in the account server.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { tr } = require('./i18n');
const { encrypt, decrypt } = require('./vault');
const { baseOf, destination, request } = require('./responses-destination');
const chat = require('./chat-completions');

const RESPONSES = 'responses';
const CONNECTION_RE = /^custom-responses-[0-9a-f]{16}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,255}$/;
const MAX_CHECK_BYTES = 1024 * 1024;
const NAMESPACE = 'mcp__self';
const TOOL = 'botdot_connection_check';
const isConnection = (id) => CONNECTION_RE.test(id);
const modelId = (id, model) => `codex:${id}:${model}`;
function modelOf(id) {
  const [, connection, model] = /^codex:([^:]+):(.+)$/.exec(id || '') || [];
  return isConnection(connection || '') && MODEL_RE.test(model) ? { connection, model } : null;
}
const problem = (message, status = 400) => Object.assign(new Error(message), { status });
const disconnected = (lang) => tr(lang, 'Reconnect the model connection or choose another model.');
const waitingForModel = (lang) => tr(lang, 'Work assigned to the previous model will wait until you choose another model.');
const badAddress = (lang) => problem(tr(lang, 'Use a public HTTPS address or a private address approved by your botdot operator.'));
const unreachable = (lang, protocol) => problem(protocol === chat.protocol ?
  tr(lang, 'Could not reach the Chat Completions connection. Check its address and try again.') :
  tr(lang, 'Could not reach the Responses connection. Check its address and try again.'), 502);
const protocolError = (lang, protocol) => problem(protocol === chat.protocol ?
  tr(lang, 'This model did not complete a streamed Chat Completions reply.') :
  tr(lang, 'This model did not complete a streamed Responses reply.'), 502);
const toolCheck = (lang, protocol) => problem(protocol === chat.protocol ?
  tr(lang, 'This model did not complete the Chat Completions tool check.') :
  tr(lang, 'This model did not complete the Responses tool check.'), 502);
const accessRefused = (lang, protocol) => protocol === chat.protocol ?
  tr(lang, 'The Chat Completions connection refused access. Check the API key.') :
  tr(lang, 'The Responses connection refused access. Check the API key.');
const onHold = (lang, protocol) => protocol === chat.protocol ?
  tr(lang, 'The Chat Completions connection is temporarily on hold.') :
  tr(lang, 'The Responses connection is temporarily on hold.');

function checkStatus(res, lang, protocol = RESPONSES) {
  if (res.statusCode >= 200 && res.statusCode < 300) return;
  res.destroy();
  if ([401, 403].includes(res.statusCode)) throw problem(accessRefused(lang, protocol));
  if (res.statusCode === 429) throw problem(onHold(lang, protocol), 429);
  if (res.statusCode >= 300 && res.statusCode < 400) throw badAddress(lang);
  throw protocolError(lang, protocol);
}

async function checked(action, lang, protocol) {
  try { return await action(AbortSignal.timeout(25_000)); }
  catch (error) {
    if (error.status) throw error;
    if (error.code === 'responses-destination') throw badAddress(lang);
    throw unreachable(lang, protocol);
  }
}

// Read complete SSE frames and bound an unfinished line as well as a whole event.
async function* events(res, frameLimit, totalLimit = Infinity) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let data = [];
  let frameSize = 0;
  let total = 0;
  for await (const chunk of res) {
    if ((total += chunk.length) > totalLimit) throw new Error('Responses stream is too large');
    pending += decoder.write(chunk);
    let start = 0;
    for (let end; (end = pending.indexOf('\n', start)) !== -1; start = end + 1) {
      if ((frameSize += end - start + 1) > frameLimit) throw new Error('Responses event is too large');
      const line = pending.slice(start, end).replace(/\r$/, '');
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line) continue;
      frameSize = 0;
      if (!data.length) continue;
      const raw = data.join('\n');
      data = [];
      if (raw === '[DONE]') return;
      yield JSON.parse(raw);
    }
    pending = pending.slice(start);
    if (pending.length + frameSize > frameLimit) throw new Error('Responses event is too large');
  }
}

function upstreamRequest(protocol, payload, connection) {
  const { baseUrl, key, pins, signal } = connection;
  const chatRequest = protocol === chat.protocol && chat.requestBody(payload);
  return request(baseUrl, chatRequest ? chat.resource : RESPONSES, { key, pins, signal,
    body: chatRequest ? chatRequest.body : payload }).then((upstream) => ({
    upstream,
    read(frameLimit, totalLimit, redactionKey) {
      const source = events(upstream, frameLimit, totalLimit);
      return chatRequest ? chat.responseEvents(source, { model: payload.model, functions: chatRequest.functions, key: redactionKey }) : source;
    },
  }));
}

async function completed({ upstream: res, read }, lang, protocol) {
  checkStatus(res, lang, protocol);
  let text = '';
  const items = [];
  if (!/^text\/event-stream(?:\s*;|$)/i.test(res.headers['content-type'] || '')) {
    res.destroy();
    throw protocolError(lang, protocol);
  }
  try {
    for await (const event of read(MAX_CHECK_BYTES, MAX_CHECK_BYTES)) {
      if (event?.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
      if (event?.type === 'response.output_item.done') items.push(event.item);
      if (event?.type === 'response.completed' && event.response?.status === 'completed' && Array.isArray(event.response.output)) {
        return { output: event.response.output, items, text };
      }
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) break;
    }
  } catch { throw protocolError(lang, protocol); }
  finally { res.destroy(); }
  throw protocolError(lang, protocol);
}

async function verify(baseUrl, model, key, savedPins, lang, protocol) {
  return checked(async (signal) => {
    const { pins } = await destination(baseUrl, signal, savedPins);
    const isChat = protocol === chat.protocol;
    const properties = isChat ? { word: { type: 'string', description: 'The word ready.' } } : {};
    const tools = [{ type: 'namespace', name: NAMESPACE, description: 'Check the botdot connection.', tools: [
      { type: 'function', name: TOOL, description: 'Return a short verification code.', strict: true,
        parameters: { type: 'object', properties, additionalProperties: false, required: Object.keys(properties) } },
    ] }];
    const task = isChat ? 'Call the verification tool with the word argument set to "ready".' : `Call ${TOOL} without arguments.`;
    const input = [{ role: 'user', content: `${task} Then reply with the exact code the tool returns.` }];
    const body = { model, input, tools, stream: true, store: false, max_output_tokens: 512, tool_choice: isChat ? 'auto' : 'required' };
    const run = async (payload) => completed(await upstreamRequest(protocol, payload, { baseUrl, key, signal, pins }), lang, protocol);
    const first = await run(body);
    const calls = first.items.filter((item) => item?.type === 'function_call');
    const call = calls[0];
    if (calls.length !== 1 || call.namespace !== NAMESPACE || call.name !== TOOL ||
      typeof call.call_id !== 'string' || !call.call_id || !probeArguments(call.arguments, isChat) ||
      !first.output.some((item) => item?.type === call.type && item.call_id === call.call_id && item.name === call.name && item.namespace === call.namespace)) throw toolCheck(lang, protocol);
    const code = randomBytes(6).toString('hex');
    const { type, name, namespace, call_id, arguments: args } = call;
    const followUp = { ...body, tool_choice: isChat ? 'auto' : 'none', input: [...input, { type, name, namespace, call_id, arguments: args },
      { type: 'function_call_output', call_id, output: code }] };
    let next;
    try { next = await run(followUp); }
    catch (error) { if (error.message === protocolError(lang, protocol).message) throw toolCheck(lang, protocol); throw error; }
    const saysCode = (item) => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) &&
      item.content.some((part) => part?.type === 'output_text' && typeof part.text === 'string' && part.text.includes(code));
    if (!next.text.includes(code) || !next.output.some(saysCode) || !next.items.some(saysCode) ||
      isChat && next.items.some((item) => item?.type === 'function_call')) throw toolCheck(lang, protocol);
    return pins;
  }, lang, protocol);
}

function probeArguments(raw, isChat) {
  if (typeof raw !== 'string') return false;
  if (!isChat) return /^\{\s*\}$/.test(raw.trim());
  try { const args = JSON.parse(raw); return args?.word === 'ready' && Object.keys(args).length === 1; }
  catch { return false; }
}

function protocolOf(input, saved, lang) {
  const protocol = input?.protocol === undefined ? saved?.protocol ?? RESPONSES : input.protocol;
  if (protocol !== RESPONSES && protocol !== chat.protocol) throw problem(tr(lang, 'Choose Responses or Chat Completions.'));
  return protocol;
}

async function listModels(base, key, pins, lang, protocol) {
  return checked(async (signal) => {
    const res = await request(base, 'models', { key, pins, signal });
    if (res.statusCode >= 300 && res.statusCode < 400 || [401, 403, 429].includes(res.statusCode)) checkStatus(res, lang, protocol);
    if (res.statusCode !== 200) { res.destroy(); return []; }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of res) {
      if ((bytes += chunk.length) > MAX_CHECK_BYTES) return [];
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString())?.data; } catch { return []; }
    if (!Array.isArray(data)) return [];
    return [...new Set(data.map((row) => row?.id).filter((model) =>
      typeof model === 'string' && MODEL_RE.test(model) && (!key || !model.includes(key))))].sort().slice(0, 250);
  }, lang, protocol);
}

// Never pass upstream error details (which can echo the Authorization header) to Codex or its run log.
async function* modelStream({ upstream: res, read }, key, isChat, onError) {
  const wireFields = new Set(['type', 'name', 'namespace', 'status', 'role', 'model']);
  try {
    for await (const event of read(16 * MAX_CHECK_BYTES, isChat ? 16 * MAX_CHECK_BYTES : Infinity, isChat ? key : undefined)) {
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) {
        yield 'event: error\ndata: {"type":"error","message":"The model connection ended the response."}\n\n';
        break;
      }
      const json = key && !isChat ? JSON.stringify(event, (field, value) =>
        typeof value === 'string' && !wireFields.has(field) ? value.replaceAll(key, '[key]') : value) : JSON.stringify(event);
      // An SSE event name is optional. Codex reads its type from the JSON body.
      yield `data: ${json}\n\n`;
      if (event?.type === 'response.completed') break;
    }
  } catch (error) {
    if (!isChat) throw error;
    const message = onError(error);
    yield `event: error\ndata: ${JSON.stringify({ type: 'error', message })}\n\n`;
  } finally { res.destroy(); }
}

function create(dataDir) {
  const file = path.join(dataDir, 'custom-responses.json');
  function load() {
    try { const data = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(data) ? data : []; }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  const get = (id) => load().find((item) => item.id === id);
  const view = ({ id, name, model, baseUrl, secret, invalid, protocol = RESPONSES }) => ({
    id, name, model, baseUrl, hasKey: !!secret, status: invalid ? 'invalid' : 'ready', protocol,
    capabilities: { streamingText: true, functionTools: true },
  });
  function write(entries) {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(entries), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  let pending = Promise.resolve();
  function change(action) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  }
  function baseAndKey(input, saved, lang) {
    let baseUrl;
    try { baseUrl = baseOf(input?.baseUrl); } catch { throw badAddress(lang); }
    let key = input?.key;
    let pins;
    if (key === undefined) {
      try {
        if (saved?.baseUrl === baseUrl && saved.secret) {
          key = decrypt(saved.secret);
          pins = saved.pins;
        } else key = '';
      }
      catch { throw problem(tr(lang, 'Enter the API key again.')); }
    }
    if (typeof key !== 'string' || key.length > 4096 || /[^\x21-\x7e]/.test(key)) throw problem(tr(lang, 'Enter a valid API key.'));
    if (key && baseUrl.includes(key)) throw badAddress(lang);
    return { baseUrl, key, pins };
  }
  return {
    list: () => load().map(view),
    name: (id) => get(id)?.name,
    ready(id, model) { const saved = get(id); return !!saved && !saved.invalid && (model === undefined || saved.model === model); },
    preferred() {
      const first = load().find((item) => !item.invalid);
      return first ? modelId(first.id, first.model) : '';
    },
    credential(id, model) {
      const saved = get(id);
      if (!saved || saved.invalid || model !== saved.model) return null;
      let key;
      try { key = saved.secret ? decrypt(saved.secret) : ''; } catch { return null; }
      return { key, version: saved.version, baseUrl: saved.baseUrl, pins: saved.pins, protocol: saved.protocol ?? RESPONSES };
    },
    current(id, version) { const saved = get(id); return !!saved && !saved.invalid && saved.version === version; },
    invalidate(id, version) {
      const entries = load();
      const saved = entries.find((item) => item.id === id);
      if (!saved || saved.invalid || saved.version !== version) return false;
      saved.invalid = true;
      write(entries);
      return true;
    },
    async discover(input, lang) {
      const saved = input?.id && get(input.id);
      const { baseUrl, key, pins } = baseAndKey(input, saved, lang);
      return listModels(baseUrl, key, pins, lang, protocolOf(input, saved, lang));
    },
    save(id, input, lang) {
      return change(async () => {
        const saved = id ? get(id) : null;
        if (id && !saved) throw problem(disconnected(lang), 404);
        const name = typeof input?.name === 'string' ? input.name.trim() : '';
        const model = typeof input?.model === 'string' ? input.model.trim() : '';
        if (!name || name.length > 60 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name)) throw problem(tr(lang, 'Enter a connection name of up to 60 characters.'));
        if (!MODEL_RE.test(model)) throw problem(tr(lang, 'Enter the model ID used by this connection.'));
        const { baseUrl, key, pins: savedPins } = baseAndKey(input, saved, lang);
        if (key && (name.includes(key) || model.includes(key))) throw problem(tr(lang, 'Keep the API key in its own field.'));
        const protocol = protocolOf(input, saved, lang);
        const pins = await verify(baseUrl, model, key, savedPins, lang, protocol);
        const entries = load();
        const current = entries.find((item) => item.id === id);
        let unchanged = false;
        if (current && !current.invalid && (current.protocol ?? RESPONSES) === protocol &&
          current.baseUrl === baseUrl && current.model === model && JSON.stringify(current.pins) === JSON.stringify(pins)) {
          try { unchanged = (current.secret ? decrypt(current.secret) : '') === key; } catch { /* a new key replaces it */ }
        }
        const entry = { id: id || `custom-responses-${randomBytes(8).toString('hex')}`, name, model, baseUrl, pins, protocol,
          version: unchanged ? current.version : randomBytes(16).toString('hex'),
          secret: unchanged ? current.secret : key ? encrypt(key) : null };
        write(id ? entries.map((item) => item.id === id ? entry : item) : [...entries, entry]);
        return { id: entry.id, replaced: unchanged ? undefined : saved?.version };
      });
    },
    remove(id, lang) {
      return change(() => {
        const entries = load();
        if (!entries.some((item) => item.id === id)) throw problem(disconnected(lang), 404);
        write(entries.filter((item) => item.id !== id));
      });
    },
  };
}

module.exports = { create, isConnection, modelOf, modelId, disconnected, waitingForModel, upstreamRequest, modelStream, protocolError, accessRefused, onHold };
