// A voice conversation on the web page (#2091, ADR 328; public/voice.js): the page's own code, run against stand-ins for
// the browser (a microphone, an audio element, a WebSocket) and botdot: the button appears only with a key, the socket
// opens with the options the docs name, a committed transcript is sent as a spoken message, the reply draft is spoken a
// sentence at a time (the first short), the voice heard again is no interruption, speaking over it is, and hanging up
// lets everything go. What the owner talks over is not paid for: a piece is fetched (and played) one ahead of the one playing,
// and an interruption or a hang-up aborts every fetch that is going. The fillers (#2095, ADR 328) are made once for the
// conversation and kept: one plays at 600 ms when no sentence of the reply is ready, "still on it" at 8 s and not again
// before 15 s, and the turn's timings go to the console; those tests run on fake timers. What the bot is doing (#2102): its working
// line, in the spoken form the server gives it, is said in place of "still on it" when it has not been said yet.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 5));

// One element of the stand-in page: its parts are looked up by selector.
const el = (parts = {}) => ({ parts, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, getAttribute: () => '', set innerHTML(_) {}, textContent: '', isConnected: true, offsetParent: {}, remove() { this.isConnected = false; } });

// microphone: false is a window whose browser engine grants the page none (no `navigator.mediaDevices`).
// slow: what is asked of /api/voice/speak waits (log.fetches, each with its signal and a resolve()) until it is aborted or resolved.
// The fillers are asked of the same route but never counted as the reply's pieces: log.fillerFetches has them, answered at once,
// and their audio is 'blob:filler:<text>'.
function page({ features = ['voice-conversation'], key = '…wxyz', language = 'pl', slow = false, voice = null, microphone = true, notice = true } = {}) {
  const log = { sockets: [], sent: [], unsaid: [], spoken: [], fetches: [], fillerFetches: [], toasts: [], stopped: 0, plays: [], playAt: [], paused: 0, revoked: [], console: [] };
  const own = { voice };
  const FILLERS = new Set();
  class WebSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.frames = []; log.sockets.push(this); }
    send(f) { this.frames.push(JSON.parse(f)); }
    close() { this.closed = true; }
  }
  // log.slowPlay: a play() stays pending until pause() lands, which rejects it as a browser does (an AbortError), or until log.settlePlay().
  class Audio {
    constructor() { this.paused = true; log.audio = this; }
    play() {
      log.plays.push(this.src); log.playAt.push(Date.now());
      if (!log.slowPlay) return Promise.resolve();
      return new Promise((resolve, reject) => { log.pendingPlay = { resolve, reject }; });
    }
    pause() { log.paused++; if (log.pendingPlay) { const { reject } = log.pendingPlay; log.pendingPlay = null; reject(Object.assign(new Error('The play() request was interrupted by a call to pause().'), { name: 'AbortError' })); } }
  }
  const form = el({ '.send-btn': null, '.composer-box': null, '.voice-btn': null });
  form.parts['.send-btn'] = { insertAdjacentHTML() { form.parts['.voice-btn'] = el(); } };
  form.parts['.composer-box'] = { before() {} };
  const stream = { getAudioTracks: () => [{ enabled: true }], getTracks: () => [{ stop() { log.stopped++; } }] };
  const ctx = vm.createContext({
    AiNotice: { ask: async () => notice, refused: () => 'the notice first' },
    state: { features, runs: [], chatId: 'c1' }, chiefTurns: new Map(), tr: (s) => s, toast: (m) => log.toasts.push(m), I18n: { language }, refresh: async () => {}, queuedIn: () => [],
    api: async (p) => (p === '/voice' ? { key, voice: own.voice } : p === '/voice/token' ? { token: 'sutkn_x' } : {}),
    $: (sel, root) => root?.parts?.[sel] ?? null,
    document: { createElement: () => el({ '.voice-mode': el(), '.voice-caption': el(), '.voice-mute': el(), '.voice-end': el() }) },
    navigator: microphone ? { mediaDevices: { getUserMedia: async (c) => { log.constraints = c; return stream; } } } : {},
    AudioContext: class { constructor() { this.audioWorklet = { addModule: async (u) => { log.module = u; } }; } createMediaStreamSource() { return { connect() {} }; } async resume() {} async close() {} },
    AudioWorkletNode: class { constructor() { this.port = {}; log.node = this; } },
    WebSocket, Audio, AbortController, URLSearchParams, btoa, setTimeout, clearTimeout, setInterval, clearInterval, Uint8Array, String, Date,
    console: { log: (...a) => log.console.push(a.join(' ')), error: console.error },
    URL: { createObjectURL: (b) => (b?.filler ? `blob:filler:${b.filler}` : 'blob:x'), revokeObjectURL: (u) => log.revoked.push(u) },
    fetch: (url, opts) => {
      const text = JSON.parse(opts.body).text;
      if (FILLERS.has(text)) { log.fillerFetches.push({ text, signal: opts.signal }); return Promise.resolve({ ok: true, blob: async () => ({ filler: text }) }); }
      log.spoken.push(text);
      const answer = { ok: true, blob: async () => ({}) };
      const entry = { text, signal: opts.signal };
      log.fetches.push(entry);
      if (!slow) return Promise.resolve(answer);
      return new Promise((resolve, reject) => {
        entry.resolve = () => resolve(answer);
        opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    },
    sendVoiceMessage: async (botId, text, unsaid) => { log.sent.push([botId, text]); log.unsaid.push(unsaid); return { id: 'r1' }; },
    // The Chief's: to the chat that is open; a new chat is made first when none is (chief.js sendToChiefAbout).
    sendVoiceMessageToChief: async (text, unsaid) => { if (!ctx.state.chatId) ctx.state.chatId = 'c9'; log.sent.push(['chief', text]); log.unsaid.push(unsaid); return {}; },
  });
  vm.runInContext(`${read('speech-text.js')}\n${read('voice.js')}\nthis.Voice = Voice;`, ctx);
  const texts = ctx.Voice.fillerTexts();
  [...texts.ack, ...texts.still].forEach((t) => FILLERS.add(t));
  return { ctx, log, form, own, texts, Voice: ctx.Voice, ws: () => log.sockets.at(-1), say: (o) => log.sockets.at(-1).onmessage({ data: JSON.stringify(o) }) };
}
const bot = { id: 'b1' };
// The piece playing ends, as the audio element says, for as long as there is one: a few turns of the page's promises each.
const playOut = async (p) => { for (let i = 0; i < 10; i++) { await tick(); p.log.audio.onended?.(); } };
const LONG = 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fo';
const open = async (p) => { p.Voice.attach(p.form, bot); await tick(); p.form.parts['.voice-btn'].onclick(); await tick(); };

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
  assert.deepEqual(Object.fromEntries(url.searchParams), { model_id: 'scribe_v3_live', audio_format: 'pcm_16000', commit_strategy: 'turn_prediction', vad_silence_threshold_secs: '0.8', language_code: 'pl', secondary_languages: 'en', token: 'sutkn_x' });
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

test('web: before the AI notice is accepted a conversation does not start: no microphone, no token', async () => {
  const p = page({ notice: false });
  await open(p);
  assert.deepEqual(p.log.toasts, ['the notice first']);
  assert.equal(p.log.constraints, undefined);
  assert.equal(p.log.sockets.length, 0);
});

test("web: a window with no navigator.mediaDevices says it can't use the microphone, and hangs up, not a TypeError", async () => {
  const p = page({ microphone: false });
  p.Voice.attach(p.form, bot);
  await tick();
  p.form.parts['.voice-btn'].onclick();
  await tick();
  assert.deepEqual(p.log.toasts, ["This window can't use the microphone."]);
  assert.equal(p.log.sockets.length, 0, 'no conversation was opened');
  // Hung up: the call is over, so the button starts a new one.
  p.form.parts['.voice-btn'].onclick();
  await tick();
  assert.equal(p.log.toasts.length, 2);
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
  await playOut(p);
  assert.deepEqual(p.log.spoken.slice(1), ['and more words until it finally ends.', 'Second one!', 'Third.']);
  p.ctx.state.runs = [{ ...run, status: 'success', result: 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fourth.\n[[choices: Yes | No]]' }];
  await p.Voice.ended(run);
  await playOut(p);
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

test('web: a piece is fetched one ahead of the one playing, no more, and the next once that one ends', async () => {
  const p = page({ slow: true });
  await open(p);
  const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
  p.ctx.state.runs = [run];
  p.Voice.draft(run, LONG);
  await tick();
  assert.deepEqual(p.log.fetches.map((f) => f.text), ['Well, here is a long first sentence that goes on and on, with clauses,', 'and more words until it finally ends.'], 'the first, and the one after it: Second one! and Third. wait');
  p.Voice.draft(run, `${LONG}rth. Fifth sentence here. Si`);
  await tick();
  assert.equal(p.log.fetches.length, 2, 'more sentences fetch nothing more');
  p.log.fetches[0].resolve();
  await tick();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1, 'the first plays');
  assert.equal(p.log.fetches.length, 2, 'and still no third');
  p.log.fetches[1].resolve();
  p.log.audio.onended();
  await tick();
  assert.equal(p.log.fetches.length, 3, 'the second is playing now, and the third is the one ahead');
  assert.equal(p.log.fetches[2].text, 'Second one!');
  assert.ok(p.log.fetches.every((f) => !f.signal.aborted), 'nothing is aborted by playing on');
  p.Voice.hangUp();
});

test('web: speaking over the voice aborts what is being fetched, and what waits is never fetched', async () => {
  const p = page({ slow: true });
  await open(p);
  const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
  p.ctx.state.runs = [run];
  p.Voice.draft(run, LONG);
  await tick();
  assert.equal(p.log.fetches.length, 2);
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [false, false]);
  p.say({ message_type: 'partial_transcript', text: 'stop talking' });
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [false, false], 'a partial transcript only pauses: nothing is cancelled yet');
  p.say({ message_type: 'committed_transcript', text: 'stop talking' });
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [true, true], 'both requests are cancelled, not read to their end');
  await tick();
  assert.equal(p.log.fetches.length, 2, 'and the rest of the reply is not fetched');
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 0, 'nothing plays');
  assert.deepEqual(p.log.toasts, [], 'a request that was aborted is no failure to tell');
  p.Voice.draft(run, `${LONG}rth. Fifth sentence here. Si`);
  await tick();
  assert.equal(p.log.fetches.length, 2, 'what the runs go on writing of it is not said');
  p.Voice.hangUp();
});

