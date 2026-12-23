// The owner's OpenAI project key. The server-configured Codex preview has its own credential and model IDs.
const path = require('node:path');
const { createInterface } = require('node:readline');
const { Readable } = require('node:stream');
const { tr } = require('./i18n');
const accountKey = require('./account-model-key');

const CONNECTION = 'openai-project-key';
const NAME = 'OpenAI';
const PREFIX = 'codex:project-key:';
const KEY_RE = /^sk-proj-[a-zA-Z0-9_-]{8,4088}$/;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,73}$/;
const modelId = (name) => `${PREFIX}${name}`;
const modelOf = (id) => typeof id === 'string' && id.startsWith(PREFIX) && MODEL_RE.test(id.slice(PREFIX.length)) ? id.slice(PREFIX.length) : null;
const responsesUrl = () => (process.env.BOT_DOT_TEST_TICK === '1' && process.env.BOT_DOT_TEST_OPENAI_URL) || 'https://api.openai.com/v1/responses';
const eventStream = (response) => /^text\/event-stream\b/i.test(response.headers.get('content-type') || '');
const disconnected = (lang) => tr(lang, 'Connect an OpenAI project key or choose another model.');

// The list contains non-chat and specialized models too. Offer the general-purpose GPT and o-series models.
const chatModel = (name) => typeof name === 'string' && MODEL_RE.test(name) && /^(?:gpt-(?:4o|4\.1|[56])(?:-|\.|$)|o[134](?:-|$))/.test(name) &&
  !/(?:^|-)(?:audio|realtime|search|transcribe|tts|deep-research|image|embedding|moderation)(?:-|$)/.test(name);

// OpenAI says the account has no credits left, as an error's type or code (#2610): in the stream's `error` event as { error: { type, code } }
// or flat, in `response.failed` as response.error, and in an HTTP 429 or 402 body as { error: { code } }. The key itself works.
const NO_CREDITS = new Set(['insufficient_quota', 'credit_balance_exhausted']);
const noCredits = (event) => [event, event?.error, event?.response?.error].some((e) => e && typeof e === 'object' && [e.type, e.code].some((x) => NO_CREDITS.has(x)));
const credits = (lang) => Object.assign(new Error(tr(lang, 'This OpenAI project key works, but the OpenAI account has no credits left.')), { status: 402, noCredits: true });

function problem(lang, status) {
  if (status === 401) return Object.assign(new Error(tr(lang, 'OpenAI refused this project key.')), { status: 400, invalid: true });
  return Object.assign(new Error(tr(lang, 'Could not verify the OpenAI project key. Try again.')), { status: 502 });
}

// true when the stream answers with text and completes, 'credits' when OpenAI says the account has none left, else false.
async function checkStream(response) {
  if (!eventStream(response) || !response.body) { await response.body?.cancel(); return false; }
  const stream = Readable.fromWeb(response.body);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let hasText = false;
  let read = 0;
  try {
    for await (const line of lines) {
      read += line.length + 1;
      if (read > 1024 * 1024) return false;
      if (!line.startsWith('data:')) continue;
      let event;
      try { event = JSON.parse(line.slice(5)); } catch { continue; }
      if (event?.type === 'response.output_text.delta' && typeof event.delta === 'string' && event.delta.trim()) hasText = true;
      if (event?.type === 'response.completed') return hasText && event.response?.status === 'completed';
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) return noCredits(event) ? 'credits' : false;
    }
  } finally { lines.close(); stream.destroy(); }
  return false;
}

async function check(key, lang, preferred) {
  const endpoint = responsesUrl();
  const options = { headers: { Authorization: `Bearer ${key}` }, redirect: /** @type {const} */ ('error'), signal: AbortSignal.timeout(25_000) };
  try {
    const listing = await fetch(new URL('./models', endpoint), options);
    if (!listing.ok) { await listing.body?.cancel(); throw problem(lang, listing.status); }
    const data = (await listing.json())?.data;
    if (!Array.isArray(data)) throw problem(lang, 502);
    const models = [...new Set(data.map((entry) => entry?.id).filter(chatModel))].sort();
    // Try the previous verified model first, then an undated mini or nano before the rest.
    const candidates = [...models].sort((a, b) => score(b) - score(a) || b.localeCompare(a));
    function score(name) {
      if (name === preferred) return 3;
      if (/-mini$/.test(name)) return 2;
      if (/-nano$/.test(name)) return 1;
      return 0;
    }
    for (const model of candidates.slice(0, 4)) {
      const response = await fetch(endpoint, { ...options, method: 'POST', headers: { ...options.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: 'Reply with OK.', max_output_tokens: 512, stream: true, store: false }) });
      if (response.ok) {
        const streamed = await checkStream(response);
        if (streamed === 'credits') throw credits(lang);
        if (streamed) return { models, verifiedModel: model };
      } else if (response.status === 429 || response.status === 402) {
        // Out of credits comes as a 429 too; a rate limit does not say so.
        const said = await response.json().catch(() => null);
        if (noCredits(said)) throw credits(lang);
      } else await response.body?.cancel();
      if (response.status === 401 || response.status === 429) throw problem(lang, response.status);
    }
    throw problem(lang, 502);
  } catch (error) {
    if (error.status) throw error;
    throw problem(lang, 502);
  }
}

function create(dataDir) {
  const store = accountKey.create(path.join(dataDir, 'openai-project-key.json'), {
    check, keyValid: key => KEY_RE.test(key),
    invalidInput: lang => tr(lang, 'Enter an OpenAI project key that starts with sk-proj-.'),
    problem, disconnected, modelId,
  });
  return { ...store, async save(input, lang) { return (await store.save(input, lang)).status; },
    async remove() { return (await store.remove()).status; },
    credential() {
      const current = store.credential();
      return current ? { key: current.key, projectKeyVersion: current.version } : null;
    },
  };
}

module.exports = { create, CONNECTION, NAME, modelId, modelOf, responsesUrl, eventStream, disconnected };
