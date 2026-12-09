// Account connections for the custom Responses protocol. Keys stay in the account server.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { tr } = require('./i18n');
const { encrypt, decrypt } = require('./vault');
const { baseOf, destination, request } = require('./responses-destination');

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
const unreachable = (lang) => problem(tr(lang, 'Could not reach the Responses connection. Check its address and try again.'), 502);
const protocol = (lang) => problem(tr(lang, 'This model did not complete a streamed Responses reply.'), 502);
const toolCheck = (lang) => problem(tr(lang, 'This model did not complete the Responses tool check.'), 502);

function checkStatus(res, lang) {
  if (res.statusCode >= 200 && res.statusCode < 300) return;
  res.destroy();
  if ([401, 403].includes(res.statusCode)) throw problem(tr(lang, 'The Responses connection refused access. Check the API key.'));
  if (res.statusCode === 429) throw problem(tr(lang, 'The Responses connection is temporarily on hold.'), 429);
  if (res.statusCode >= 300 && res.statusCode < 400) throw badAddress(lang);
  throw protocol(lang);
}

async function checked(action, lang) {
  try { return await action(AbortSignal.timeout(25_000)); }
  catch (error) {
    if (error.status) throw error;
    if (error.code === 'responses-destination') throw badAddress(lang);
    throw unreachable(lang);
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

async function completed(res, lang) {
  checkStatus(res, lang);
  let text = '';
  const items = [];
  if (!/^text\/event-stream(?:\s*;|$)/i.test(res.headers['content-type'] || '')) {
    res.destroy();
    throw protocol(lang);
  }
  try {
    for await (const event of events(res, MAX_CHECK_BYTES, MAX_CHECK_BYTES)) {
      if (event?.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
      if (event?.type === 'response.output_item.done') items.push(event.item);
      if (event?.type === 'response.completed' && event.response?.status === 'completed' && Array.isArray(event.response.output)) {
        return { output: event.response.output, items, text };
      }
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) break;
    }
  } catch { throw protocol(lang); }
  finally { res.destroy(); }
  throw protocol(lang);
}

async function verify(base, model, key, savedPins, lang) {
  return checked(async (signal) => {
    const { pins } = await destination(base, signal, savedPins);
    const tools = [{ type: 'namespace', name: NAMESPACE, description: 'Check the botdot connection.', tools: [
      { type: 'function', name: TOOL, description: 'Return a short verification code.', strict: true,
        parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] } },
    ] }];
    const input = [{ role: 'user', content: `Call ${TOOL} without arguments. Then reply with the exact code the tool returns.` }];
    const body = { model, input, tools, stream: true, store: false, max_output_tokens: 512, tool_choice: 'required' };
    const first = await completed(await request(base, 'responses', { key, signal, pins, body }), lang);
    const calls = first.items.filter((item) => item?.type === 'function_call');
    const call = calls[0];
    if (calls.length !== 1 || call.namespace !== NAMESPACE || call.name !== TOOL ||
      typeof call.call_id !== 'string' || !call.call_id || typeof call.arguments !== 'string' || !/^\{\s*\}$/.test(call.arguments.trim()) ||
      !first.output.some((item) => item?.type === call.type && item.call_id === call.call_id && item.name === call.name && item.namespace === call.namespace)) throw toolCheck(lang);
    const code = randomBytes(6).toString('hex');
    const { type, name, namespace, call_id, arguments: args } = call;
    const followUp = { ...body, tool_choice: 'none', input: [...input, { type, name, namespace, call_id, arguments: args },
      { type: 'function_call_output', call_id, output: code }] };
    let next;
    try { next = await completed(await request(base, 'responses', { key, signal, pins, body: followUp }), lang); }
    catch (error) { if (error.message === protocol(lang).message) throw toolCheck(lang); throw error; }
    const saysCode = (item) => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) &&
      item.content.some((part) => part?.type === 'output_text' && typeof part.text === 'string' && part.text.includes(code));
    if (!next.text.includes(code) || !next.output.some(saysCode) || !next.items.some(saysCode)) throw toolCheck(lang);
    return pins;
  }, lang);
}

async function listModels(base, key, pins, lang) {
  return checked(async (signal) => {
    const res = await request(base, 'models', { key, pins, signal });
    if (res.statusCode >= 300 && res.statusCode < 400 || [401, 403, 429].includes(res.statusCode)) checkStatus(res, lang);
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
  }, lang);
}

// Never pass upstream error details (which can echo the Authorization header) to Codex or its run log.
async function* modelStream(res, key) {
  const wireFields = new Set(['type', 'name', 'namespace', 'status', 'role', 'model']);
  try {
    for await (const event of events(res, 16 * MAX_CHECK_BYTES)) {
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) {
        yield 'event: error\ndata: {"type":"error","message":"The model connection ended the response."}\n\n';
        break;
      }
      const json = key ? JSON.stringify(event, (field, value) =>
        typeof value === 'string' && !wireFields.has(field) ? value.replaceAll(key, '[key]') : value) : JSON.stringify(event);
      // An SSE event name is optional. Codex reads its type from the JSON body.
      yield `data: ${json}\n\n`;
      if (event?.type === 'response.completed') break;
    }
  } finally { res.destroy(); }
}

function create(dataDir) {
  const file = path.join(dataDir, 'custom-responses.json');
  function load() {
    try { const data = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(data) ? data : []; }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  const get = (id) => load().find((item) => item.id === id);
  const view = ({ id, name, model, baseUrl, secret, invalid }) => ({ id, name, model, baseUrl, hasKey: !!secret, status: invalid ? 'invalid' : 'ready' });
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
      return { key, version: saved.version, baseUrl: saved.baseUrl, pins: saved.pins };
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
      return listModels(baseUrl, key, pins, lang);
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
        const pins = await verify(baseUrl, model, key, savedPins, lang);
        const entries = load();
        const current = entries.find((item) => item.id === id);
        let unchanged = false;
        if (current && !current.invalid && current.baseUrl === baseUrl && current.model === model && JSON.stringify(current.pins) === JSON.stringify(pins)) {
          try { unchanged = (current.secret ? decrypt(current.secret) : '') === key; } catch { /* a new key replaces it */ }
        }
        const entry = { id: id || `custom-responses-${randomBytes(8).toString('hex')}`, name, model, baseUrl, pins,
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

module.exports = { create, isConnection, modelOf, modelId, disconnected, waitingForModel, modelStream };