test('web: hanging up aborts what is being fetched', async () => {
  const p = page({ slow: true });
  await open(p);
  const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
  p.ctx.state.runs = [run];
  p.Voice.draft(run, LONG);
  await tick();
  assert.equal(p.log.fetches.length, 2);
  p.Voice.hangUp();
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [true, true]);
  await tick();
  assert.deepEqual(p.log.toasts, []);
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

// ---------- fillers and the turn's timings (#2095, ADR 328): on fake timers, the page's clock moves only when advanced ----------

const run = { id: 'r1', botId: 'b1', status: 'running', trigger: 'manual' };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
// The page's timers and clock move by `ms`, in steps (the page's own interval ticks every 300 ms), with its promises settled in between.
const advance = async (ms, step = 100) => { for (let t = 0; t < ms; t += step) { mock.timers.tick(Math.min(step, ms - t)); await flush(); } };
const fake = (t) => { mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }); t.after(() => mock.timers.reset()); };
const openFake = async (p) => { p.Voice.attach(p.form, bot); await flush(); p.form.parts['.voice-btn'].onclick(); await flush(); };
// The bot's run appears after the owner's words (unless the test already has runs on the page: ones that were going before them).
const commit = async (p, text) => { p.say({ message_type: 'committed_transcript', text }); await flush(); if (!p.ctx.state.runs.length) p.ctx.state.runs = [run]; };
const fillerPlays = (p) => p.log.plays.filter((src) => src.startsWith('blob:filler:')).map((src) => src.slice('blob:filler:'.length));

