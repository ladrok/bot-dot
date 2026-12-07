// A voice conversation on the web page (#2091, ADR 328; public/voice.js): the page's own code, run against stand-ins for
// the browser (a microphone, an audio element, a WebSocket) and botdot: the button appears only with a key, the socket
// opens with the options the docs name, a committed transcript is sent as a spoken message, the reply draft is spoken a
// sentence at a time (the first short), the voice heard again is no interruption, speaking over it is, and hanging up
// lets everything go.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 5));

// One element of the stand-in page: its parts are looked up by selector.
const el = (parts = {}) => ({ parts, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, getAttribute: () => '', set innerHTML(_) {}, textContent: '', isConnected: true, offsetParent: {}, remove() { this.isConnected = false; } });

function page({ features = ['voice-conversation'], key = '…wxyz', language = 'pl' } = {}) {
  const log = { sockets: [], sent: [], spoken: [], toasts: [], stopped: 0, plays: [], paused: 0 };
  class WebSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.frames = []; log.sockets.push(this); }
    send(f) { this.frames.push(JSON.parse(f)); }
    close() { this.closed = true; }
  }
  class Audio { constructor() { this.paused = true; } play() { log.plays.push(this.src); return Promise.resolve(); } pause() { log.paused++; } }
  const form = el({ '.send-btn': null, '.composer-box': null, '.voice-btn': null });
  form.parts['.send-btn'] = { insertAdjacentHTML() { form.parts['.voice-btn'] = el(); } };
  form.parts['.composer-box'] = { before() {} };
  const stream = { getAudioTracks: () => [{ enabled: true }], getTracks: () => [{ stop() { log.stopped++; } }] };
  const ctx = vm.createContext({
    state: { features, runs: [] }, tr: (s) => s, toast: (m) => log.toasts.push(m), I18n: { language }, refresh: async () => {}, queuedIn: () => [],
    api: async (p) => (p === '/voice' ? { key, voice: null } : p === '/voice/token' ? { token: 'sutkn_x' } : {}),
    $: (sel, root) => root?.parts?.[sel] ?? null,
    document: { createElement: () => el({ '.voice-mode': el(), '.voice-caption': el(), '.voice-mute': el(), '.voice-end': el() }) },
    navigator: { mediaDevices: { getUserMedia: async (c) => { log.constraints = c; return stream; } } },
    AudioContext: class { constructor() { this.audioWorklet = { addModule: async (u) => { log.module = u; } }; } createMediaStreamSource() { return { connect() {} }; } async resume() {} async close() {} },
    AudioWorkletNode: class { constructor() { this.port = {}; log.node = this; } },
    WebSocket, Audio, URLSearchParams, btoa, console, setTimeout, setInterval, clearInterval, Uint8Array, String,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    fetch: async (url, opts) => { log.spoken.push(JSON.parse(opts.body).text); return { ok: true, blob: async () => ({}) }; },
    sendVoiceMessage: async (botId, text) => { log.sent.push([botId, text]); return { id: 'r1' }; },
  });
  vm.runInContext(`${read('speech-text.js')}\n${read('voice.js')}\nthis.Voice = Voice;`, ctx);
  return { ctx, log, form, Voice: ctx.Voice, ws: () => log.sockets.at(-1), say: (o) => log.sockets.at(-1).onmessage({ data: JSON.stringify(o) }) };
}
const bot = { id: 'b1' };

test('web: the voice button is there only with the feature and a saved key', async () => {
  for (const o of [{ features: [] }, { key: null }]) {
    const p = page(o);
    p.Voice.attach(p.form, bot);
    await tick();
    assert.equal(p.form.parts['.voice-btn'], null, JSON.stringify(o));
  }
  const p = page();
  p.Voice.attach(p.form, bot);
  await tick();
  assert.ok(p.form.parts['.voice-btn']);
});

