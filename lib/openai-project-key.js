// The owner's OpenAI project key. The server-configured Codex preview has its own credential and model IDs.
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { Readable } = require('node:stream');
const { tr } = require('./i18n');
const { encrypt, decrypt } = require('./vault');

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
const chatModel = (name) => typeof name === 'string' && MODEL_RE.test(name) && /^(?:gpt-(?:4o|4\.1|5)(?:-|\.|$)|o[134](?:-|$))/.test(name) &&
  !/(?:^|-)(?:audio|realtime|search|transcribe|tts|deep-research|image|embedding|moderation)(?:-|$)/.test(name);

function problem(lang, status) {
  if (status === 401 || status === 403) return Object.assign(new Error(tr(lang, 'OpenAI refused this project key.')), { status: 400, invalid: true });
  return Object.assign(new Error(tr(lang, 'Could not verify the OpenAI project key. Try again.')), { status: 502 });
}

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
      if (['error', 'response.incomplete', 'response.failed'].includes(event?.type)) return false;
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
      if (response.ok && await checkStream(response)) return { models, verifiedModel: model };
      if (!response.ok) await response.body?.cancel();
      if (response.status === 401 || response.status === 403 || response.status === 429) throw problem(lang, response.status);
    }
    throw problem(lang, 502);
  } catch (error) {
    if (error.status) throw error;
    throw problem(lang, 502);
  }
}

function create(dataDir) {
  const file = path.join(dataDir, 'openai-project-key.json');
  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(saved?.models) && saved.secret?.iv ? saved : null;
    } catch { return null; }
  };
  function readKey(saved) {
    if (!saved) return null;
    try { return decrypt(saved.secret); } catch { return null; }
  }
  function write(saved) {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  function status() {
    const saved = load();
    if (!saved) return { status: 'disconnected' };
    return { status: saved.invalid ? 'invalid' : 'ready', key: saved.hint, modelCount: saved.models.length };
  }
  let pending = Promise.resolve();
  function change(action) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  }
  return {
    status,
    ready: () => status().status === 'ready',
    models: () => { const saved = load(); return saved && !saved.invalid ? saved.models : []; },
    preferred: () => { const saved = load(); return saved && !saved.invalid ? modelId(saved.verifiedModel) : ''; },
    credential() {
      const saved = load();
      if (!saved || saved.invalid) return null;
      const key = readKey(saved);
      // Discovery supplies picker choices. OpenAI decides if it still accepts the model of an existing assignment.
      return key ? { key, projectKeyVersion: saved.secret.iv } : null;
    },
    current(version) { const saved = load(); return !!saved && !saved.invalid && saved.secret.iv === version; },
    invalidate(version) {
      const saved = load();
      if (!saved || saved.invalid || saved.secret.iv !== version) return false;
      write({ ...saved, invalid: true });
      return true;
    },
    save(input, lang) {
      return change(async () => {
        const key = typeof input === 'string' ? input.trim() : '';
        if (!KEY_RE.test(key)) throw Object.assign(new Error(tr(lang, 'Enter an OpenAI project key that starts with sk-proj-.')), { status: 400 });
        const saved = load();
        const checked = await check(key, lang, saved?.verifiedModel);
        const secret = readKey(saved) === key ? saved.secret : encrypt(key);
        write({ secret, hint: `…${key.slice(-4)}`, ...checked });
        return status();
      });
    },
    verify(lang) {
      return change(async () => {
        const saved = load();
        if (!saved) throw Object.assign(new Error(disconnected(lang)), { status: 409 });
        const key = readKey(saved);
        if (!key) {
          write({ ...saved, invalid: true });
          throw problem(lang, 401);
        }
        try {
          const checked = await check(key, lang, saved.verifiedModel);
          write({ ...saved, ...checked, invalid: false });
          return status();
        } catch (error) {
          if (error.invalid) write({ ...saved, invalid: true });
          throw error;
        }
      });
    },
    remove: () => change(() => { fs.rmSync(file, { force: true }); return status(); }),
  };
}

module.exports = { create, CONNECTION, NAME, modelId, modelOf, responsesUrl, eventStream, disconnected };