test('web: the fillers are made once for the conversation (and again for another voice), not for each turn', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  const made = p.log.fillerFetches.map((f) => f.text);
  assert.deepEqual([...made].sort(), [...p.texts.ack, ...p.texts.still].sort(), 'a handful: four acknowledgements and two "still on it"');
  assert.equal(p.texts.ack.length, 4);
  assert.equal(p.texts.still.length, 2);
  for (let i = 0; i < 3; i++) { await commit(p, `turn ${i}`); await advance(700); p.log.audio.onended(); await flush(); await advance(100); }
  assert.equal(p.log.fillerFetches.length, 6, 'three turns, nothing more is made');
  assert.equal(fillerPlays(p).length, 3, 'and each turn had one');
  const first = p.log.fillerFetches.slice();
  p.own.voice = { id: 'v2', name: 'Other' };
  await p.Voice.load();
  await flush();
  assert.equal(p.log.fillerFetches.length, 12, 'another voice: made again');
  assert.ok(first.every((f) => f.signal.aborted), 'what was still being made in the old voice is let go');
  assert.equal(p.log.revoked.filter((u) => u.startsWith('blob:filler:')).length, 6, 'and its audio is let go');
  await commit(p, 'one more');
  await advance(700);
  assert.equal(p.log.fillerFetches.length, 12);
  p.Voice.hangUp();
  assert.equal(p.log.revoked.filter((u) => u.startsWith('blob:filler:')).length, 12, 'hanging up lets the audio go');
});

test('web: a filler plays at 600 ms when no sentence of the reply is ready, and is not a message', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(500);
  assert.deepEqual(fillerPlays(p), [], 'not yet');
  await advance(100);
  const [said, ...more] = fillerPlays(p);
  assert.ok(p.texts.ack.includes(said), `an acknowledgement: ${said}`);
  assert.deepEqual(more, []);
  assert.deepEqual(p.log.sent, [['b1', 'what is on today']], 'it is not sent to the bot');
  assert.deepEqual(p.log.spoken, [], 'and it asked ElevenLabs for nothing: it was made before');
  await advance(3000);
  assert.equal(fillerPlays(p).length, 1, 'one filler, not a run of them');
});

test('web: no filler when the first sentence of the reply is ready sooner, and the reply plays on after one that is playing', async (t) => {
  fake(t);
  // Ready and playing at 300 ms.
  let p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(300);
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more');
  await flush();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1, 'the sentence plays');
  await advance(1000);
  assert.deepEqual(fillerPlays(p), [], 'no filler once there is a sentence');
  p.Voice.hangUp();
  // Ready at 300 ms but its audio still being made: the filler would only delay it.
  p = page({ slow: true });
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(300);
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more');
  await flush();
  assert.equal(p.log.fetches.length, 2, 'being fetched');
  await advance(1000);
  assert.deepEqual(fillerPlays(p), []);
  p.Voice.hangUp();
  // A filler that is playing when the sentence comes finishes, and the reply follows it straight after.
  p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(600);
  assert.equal(fillerPlays(p).length, 1);
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more');
  await flush();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 0, 'the filler is not cut off');
  assert.equal(p.log.fetches.length, 1, 'while it plays, the first sentence is being fetched already: the reply follows without a wait');
  p.log.audio.onended();
  await flush();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1, 'and the reply follows');
  p.Voice.hangUp();
});

test('web: the filler is never the same twice in a row', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  for (let i = 0; i < 12; i++) { await commit(p, `turn ${i}`); await advance(600); p.log.audio.onended(); await flush(); await advance(100); }
  const said = fillerPlays(p);
  assert.equal(said.length, 12);
  said.forEach((text, i) => { if (i) assert.notEqual(text, said[i - 1], `turn ${i}`); });
  assert.ok(new Set(said).size > 1, 'and it is picked from several');
});

test('web: "still on it" after 8 s of silence while the run goes on, and not again before 15 s', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'check my mail');
  await advance(600);
  p.log.audio.onended(); // the acknowledgement ends at 600 ms
  await flush();
  const stills = () => fillerPlays(p).filter((x) => p.texts.still.includes(x));
  await advance(7800); // 8.4 s since the words went, 7.8 s of silence
  assert.deepEqual(stills(), []);
  await advance(900);
  assert.equal(stills().length, 1);
  const first = p.log.playAt.at(-1);
  assert.ok(first >= 8600 && first <= 9000, `at about 8 s of silence: ${first}`);
  p.log.audio.onended();
  await flush();
  await advance(first + 14900 - Date.now());
  assert.equal(stills().length, 1, 'not before 15 s');
  await advance(700);
  assert.equal(stills().length, 2);
  const second = p.log.playAt.at(-1);
  assert.ok(second - first >= 15000 && second - first <= 15600, `every 15 s at most: ${second - first}`);
  assert.notEqual(stills()[0], stills()[1], 'not the same line twice in a row');
});

test('web: no "still on it" when the run is over, while the owner is speaking, or while the voice speaks', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'check my mail');
  await advance(600);
  p.log.audio.onended();
  await flush();
  const stills = () => fillerPlays(p).filter((x) => p.texts.still.includes(x));
  await advance(7000);
  p.say({ message_type: 'partial_transcript', text: 'and also' }); // the owner goes on speaking
  await advance(5000);
  assert.deepEqual(stills(), [], 'a partial transcript is coming in');
  p.say({ message_type: 'partial_transcript', text: '' });
  p.ctx.state.runs = [{ ...run, status: 'success' }]; // the run is over
  await advance(2000);
  assert.deepEqual(stills(), [], 'nothing is going on');
  p.ctx.state.runs = [run];
  await advance(300);
  assert.equal(stills().length, 1, 'the run goes on and the owner is quiet');
  // The voice speaking is not silence.
  p.log.audio.onended();
  await flush();
  p.Voice.draft(run, 'Slow reply here. More coming. And');
  await flush();
  await advance(20000);
  assert.equal(stills().length, 1, 'while the voice is speaking (its audio has not ended), nothing is said over it');
});

// ---------- what is said while it works (#2102, ADR 328): the working line, in its spoken form, in place of "still on it" ----------

const SAVING = ['Saving a file on its computer', 'Saving a file on my computer.']; // [the line, how a voice says it]: the server decides (working-line.js wording)
const stillsOf = (p) => fillerPlays(p).filter((x) => p.texts.still.includes(x));
// The turn begins, its acknowledgement is said and over: only the silence is left.
const quietTurn = async (p, words = 'check my mail') => { await commit(p, words); await advance(600); p.log.audio.onended(); await flush(); };