test('web: starting opens the microphone with echo cancelling and the socket with the options of the docs, a committed transcript is a spoken message, and hanging up lets go', async () => {
  const p = page();
  p.Voice.attach(p.form, bot);
  await tick();
  p.form.parts['.voice-btn'].onclick();
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.log.constraints.audio)), { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
  assert.equal(p.log.module, '/voice-worklet.js');
  const url = new URL(p.ws().url);
  assert.equal(`${url.origin}${url.pathname}`, 'wss://api.elevenlabs.io/v1/speech-to-text/realtime');
  assert.deepEqual(Object.fromEntries(url.searchParams), { model_id: 'scribe_v3_live', audio_format: 'pcm_16000', commit_strategy: 'turn_prediction', vad_silence_threshold_secs: '1.2', language_code: 'pl', secondary_languages: 'en', token: 'sutkn_x' });
  // The microphone's pieces go to the socket as audio chunks.
  p.log.node.port.onmessage({ data: new Int16Array(1600).buffer });
  assert.deepEqual(p.ws().frames.map((f) => [f.message_type, f.commit, f.sample_rate, typeof f.audio_base_64]), [['input_audio_chunk', false, 16000, 'string']]);

  p.say({ message_type: 'partial_transcript', text: 'what is' });
  assert.equal(p.log.sent.length, 0, 'a partial is no message');
  p.say({ message_type: 'committed_transcript', text: ' what is on today ' });
  await tick();
  assert.deepEqual(p.log.sent, [['b1', 'what is on today']]);

  p.Voice.hangUp();
  assert.equal(p.ws().closed, true);
  assert.equal(p.log.stopped, 1, 'the microphone is released');
});

test('web: the reply draft is spoken a sentence at a time, the first short, each once, and the run\'s end says what is left', async () => {
  const p = page();
  p.Voice.attach(p.form, bot);
  await tick();
  p.form.parts['.voice-btn'].onclick();
  await tick();
  const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
  p.ctx.state.runs = [run];
  p.Voice.draft(run, 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Thi');
  p.Voice.draft(run, 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fo');
  p.Voice.draft(run, 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fo');
  await tick();
  assert.equal(p.log.spoken[0], 'Well, here is a long first sentence that goes on and on, with clauses,', 'cut at the last clause that fits');
  assert.ok(p.log.spoken[0].length <= 90);
  assert.deepEqual(p.log.spoken.slice(1), ['and more words until it finally ends.', 'Second one!', 'Third.']);
  p.ctx.state.runs = [{ ...run, status: 'success', result: 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fourth.\n[[choices: Yes | No]]' }];
  await p.Voice.ended(run);
  assert.equal(p.log.spoken.at(-1), 'Fourth.');
  assert.equal(p.log.spoken.length, 5, 'nothing twice');
  p.Voice.hangUp();
});

test('web: the voice heard again is no interruption; speaking over it stops it and leaves out the rest of that reply, and the run goes on', async () => {
  const p = page();
  p.Voice.attach(p.form, bot);
  await tick();
  p.form.parts['.voice-btn'].onclick();
  await tick();
  const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
  p.ctx.state.runs = [run];
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more');
  await tick();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1, 'the first sentence plays (the silence played on the click is not one)');
  p.say({ message_type: 'partial_transcript', text: 'meeting is at nine' });
  p.say({ message_type: 'committed_transcript', text: 'meeting is at nine' });
  await tick();
  assert.equal(p.log.paused, 0, 'its own voice through the microphone');
  assert.equal(p.log.sent.length, 0, 'and no message');
  p.say({ message_type: 'partial_transcript', text: 'stop talking' });
  assert.equal(p.log.paused, 1, 'the audio stops');
  p.say({ message_type: 'committed_transcript', text: 'stop talking' });
  await tick();
  assert.deepEqual(p.log.sent, [['b1', 'stop talking']]);
  const before = p.log.spoken.length;
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more. Even more');
  await p.Voice.ended(run);
  assert.equal(p.log.spoken.length, before, 'the rest of that reply is not said');
  p.Voice.hangUp();
});

test('web: no run of a job, or one that was going before, is spoken; a refusal from ElevenLabs ends the conversation', async () => {
  const p = page();
  p.ctx.state.runs = [{ id: 'old', botId: 'b1', status: 'running', trigger: 'manual' }];
  p.Voice.attach(p.form, bot);
  await tick();
  p.form.parts['.voice-btn'].onclick();
  await tick();
  p.Voice.draft({ id: 'old', botId: 'b1', trigger: 'manual' }, 'Old run. Talking. More');
  p.Voice.draft({ id: 'job', botId: 'b1', trigger: 'schedule', jobId: 'j1' }, 'A job. Running. More');
  p.Voice.draft({ id: 'other', botId: 'b2', trigger: 'manual' }, 'Another bot. Chatting. More');
  await tick();
  assert.deepEqual(p.log.spoken, []);
  p.say({ message_type: 'auth_error', error: 'invalid' });
  assert.equal(p.ws().closed, true);
  assert.equal(p.log.toasts.length, 1);
});
