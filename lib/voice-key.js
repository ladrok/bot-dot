// The owner's own ElevenLabs key, for a voice conversation with a bot (ADR 328). Kept in data/voice-key.json,
// encrypted with the Vault's key as the Anthropic key is (lib/claude-key.js). It is never answered whole (only its
// last four, `hint`), never logged, and never reaches the page: botdot asks ElevenLabs for the page, with a
// single-use token for hearing (the page streams the microphone to ElevenLabs with it) and as a proxy for speaking.
// Also here, the four calls botdot makes to ElevenLabs: a cheap read to check a key, the token, the voices, the speech.
const fs = require('fs');
const path = require('path');
const { encrypt, decrypt } = require('./vault');

const API = () => process.env.BOT_DOT_ELEVENLABS_API_URL || 'https://api.elevenlabs.io'; // a stand-in only in tests
const KEY_RE = /^[A-Za-z0-9_-]{16,200}$/;
// Eleven v4 Turbo: the low-latency Eleven v4 (about 150 ms to first speech), 90+ languages (Polish among them). mp3 at 44.1 kHz, 64 kbit/s: the
// browser plays it as it is, and every plan has it (192 kbit/s needs Creator).
const SPEECH_MODEL = 'eleven_v4_turbo';
const SPEECH_FORMAT = 'mp3_44100_64';
const SPEECH_MAX = 600; // characters of one text; a sentence or a clause is far shorter

// A failure with the status the page gets and a `why` the route says in the owner's language.
const failure = (status, why, detail = {}) => Object.assign(new Error(why), { status, why, ...detail });

function create(dataDir) {
  const FILE = path.join(dataDir, 'voice-key.json');
  const load = () => { try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
  const save = (d) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  };
  // The key, or null: none saved, or one that cannot be read (the Vault's key changed).
  const key = (d = load()) => { try { return d.key ? decrypt(d.key) : null; } catch { return null; } };

  // { key: "…wxyz" | null, voice: { id, name } | null }. Never the key whole.
  const status = () => { const d = load(); return { key: d.key ? d.hint || null : null, voice: d.voice?.id ? { id: d.voice.id, name: d.voice.name || '' } : null }; };

  // One call to ElevenLabs with the key in `xi-api-key`. A connection that fails is a 502; an answer that is no success
  // is thrown with its status (401 and 403: the key is not accepted, here or for that call).
  async function call(apiKey, method, p, { body, accept = 'application/json', timeout = 20_000, signal } = {}) {
    let res;
    try {
      res = await fetch(`${API()}${p}`, {
        method,
        headers: { 'xi-api-key': apiKey, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
      });
    } catch {
      throw failure(502, 'unreached');
    }
    if (res.status === 401 || res.status === 403) { await res.body?.cancel().catch(() => {}); throw failure(res.status === 401 ? 401 : 403, 'refused'); }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw failure(502, 'failed', { answered: res.status }); }
    return res;
  }

  // The key is checked with the list of voices, one of them: a key made only for speech may not read the account
  // (`user_read`), but the voices are what a conversation needs.
  const check = async (k) => { await call(k, 'GET', '/v2/voices?page_size=1'); };

  async function saveKey(input) {
    const k = String(input || '').trim();
    if (!KEY_RE.test(k)) throw failure(400, 'not-a-key');
    await check(k);
    save({ key: encrypt(k), hint: `…${k.slice(-4)}`, savedAt: new Date().toISOString() }); // the voice of another account's key is not this one's
    return status();
  }

  function removeKey() {
    try { fs.rmSync(FILE, { force: true }); } catch { /* not there */ }
    return status();
  }

  const need = () => { const k = key(); if (!k) throw failure(409, 'no-key'); return k; };

  // A single-use token for realtime speech to text (valid 15 minutes, used up by the one connection that opens with it).
  async function token() {
    const res = await call(need(), 'POST', '/v1/single-use-token/realtime_scribe');
    const t = (await res.json().catch(() => ({}))).token;
    if (typeof t !== 'string' || !t) throw failure(502, 'failed');
    return t;
  }

  // The voices of the account, the first hundred: [{ id, name, premade }]. A premade one is a voice ElevenLabs ships.
  async function voices() {
    const res = await call(need(), 'GET', '/v2/voices?page_size=100');
    const list = (await res.json().catch(() => ({}))).voices;
    return (Array.isArray(list) ? list : []).filter((v) => v && typeof v.voice_id === 'string' && v.voice_id).map((v) => ({ id: v.voice_id, name: String(v.name || v.voice_id), premade: v.category === 'premade' }));
  }

  // The voice the account speaks with: the one chosen, else the first premade voice of the list (never an id of ours).
  async function pick() {
    const chosen = load().voice?.id;
    if (chosen) return chosen;
    const list = await voices();
    const first = list.find((v) => v.premade) || list[0];
    if (!first) throw failure(409, 'no-voice');
    return first.id;
  }

  async function chooseVoice(id) {
    const wanted = String(id ?? '').trim();
    const d = load();
    if (!wanted) { const { voice: _gone, ...rest } = d; save(rest); return status(); }
    const found = (await voices()).find((v) => v.id === wanted);
    if (!found) throw failure(404, 'no-such-voice');
    save({ ...d, voice: { id: found.id, name: found.name } });
    return status();
  }

  // The speech of a text, as ElevenLabs streams it: its Response (body: the audio, mp3). The route passes it on.
  // `signal` ends the call when the page stopped asking (the speech was talked over): ElevenLabs is not asked for more.
  async function speak(text, signal) {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) throw failure(400, 'nothing');
    if ([...t].length > SPEECH_MAX) throw failure(413, 'too-long');
    const k = need();
    const voice = await pick();
    return call(k, 'POST', `/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=${SPEECH_FORMAT}`, { body: { text: t, model_id: SPEECH_MODEL }, accept: 'audio/mpeg', timeout: 60_000, signal });
  }

  return { status, saveKey, removeKey, token, voices, chooseVoice, speak, check };
}

module.exports = { create, SPEECH_MODEL, SPEECH_FORMAT, SPEECH_MAX };