test('web: after 8 s of silence the latest working line is said in its spoken form, in place of "still on it", made through /api/voice/speak', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await quietTurn(p);
  p.Voice.line(run, 'Reading a file on its computer', 'Reading a file on my computer.');
  p.Voice.line(run, ...SAVING); // the latest of the turn's run is the one said
  await advance(7000);
  assert.deepEqual(p.log.spoken, [], 'not before 8 s, and nothing is made before it is needed');
  await advance(2000);
  assert.deepEqual(p.log.spoken, ['Saving a file on my computer.'], 'asked once, for the latest line');
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1, 'and it plays');
  assert.deepEqual(stillsOf(p), [], 'in place of "Still on it."');
  assert.deepEqual(p.log.sent, [['b1', 'check my mail']], 'it is not a message');
  p.Voice.hangUp();
});

test('web: the same line is not said twice (a turn says "still on it" then), a new one is, and a repeated phrase is not made again', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await quietTurn(p);
  p.Voice.line(run, ...SAVING);
  await advance(9000);
  const first = p.log.playAt.at(-1);
  p.log.audio.onended();
  await flush();
  await advance(first + 15100 - Date.now());
  assert.deepEqual(p.log.spoken, ['Saving a file on my computer.'], 'the line stands, said already');
  assert.equal(stillsOf(p).length, 1, '"Still on it." is what a stale line gives, not more often than every 15 s');
  p.log.audio.onended();
  await flush();
  p.Voice.line(run, 'Looking at its screen', 'Looking at my screen.');
  await advance(15100);
  assert.deepEqual(p.log.spoken, ['Saving a file on my computer.', 'Looking at my screen.'], 'a new line is said');
  p.log.audio.onended();
  await flush();
  // The next turn, its own run: the same phrase again is free, its audio was kept.
  const run2 = { ...run, id: 'r2' };
  p.ctx.state.runs = [{ ...run, status: 'success' }];
  await quietTurn(p, 'and my calendar');
  p.ctx.state.runs = [{ ...run, status: 'success' }, run2];
  p.Voice.line(run2, ...SAVING);
  await advance(15000); // 15 s after the line before
  assert.deepEqual(p.log.spoken, ['Saving a file on my computer.', 'Looking at my screen.'], 'made once for the conversation');
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 3, 'and said again in the new turn');
  assert.deepEqual(p.log.revoked.filter((u) => u === 'blob:x'), [], 'its audio is kept while the conversation is open');
  p.Voice.hangUp();
  await flush();
  assert.equal(p.log.revoked.filter((u) => u === 'blob:x').length, 2, 'hanging up lets it go');
});

test('web: no line, or a line with no spoken form (a name in it), is "Still on it."', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await quietTurn(p);
  await advance(9000);
  assert.equal(stillsOf(p).length, 1, 'no line');
  p.log.audio.onended();
  await flush();
  p.Voice.line(run, 'Reading nytimes.com', null); // a host: the server sends no spoken form
  await advance(15100);
  assert.equal(stillsOf(p).length, 2, 'a line with a name');
  p.log.audio.onended();
  await flush();
  p.Voice.line(run, ...SAVING);
  p.Voice.line(run, 'Running Disk check', undefined); // the latest line is one with a name: the one before is not said late
  await advance(15100);
  assert.equal(stillsOf(p).length, 3);
  assert.deepEqual(p.log.spoken, [], 'nothing was made for them');
  p.Voice.hangUp();
});

test('web: once the reply has a first sentence no line is said; nor when the owner is speaking or the run is over', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await quietTurn(p);
  p.Voice.line(run, ...SAVING);
  await advance(7000);
  p.say({ message_type: 'partial_transcript', text: 'and also' });
  await advance(5000);
  assert.deepEqual(p.log.spoken, [], 'the owner is speaking');
  p.say({ message_type: 'partial_transcript', text: '' });
  p.ctx.state.runs = [{ ...run, status: 'success' }];
  await advance(2000);
  assert.deepEqual(p.log.spoken, [], 'the run is over');
  p.ctx.state.runs = [run];
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more'); // the reply's first sentence is ready
  await flush();
  p.log.audio.onended();
  await flush();
  p.log.audio.onended();
  await flush();
  await advance(30000);
  assert.deepEqual(p.log.spoken.filter((s) => s === 'Saving a file on my computer.'), [], 'the reply wins');
  p.Voice.hangUp();
});

test('web: a line that is being made is not said over a reply that came meanwhile; one that cannot be made is "still on it"', async (t) => {
  fake(t);
  const p = page({ slow: true });
  await openFake(p);
  await quietTurn(p);
  p.Voice.line(run, ...SAVING);
  await advance(9000);
  const asked = p.log.fetches.filter((f) => f.text === 'Saving a file on my computer.');
  assert.equal(asked.length, 1, 'being made');
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more'); // the reply is here before it
  await flush();
  asked[0].resolve();
  await advance(500);
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 0, 'the line is not said over it');
  p.Voice.hangUp();
  // It can't be made: the voice says "Still on it." instead.
  const q = page();
  const asking = q.ctx.fetch;
  q.ctx.fetch = (url, opts) => (JSON.parse(opts.body).text === 'Saving a file on my computer.' ? Promise.resolve({ ok: false }) : asking(url, opts));
  await openFake(q);
  await quietTurn(q);
  q.Voice.line(run, ...SAVING);
  await advance(9000);
  assert.equal(stillsOf(q).length, 1);
  assert.equal(q.log.toasts.length, 0, 'no error for a line');
  q.Voice.hangUp();
});

test('web: the owner speaking over a line stops it, and its own words are not taken for the owner', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await quietTurn(p);
  p.Voice.line(run, ...SAVING);
  await advance(9000);
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1);
  p.say({ message_type: 'partial_transcript', text: 'saving a file on my computer' }); // the microphone hears the voice
  assert.equal(p.log.paused, 0, 'no interruption');
  p.say({ message_type: 'partial_transcript', text: 'wait stop' });
  assert.equal(p.log.paused, 1, 'barge-in stops it');
  assert.deepEqual(p.log.revoked.filter((u) => u === 'blob:x'), [], 'its audio is kept for the next time');
  p.Voice.hangUp();
});

