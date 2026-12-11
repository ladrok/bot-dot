// The owner's Mistral connection. This key is sent only to Mistral's fixed list and inference endpoints.
const path = require('node:path');
const { tr } = require('./i18n');
const accountKey = require('./account-model-key');
const { events } = require('./model-stream-events');
const { responseEvents } = require('./chat-completions');

const CONNECTION = 'mistral-api-key';
const NAME = 'Mistral';
const PREFIX = 'vibe:mistral:';
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const modelId = name => PREFIX + name;
const modelOf = id => typeof id === 'string' && id.startsWith(PREFIX) && MODEL.test(id.slice(PREFIX.length)) ? id.slice(PREFIX.length) : null;
const disconnected = lang => tr(lang, 'Connect a Mistral API key or choose another model.');
const unavailable = lang => tr(lang, 'This work needs another model.');
const problem = (lang, status) => status === 401 || status === 403
  ? Object.assign(new Error(tr(lang, 'Mistral refused this API key.')), { status: 400, invalid: true })
  : Object.assign(new Error(tr(lang, 'Could not verify the Mistral API key. Try again.')), { status: 502 });

function endpoint(which) {
  const test = process.env.BOT_DOT_TEST_MISTRAL_URL;
  const base = process.env.BOT_DOT_TEST_TICK === '1' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/$/.test(test || '')
    ? test : which === 'models' ? 'https://api.mistral.ai/v1/' : 'https://api.mistral.ai/openai/v1/';
  return new URL(which, base).href;
}

async function check(key, lang, preferred) {
  const options = { headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(25_000) };
  try {
    const listing = await fetch(endpoint('models'), options);
    if (!listing.ok) { await listing.body?.cancel(); throw problem(lang, listing.status); }
    const data = (await listing.json())?.data;
    if (!Array.isArray(data)) throw problem(lang, 502);
    const models = [...new Set(data.filter(m => !m?.archived && !m?.internal && m?.capabilities?.completion_chat === true &&
      m.capabilities.function_calling === true && MODEL.test(m.id || '')).map(m => m.id))].sort();
    const candidates = [...models].sort((a, b) => score(b) - score(a) || a.localeCompare(b));
    function score(name) { return name === preferred ? 2 : /(?:small|mini)/i.test(name) ? 1 : 0; }
    const denied = new Set();
    for (const model of candidates.slice(0, 4)) {
      const res = await fetch(endpoint('chat/completions'), { ...options, method: 'POST', headers: { ...options.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 512, stream: true }) });
      if (!res.ok) {
        await res.body?.cancel();
        if (res.status === 401 || res.status === 429) throw problem(lang, res.status);
        if (res.status === 403 || res.status === 404) denied.add(model);
        continue;
      }
      if (!res.body || !/^text\/event-stream\b/i.test(res.headers.get('content-type') || '')) { await res.body?.cancel(); continue; }
      try {
        for await (const event of responseEvents(events(res.body, 1024 * 1024, 1024 * 1024), { model, functions: new Map(), key })) {
          if (event.type === 'response.completed' && event.response.output.some(item => item.type === 'message' && item.content.some(part => part.text?.trim()))) {
            return { models: models.filter(name => !denied.has(name)), verifiedModel: model };
          }
        }
      } catch { /* the next listed model may support the streaming format */ }
    }
    throw problem(lang, 502);
  } catch (error) {
    if (error.status) throw error;
    throw problem(lang, 502);
  }
}

function create(dataDir) {
  return accountKey.create(path.join(dataDir, 'mistral-api-key.json'), {
    check, keyValid: key => /^[\x21-\x7e]{8,4096}$/.test(key),
    invalidInput: lang => tr(lang, 'Enter a valid API key.'),
    problem, disconnected, modelId,
  });
}

module.exports = { CONNECTION, NAME, modelOf, modelId, endpoint, create, disconnected, unavailable };
