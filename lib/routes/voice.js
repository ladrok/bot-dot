// Voice conversation (docs/api.md, Voice conversation; ADR 328): the owner's ElevenLabs key, kept as the Anthropic key is
// (lib/voice-key.js), and the three things the web page asks botdot for with it: a single-use token to stream the
// microphone to ElevenLabs' realtime speech to text, the account's voices, and the speech of a sentence, streamed
// through. The owner's alone (neither the Chief's tools nor a bot reach it), and the key never leaves botdot.
const { Readable } = require('stream');
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const voiceKey = require('../voice-key');

// What the owner is told for each way a call to ElevenLabs fails (the dictionary has each one, send() says it in their language).
const WORDS = {
  'no-key': [409, 'Add your ElevenLabs key in Settings first.'],
  'not-a-key': [400, "That doesn't look like an ElevenLabs key. Copy it from elevenlabs.io (Developers → API keys)."],
  refused: [403, 'ElevenLabs refused this key. Check that you copied all of it, and that it may use speech and voices.'],
  unreached: [502, "Couldn't reach ElevenLabs. Check the server's connection and try again."],
  failed: [502, "ElevenLabs couldn't answer just now. Try again in a little while."],
  'no-voice': [409, 'ElevenLabs has no such voice.'],
  'no-such-voice': [404, 'ElevenLabs has no such voice.'],
  nothing: [400, 'Give a text of at most 600 characters to speak.'],
  'too-long': [413, 'Give a text of at most 600 characters to speak.'],
};
const refuse = (res, e) => {
  const [status, error] = WORDS[e.why] || [e.status || 500, e.message];
  return send(res, status, { error });
};

function create() {
  const store = voiceKey.create(B.DATA_DIR);
  return async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] !== 'voice') return NEXT;
    if (by !== 'you') return send(res, 403, { error: 'Only the owner has a voice conversation.' });
    try {
      // { key: "…wxyz" | null, voice: { id, name } | null }: the key's last four, never the key.
      if (!parts[1] && m === 'GET') return send(res, 200, store.status());
      if (parts[1] === 'key' && !parts[2]) {
        if (m === 'PUT') return send(res, 200, await store.saveKey((await readBody(req))?.key));
        if (m === 'DELETE') return send(res, 200, store.removeKey());
        return send(res, 405, { error: 'PUT or DELETE' });
      }
      if (parts[1] === 'token' && !parts[2] && m === 'POST') return send(res, 200, { token: await store.token() });
      if (parts[1] === 'voices' && !parts[2]) {
        if (m === 'GET') return send(res, 200, { voices: await store.voices(), voice: store.status().voice });
        if (m === 'PUT') return send(res, 200, await store.chooseVoice((await readBody(req))?.voice));
        return send(res, 405, { error: 'GET or PUT' });
      }
      if (parts[1] === 'speak' && !parts[2] && m === 'POST') {
        const text = (await readBody(req))?.text;
        // The page stopped asking (it was spoken over): ElevenLabs' request ends too, before or after its answer began.
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        const upstream = await store.speak(text, gone.signal).catch((e) => { if (gone.signal.aborted) return null; throw e; });
        if (!upstream) return;
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
        const audio = Readable.fromWeb(upstream.body);
        res.on('close', () => audio.destroy());
        audio.on('error', () => res.destroy());
        return audio.pipe(res);
      }
    } catch (e) {
      if (e.why || e.status) return refuse(res, e);
      throw e;
    }
    return send(res, 404, { error: 'Not here' });
  };
}

module.exports = { create };