test("web: the Chief's activity says it too, with its spoken form; its opening line and \"Thinking\" have none", async (t) => {
  fake(t);
  const p = page();
  p.Voice.attachChief(p.form);
  await flush();
  p.form.parts['.voice-btn'].onclick();
  await flush();
  p.say({ message_type: 'committed_transcript', text: 'what is on today' });
  await flush();
  p.ctx.chiefTurns.set('c1', 'Working'); // its reply is going on
  p.Voice.chiefStarted('c1', 'at1');
  await advance(600);
  p.log.audio.onended();
  await flush();
  p.Voice.chiefLine('c1', 'Checking your bots', 'Checking your bots.', 'at1');
  await advance(9000);
  assert.deepEqual(p.log.spoken, ['Checking your bots.']);
  p.log.audio.onended();
  await flush();
  p.Voice.chiefLine('c1', 'Waiting for Web Surfer', undefined, 'at1');
  await advance(15100);
  assert.deepEqual(p.log.spoken, ['Checking your bots.'], 'a name: "Still on it."');
  assert.equal(stillsOf(p).length, 1);
  p.Voice.hangUp();
});

test('web: speaking over a filler stops it, and its audio is kept for the next turn', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(600);
  assert.equal(fillerPlays(p).length, 1);
  p.say({ message_type: 'partial_transcript', text: 'wait stop' });
  assert.equal(p.log.paused, 1, 'the filler stops as the reply would');
  assert.deepEqual(p.log.revoked.filter((u) => u.startsWith('blob:filler:')), [], 'its audio is not let go: it is made once');
  p.log.audio.onended?.();
  await commit(p, 'wait stop');
  await advance(600);
  assert.equal(fillerPlays(p).length, 2, 'the next turn plays one too');
  assert.equal(p.log.fillerFetches.length, 6);
});

test("web: a filler's words are the voice's own: they are not taken as the owner speaking, nor sent as a message", async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(600);
  const [said] = fillerPlays(p);
  p.say({ message_type: 'partial_transcript', text: said });
  assert.equal(p.log.paused, 0, 'no interruption');
  p.say({ message_type: 'committed_transcript', text: said });
  await flush();
  assert.equal(p.log.sent.length, 1, 'and no message: only the first words were sent');
  // Just after it ended the microphone may still hear it.
  p.log.audio.onended();
  await flush();
  p.say({ message_type: 'committed_transcript', text: said });
  await flush();
  assert.equal(p.log.sent.length, 1);
  // The owner's own words are still theirs.
  p.say({ message_type: 'committed_transcript', text: 'something else entirely' });
  await flush();
  assert.equal(p.log.sent.length, 2);
});

test('web: each turn logs where its time went, from the committed transcript', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'what is on today'); // at 0
  await advance(100);
  p.Voice.started(run);
  await advance(100);
  p.Voice.draft(run, 'Your next');
  await advance(200);
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch');
  await flush();
  assert.deepEqual(p.log.console, ['[voice] turn: sent +0ms, run +100ms, first text +200ms, first sentence +400ms, audio fetched +400ms, playing +400ms']);
  p.Voice.draft(run, 'Your next meeting is at nine with Anna. Then lunch. And more');
  await flush();
  assert.equal(p.log.console.length, 1, 'once a turn');
  // A turn whose run ends with nothing to say logs what it had.
  await advance(10000);
  p.log.audio.onended();
  await commit(p, 'and now');
  p.ctx.state.runs = [{ id: 'r2', botId: 'b1', status: 'success', trigger: 'manual', result: '[[choices: Yes | No]]' }];
  p.Voice.started({ id: 'r2', botId: 'b1', trigger: 'manual' });
  await advance(250);
  await p.Voice.ended({ id: 'r2', botId: 'b1', trigger: 'manual' });
  assert.equal(p.log.console.at(-1), '[voice] turn: sent +0ms, run +0ms, first text none, first sentence none, audio fetched none, playing none');
  p.Voice.hangUp();
});

// The owner speaks while the bot is still on run A: A's planner is dropped, their message waits its turn and runs as B.
const runA = run;
const runB = { id: 'B', botId: 'b1', status: 'running', trigger: 'manual' };

test("web: a run that was going when the owner spoke is not the turn's run: the line is B's, and logged when B's audio plays", async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'first question'); // at 0; A starts after it, so it is that turn's
  await advance(700);
  p.log.audio.onended(); // its filler is said
  await flush();
  await advance(300);
  p.Voice.started(runA);
  p.Voice.draft(runA, 'The first answer begins here. It goes on and on. And more');
  await flush();
  const first = '[voice] turn: sent +0ms, run +1000ms, first text +1000ms, first sentence +1000ms, audio fetched +1000ms, playing +1000ms';
  assert.deepEqual(p.log.console, [first]);
  // They talk over A: its planner is dropped, and the message waits its turn.
  await commit(p, 'wait, something else'); // the turn: A was going when it came
  assert.equal(p.log.sent.length, 2);
  const fillers = fillerPlays(p).length;
  p.Voice.draft(runA, 'The first answer begins here. It goes on and on. And more. Still more of A. And yet more');
  await advance(100);
  p.Voice.started(runA);
  await flush();
  await advance(700);
  assert.equal(fillerPlays(p).length, fillers + 1, "A's words do not count as the reply being ready: the filler is said");
  await p.Voice.ended(runA);
  assert.deepEqual(p.log.console, [first], 'A ending logs no line: this turn has no run yet');
  // B starts, and its first sentence is the turn's.
  await advance(500); // 1300 after the words
  p.ctx.state.runs = [runA, runB];
  p.Voice.started(runB);
  await advance(200);
  p.Voice.draft(runB, 'Second answer is here, for you. It is short');
  await flush();
  assert.deepEqual(p.log.console, [first], 'the filler is still playing: the line waits for the audio of B');
  p.log.audio.onended(); // the filler ends
  await flush();
  assert.equal(p.log.console.length, 2);
  assert.equal(p.log.console[1], '[voice] turn: sent +0ms, run +1300ms, first text +1500ms, first sentence +1500ms, audio fetched +1500ms, playing +1500ms');
  p.Voice.hangUp();
  assert.equal(p.log.console.length, 2, 'once');
});

test('web: a redraw that follows the old run again does not claim the turn', async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  p.ctx.state.runs = [runA]; // going before the words
  await commit(p, 'something');
  await advance(100);
  p.Voice.started(runA); // the chat was drawn again: the bot's older run is followed once more
  p.Voice.draft(runA, 'Old news for you. And more');
  await flush();
  p.log.audio.onended(); // A's sentence is said
  await flush();
  p.ctx.state.runs = [runA, runB];
  await advance(100);
  p.Voice.started(runB);
  await advance(100);
  p.Voice.draft(runB, 'New news for you. And more');
  await flush();
  p.Voice.hangUp();
  assert.deepEqual(p.log.console, ['[voice] turn: sent +0ms, run +200ms, first text +300ms, first sentence +300ms, audio fetched +300ms, playing +300ms']);
});

// ---------- the Chief's chat (#2097) ----------

const openChief = async (p) => { p.Voice.attachChief(p.form); await tick(); p.form.parts['.voice-btn'].onclick(); await tick(); };

test('web: a Chief chat has the voice button with the feature and a saved key, and without them none', async () => {
  for (const o of [{ features: [] }, { key: null }]) {
    const p = page(o);
    p.Voice.attachChief(p.form);
    await tick();
    assert.equal(p.form.parts['.voice-btn'], null, JSON.stringify(o));
  }
  const p = page();
  p.Voice.attachChief(p.form);
  await tick();
  assert.ok(p.form.parts['.voice-btn']);
});

test("web: what is heard in a Chief chat is sent to the Chief's chat, and its reply draft is spoken a sentence at a time, then what is left at its end", async () => {
  const p = page();
  await openChief(p);
  p.say({ message_type: 'committed_transcript', text: ' what is on today ' });
  await tick();
  assert.deepEqual(p.log.sent, [['chief', 'what is on today']], 'not to a bot');
  p.Voice.chiefStarted('c1');
  p.Voice.chiefDraft('c1', 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Thi');
  p.Voice.chiefDraft('c1', 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fo');
  p.Voice.chiefDraft('c1', 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fo');
  await tick();
  assert.equal(p.log.spoken[0], 'Well, here is a long first sentence that goes on and on, with clauses,', 'the first is short, cut at a clause');
  await playOut(p);
  assert.deepEqual(p.log.spoken.slice(1), ['and more words until it finally ends.', 'Second one!', 'Third.']);
  p.Voice.chiefEnded('c1', { role: 'chief', text: 'Well, here is a long first sentence that goes on and on, with clauses, and more words until it finally ends. Second one! Third. Fourth.\n[[choices: Yes | No]]' });
  await playOut(p);
  assert.equal(p.log.spoken.at(-1), 'Fourth.');
  assert.equal(p.log.spoken.length, 5, 'nothing twice');
  p.Voice.hangUp();
});

test("web: a reply without a draft is spoken whole from the stream's end; one that failed says nothing", async () => {
  const p = page();
  await openChief(p);
  p.say({ message_type: 'committed_transcript', text: 'hello' });
  await tick();
  p.Voice.chiefEnded('c1', { role: 'chief', text: 'Good morning. Nine meetings.' });
  await playOut(p);
  assert.deepEqual(p.log.spoken, ['Good morning.', 'Nine meetings.']);
  p.say({ message_type: 'committed_transcript', text: 'again' });
  await tick();
  const before = p.log.spoken.length;
  p.Voice.chiefEnded('c1', { role: 'chief', text: '', error: 'It failed.' });
  await playOut(p);
  assert.equal(p.log.spoken.length, before, 'a failed reply is not read out');
  p.Voice.hangUp();
});

test('web: the reply that was going when the conversation opened is not spoken; the one after it is; and what goes to another Chief chat is no one\'s', async () => {
  const p = page();
  p.ctx.chiefTurns.set('c1', ''); // the Chief is replying in this chat
  p.Voice.chiefStarted('c1', 'T1'); // its reply, as botdot dates it
  await openChief(p);
  p.Voice.chiefDraft('c1', 'An old reply that was already going. More words here', 'T1');
  p.Voice.chiefDraft('c2', 'Another chat is not this one. Its words are not said');
  await tick();
  assert.equal(p.log.spoken.length, 0);
  p.Voice.chiefEnded('c1', { role: 'chief', text: 'An old reply that was already going. More words here.' }, 'T1');
  p.ctx.chiefTurns.delete('c1');
  await tick();
  assert.equal(p.log.spoken.length, 0, 'its end says nothing either');
  p.say({ message_type: 'committed_transcript', text: 'and now' });
  await tick();
  p.ctx.chiefTurns.set('c1', '');
  p.Voice.chiefStarted('c1', 'T2');
  p.Voice.chiefDraft('c1', 'A new reply. And more', 'T2');
  await tick();
  assert.deepEqual(p.log.spoken, ['A new reply.']);
  p.Voice.hangUp();
});

test("web: speaking over the Chief's reply stops it and leaves out the rest of it; the reply to what was said is spoken once that one has ended", async () => {
  const p = page();
  await openChief(p);
  p.say({ message_type: 'committed_transcript', text: 'tell me about my week' });
  await tick();
  p.ctx.chiefTurns.set('c1', '');
  p.Voice.chiefDraft('c1', 'Your next meeting is at nine with Anna. Then lunch. And more');
  await tick();
  assert.equal(p.log.plays.filter((src) => src === 'blob:x').length, 1);
  p.say({ message_type: 'partial_transcript', text: 'stop talking' });
  assert.equal(p.log.paused, 1, 'the audio stops');
  p.say({ message_type: 'committed_transcript', text: 'stop talking' });
  await tick();
  assert.deepEqual(p.log.sent.map((x) => x[1]), ['tell me about my week', 'stop talking']);
  const before = p.log.spoken.length;
  p.Voice.chiefDraft('c1', 'Your next meeting is at nine with Anna. Then lunch. And more. Even more');
  p.Voice.chiefEnded('c1', { role: 'chief', text: 'Your next meeting is at nine with Anna. Then lunch. And more. Even more.' });
  await tick();
  assert.equal(p.log.spoken.length, before, 'the rest of that reply is not said');
  p.Voice.chiefDraft('c1', 'Sure, stopping now. Anything else');
  await tick();
  assert.equal(p.log.spoken.at(-1), 'Sure, stopping now.', 'the Chief\'s answer to the interruption is said');
  p.Voice.hangUp();
});

test("web: a Chief reply is told from the one before by its message's time, not by the ends the page saw: a stream reopened with no `done`, after the owner spoke over the old reply, speaks the new one", async () => {
  const p = page();
  await openChief(p);
  p.say({ message_type: 'committed_transcript', text: 'tell me about my week' });
  await tick();
  p.ctx.chiefTurns.set('c1', '');
  p.Voice.chiefStarted('c1', 'T1');
  p.Voice.chiefDraft('c1', 'Your next meeting is at nine with Anna. Then lunch. And more', 'T1');
  await tick();
  p.say({ message_type: 'partial_transcript', text: 'stop talking' });
  p.say({ message_type: 'committed_transcript', text: 'stop talking' });
  await tick();
  // The reply ended at botdot before the message reached it: the page follows the new reply, and the old stream
  // is closed with no `done` (followChief, chief.js).
  p.Voice.chiefStarted('c1', 'T2');
  p.Voice.chiefDraft('c1', 'Sure, stopping now. Anything else', 'T2');
  await tick();
  assert.equal(p.log.spoken.at(-1), 'Sure, stopping now.', 'the answer to the owner\'s words is said');
  p.Voice.chiefEnded('c1', { role: 'chief', text: 'Sure, stopping now. Anything else?' }, 'T2');
  await tick();
  assert.equal(p.log.spoken.at(-1), 'Anything else?');
  p.Voice.hangUp();
});

test("web: a new Chief reply that follows one whose `done` was missed has a planner of its own, with no interruption either", async () => {
  const q = page();
  await openChief(q);
  q.say({ message_type: 'committed_transcript', text: 'hello' });
  await tick();
  q.ctx.chiefTurns.set('c1', '');
  q.Voice.chiefStarted('c1', 'T1');
  q.Voice.chiefDraft('c1', 'The first reply. Said in part', 'T1');
  await tick();
  q.Voice.chiefStarted('c1', 'T2'); // no `done` of T1 reached the page
  q.Voice.chiefDraft('c1', 'A second reply. And more', 'T2');
  await tick();
  assert.deepEqual(q.log.spoken, ['The first reply.', 'A second reply.']);
  q.Voice.hangUp();
});

test('web: showing another Chief chat, or a new one, hangs up', async () => {
  for (const other of ['c2', null]) {
    const p = page();
    await openChief(p);
    assert.ok(p.ws(), 'a conversation');
    p.ctx.state.chatId = other;
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(p.ws().closed, true, `hung up for ${other}`);
    assert.equal(p.log.stopped, 1, 'the microphone is released');
  }
});

test('web: a conversation begun in a new Chief chat follows the chat that its first words make, and is not hung up by it', async () => {
  const p = page();
  p.ctx.state.chatId = null;
  await openChief(p);
  p.say({ message_type: 'committed_transcript', text: 'hello there' });
  await tick();
  assert.equal(p.ctx.state.chatId, 'c9', 'the chat was made by the first message');
  p.Voice.chiefDraft('c9', 'Hello. How can I help');
  await tick();
  assert.deepEqual(p.log.spoken, ['Hello.']);
  await new Promise((r) => setTimeout(r, 400));
  assert.notEqual(p.ws().closed, true, 'still on');
  p.Voice.hangUp();
});

test('web: a voice conversation with a bot and one with the Chief are never both open', async () => {
  const p = page();
  await open(p);
  p.Voice.attachChief(p.form); // the Chief's chat is shown now
  assert.equal(p.ws().closed, true, 'the bot\'s is hung up');
  p.Voice.hangUp();
});

// ---------- a partial transcript pauses; the committed words stop (#2116) ----------

// A reply of three sentences, the first playing, the second fetched ahead, and a fourth that is still growing (held back).
const REPLY = 'Your next meeting is at nine with Anna. Then lunch with Bob at noon. After that you are free until four. And the last thing';
const speakingReply = async (p, text = REPLY) => {
  await openFake(p);
  p.ctx.state.runs = [run];
  p.Voice.draft(run, text);
  await flush();
};
const blobPlays = (p) => p.log.plays.filter((src) => src === 'blob:x').length;

test('web: a partial transcript that looks like the owner only pauses the voice: nothing is aborted, dropped or lost, and what the reply goes on writing is kept', async (t) => {
  fake(t);
  const p = page({ slow: true });
  await speakingReply(p);
  p.log.fetches[0].resolve();
  await flush();
  assert.equal(blobPlays(p), 1, 'the first sentence plays');
  assert.deepEqual(p.log.fetches.map((f) => f.text), ['Your next meeting is at nine with Anna.', 'Then lunch with Bob at noon.'], 'and the one after it is fetched');
  p.say({ message_type: 'partial_transcript', text: 'hang on a second' });
  assert.equal(p.log.paused, 1, 'the audio is paused');
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [false, false], 'nothing is cancelled');
  p.log.fetches[1].resolve();
  p.Voice.draft(run, `${REPLY}, is at five. Then we are done`);
  await flush();
  assert.equal(blobPlays(p), 1, 'what is ready does not start while the voice is paused');
  assert.equal(p.log.sent.length, 0, 'and a partial is no message');
  p.Voice.hangUp();
});

test('web: a pause that lands while play() is still pending does not count the sentence as said: it plays again when the voice carries on', async (t) => {
  fake(t);
  const p = page();
  p.log.slowPlay = true;
  await speakingReply(p);
  assert.equal(blobPlays(p), 1, 'the first sentence is starting: its play() has not settled');
  p.say({ message_type: 'partial_transcript', text: 'hang on a second' }); // the browser rejects the pending play() with an AbortError
  await flush();
  assert.equal(p.log.paused, 1);
  assert.equal(blobPlays(p), 1, 'the next sentence does not start while paused');
  assert.deepEqual(p.log.spoken, ['Your next meeting is at nine with Anna.', 'Then lunch with Bob at noon.'], 'the voice has not moved on to the third sentence');
  p.log.slowPlay = false;
  p.say({ message_type: 'committed_transcript', text: '' });
  await flush();
  assert.equal(blobPlays(p), 2, 'the same sentence plays again (it was never heard)');
  p.log.audio.onended();
  await flush();
  assert.equal(blobPlays(p), 3, 'and the one after it follows');
  p.Voice.hangUp();
});

test('web: the voice carries on from where it paused when the committed transcript is empty, and what was written meanwhile follows', async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  assert.equal(blobPlays(p), 1);
  p.say({ message_type: 'partial_transcript', text: 'mhm okay' });
  assert.equal(p.log.paused, 1);
  p.Voice.draft(run, `${REPLY}, is at five. Then we are done.`);
  await flush();
  p.say({ message_type: 'committed_transcript', text: '' });
  await flush();
  assert.equal(p.log.plays.at(-1), 'blob:x');
  assert.equal(blobPlays(p), 2, 'the audio plays on (resumed, not started again from nothing: the same piece)');
  assert.equal(p.log.sent.length, 0, 'and nothing was sent');
  p.log.audio.onended();
  await flush();
  assert.equal(blobPlays(p), 3, 'the next sentence follows');
  p.Voice.hangUp();
});

test('web: the voice heard again is no interruption, and a pause it caused ends with it: the voice carries on', async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  p.say({ message_type: 'partial_transcript', text: 'Anna lunch noon' }); // not quite its words: a pause
  p.say({ message_type: 'partial_transcript', text: 'Anna' });
  assert.equal(p.log.paused, 1);
  p.say({ message_type: 'committed_transcript', text: 'your next meeting is at nine with Anna' }); // what it said
  await flush();
  assert.equal(p.log.sent.length, 0, 'the voice heard again is no message');
  assert.equal(blobPlays(p), 2, 'it carries on');
  p.Voice.hangUp();
});

test('web: when no committed transcript comes within 2 s of the last partial one, the voice carries on; more words start the wait again', async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  p.say({ message_type: 'partial_transcript', text: 'ahem' });
  assert.equal(p.log.paused, 1);
  await advance(1500);
  assert.equal(blobPlays(p), 1, 'still paused');
  p.say({ message_type: 'partial_transcript', text: 'ahem what about' }); // the owner goes on speaking
  await advance(1500);
  assert.equal(blobPlays(p), 1, 'the wait began again: still paused 3 s after the first partial');
  await advance(600);
  assert.equal(blobPlays(p), 2, '2 s after the last words it carries on');
  assert.equal(p.log.sent.length, 0);
  p.Voice.hangUp();
});

test('web: a committed transcript of the owner stops the voice for good, drops the rest, and sends what was left unsaid', async (t) => {
  fake(t);
  const p = page({ slow: true });
  await speakingReply(p);
  p.log.fetches[0].resolve();
  await flush();
  p.say({ message_type: 'partial_transcript', text: 'wait wait' });
  assert.equal(p.log.paused, 1);
  p.say({ message_type: 'committed_transcript', text: 'wait, repeat that' });
  await flush();
  assert.deepEqual(p.log.fetches.map((f) => f.signal.aborted), [true, true], 'what was being fetched is cancelled');
  assert.deepEqual(p.log.sent, [['b1', 'wait, repeat that']]);
  // What was playing (heard in part), what waited, and the sentence still growing; not what was said already.
  assert.equal(p.log.unsaid[0], 'Your next meeting is at nine with Anna. Then lunch with Bob at noon. After that you are free until four. And the last thing');
  const before = p.log.spoken.length;
  p.Voice.draft(run, `${REPLY} goes on. And on`);
  await flush();
  assert.equal(p.log.spoken.length, before, 'the rest of the reply is not said');
  await advance(2500);
  assert.equal(blobPlays(p), 1, 'and the voice does not carry on later');
  p.Voice.hangUp();
});

test('web: a sentence whose start a pause cut off is still in what was left unsaid when the owner goes on', async (t) => {
  fake(t);
  const p = page();
  p.log.slowPlay = true;
  await speakingReply(p);
  p.say({ message_type: 'partial_transcript', text: 'wait wait' }); // aborts the pending play()
  await flush();
  p.say({ message_type: 'committed_transcript', text: 'no, stop' });
  await flush();
  assert.match(p.log.unsaid[0], /^Your next meeting is at nine with Anna\. Then lunch/);
  p.Voice.hangUp();
});

test('web: a sentence already said is not in what was left unsaid', async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  p.log.audio.onended(); // the first sentence is said
  await flush();
  p.say({ message_type: 'partial_transcript', text: 'wait wait' });
  p.say({ message_type: 'committed_transcript', text: 'no, stop' });
  await flush();
  assert.equal(p.log.unsaid[0], 'Then lunch with Bob at noon. After that you are free until four. And the last thing');
  p.Voice.hangUp();
});

test('web: the owner speaking with no partial before it still cuts the voice off and says what was left; with nothing said, nothing is sent', async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  p.say({ message_type: 'committed_transcript', text: 'go ahead and stop please' });
  await flush();
  assert.match(p.log.unsaid[0], /^Your next meeting is at nine with Anna\./);
  p.Voice.hangUp();
  const q = page();
  await openFake(q);
  await commit(q, 'what is on today');
  assert.equal(q.log.unsaid[0], '', 'nothing was being said: nothing was cut off');
  q.Voice.hangUp();
});

test("web: a filler is no part of what was left unsaid", async (t) => {
  fake(t);
  const p = page();
  await openFake(p);
  await commit(p, 'what is on today');
  await advance(600);
  assert.equal(fillerPlays(p).length, 1);
  p.say({ message_type: 'committed_transcript', text: 'never mind that please' });
  await flush();
  assert.equal(p.log.unsaid[1], '');
  p.Voice.hangUp();
});

test("web: hanging up while paused stops everything, and the pause's timer does not outlive the conversation", async (t) => {
  fake(t);
  const p = page();
  await speakingReply(p);
  p.say({ message_type: 'partial_transcript', text: 'wait wait' });
  p.Voice.hangUp();
  await advance(3000);
  assert.equal(blobPlays(p), 1, 'nothing carried on');
});

test("web: speaking to the Chief over its voice sends what was left unsaid with the words", async (t) => {
  fake(t);
  const c = page();
  c.Voice.attachChief(c.form);
  await flush();
  c.form.parts['.voice-btn'].onclick();
  await flush();
  c.say({ message_type: 'committed_transcript', text: 'tell me about my week' });
  await flush();
  c.ctx.chiefTurns.set('c1', '');
  c.Voice.chiefDraft('c1', 'Your next meeting is at nine with Anna. Then lunch. And more');
  await flush();
  c.say({ message_type: 'partial_transcript', text: 'stop talking' });
  c.say({ message_type: 'committed_transcript', text: 'stop talking' });
  await flush();
  assert.deepEqual(c.log.sent.map((x) => x[1]), ['tell me about my week', 'stop talking']);
  assert.equal(c.log.unsaid[1], 'Your next meeting is at nine with Anna. Then lunch. And more');
  c.Voice.hangUp();
});
