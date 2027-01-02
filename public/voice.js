// A voice conversation with a bot, in its chat, or with the Chief of Staff, in a Chief chat (ADR 328). The microphone goes
// to ElevenLabs' realtime speech to text with a single-use token botdot mints (the key never reaches this page); what
// ElevenLabs hears as a finished turn is sent as the owner's message, marked `voice: true`; the reply is spoken a sentence
// at a time as its draft grows (ADR 042), through botdot's /api/voice/speak. Words that look like the owner's over the voice
// pause it; their committed words stop it for good and tell the bot what was left unsaid (#2116); the reply goes on. A conversation has a target, the chat it is in: { kind: 'bot', id } or { kind: 'chief' } (a Chief chat: its
// id is read from state.chatId, and the conversation ends when another chat is shown). Loaded after bot-chat.js and
// chief.js: bot-chat.js calls Voice.attach (the button), Voice.started, Voice.line, Voice.draft and Voice.ended (a followed run);
// chief.js calls Voice.attachChief (the button), Voice.chiefStarted, Voice.chiefLine, Voice.chiefDraft and Voice.chiefEnded (the Chief's
// reply on its chat's stream, which has no run: a reply is known by the `at` of its message, which botdot gives, not by
// a count of the ends this page saw). Uses speech-text.js.
// While the reply is awaited the voice says a short filler, made once for the conversation and kept as audio in the page
// (ADR 328, "Fillers"); after a long silence it says what the bot is doing, when the server gave that line a spoken form (the
// working line's `spoken`, ADR 328, "What is said while it works"); each turn logs where its time went.
const Voice = (() => {
  const STT = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
  const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; // plays nothing: lets the page speak later
  const ECHO_MS = 1500; // a transcript this soon after the voice stopped may be the voice, heard through the microphone
  const PAUSE_MS = 2000; // the voice paused for a partial transcript carries on when no more words (nor a committed transcript) come in this long
  const UNSAID_MAX = 3000; // the words of the reply not said, as many as botdot is sent (it keeps fewer)
  const FILLER_AFTER_MS = 600; // the owner's words are sent and no sentence of the reply is ready by now: an acknowledgement
  const STILL_AFTER_MS = 8000; // nothing said for this long while the bot's run goes on: "still on it"
  const STILL_EVERY_MS = 15000; // and not more often than this
  // The silence that ends the owner's turn when the turn model has not (ADR 328, "Turn end"). ElevenLabs' docs: with
  // commit_strategy=turn_prediction the server commits when the model's turn_probability reaches 0.9 or when this silence
  // is reached, so it is only the fallback for a speaker the model is unsure of; it accepts 0.192 to 3.0 seconds (the
  // JavaScript SDK 0.3 to 3.0), and "a short one can cut speakers off when they pause". 0.8 s is a pause a person makes
  // between two clauses less often than the 0.3 to 0.5 s of a breath, and 0.4 s sooner than the 1.2 s it was.
  const TURN_SILENCE_SECS = '0.8';
  let info = null; // { key, voice } of GET /api/voice, once read
  let call = null; // the conversation that is open: { target, chatId (a Chief chat's), bar, ... }

  const available = () => !!(state.features.includes('voice-conversation') && info?.key);
  async function load() {
    if (!state.features.includes('voice-conversation')) { info = null; return null; }
    try { info = await api('/voice'); } catch { info = null; }
    if (call && info?.key) ensureFillers(call); // another voice: the fillers are made again in it
    return info;
  }

  const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
  const MIC_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M4 4l16 16"/></svg>';
  const HANG_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  const isChief = (c) => c.target.kind === 'chief';
  const sameTarget = (c, target) => c.target.kind === target.kind && (target.kind === 'chief' || c.target.id === target.id);
  // The button of a chat's message box (a bot's or a Chief chat's); the bar opens above the box.
  function attachTo(form, target) {
    if (call && !sameTarget(call, target)) hangUp();
    if (!info) { load().then(() => { if (info && form.isConnected) attachTo(form, target); }); return; }
    if (!available() || $('.voice-btn', form)) return;
    const send = $('.send-btn', form);
    send.insertAdjacentHTML('beforebegin', `<button class="voice-btn" type="button" aria-label="${tr('Voice conversation')}" title="${tr('Voice conversation')}">${MIC}</button>`);
    $('.voice-btn', form).onclick = () => (call ? hangUp() : start(form, target));
    if (call && sameTarget(call, target)) { call.form = form; $('.voice-btn', form).classList.add('on'); }
  }
  const attach = (form, bot) => attachTo(form, { kind: 'bot', id: bot.id });
  const attachChief = (form) => attachTo(form, { kind: 'chief' });

  // ---------- speaking ----------

  // The audio of a text, through botdot (the key stays there); a failed request rejects.
  const speech = (text, signal) => fetch('/api/voice/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify({ text }), signal })
    .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.blob(); });

  const player = (() => {
    const audio = new Audio();
    let queue = []; // { text, controller, url: Promise<blob url | null> | null (not fetched yet) }
    let playing = null; // the piece being fetched for playing, or playing
    let paused = false; // a partial transcript looks like the owner: what plays is paused, the rest is kept and fetched
    let held = null; // the piece that was ready to start while paused
    let live = false; // the audio element has the piece that is playing (it can be paused and carried on)
    let pauses = 0; // how many times the voice was paused: a play() the browser aborted for one of them is not the end of its piece
    let replay = null; // plays the piece that is live again (the pause cut off its start, or it was paused)
    let generation = 0;
    let said = []; // the last pieces, for telling the voice from the owner: { text, at }
    const listeners = new Set();
    const changed = () => listeners.forEach((fn) => fn());
    let lastEnd = Date.now(); // when the voice last stopped
    const forget = (item) => { if (!item.keep) item.url?.then((u) => u && URL.revokeObjectURL(u)); }; // a filler's audio is kept for the next time
    // What is fetched is billed by ElevenLabs, so what the owner talks over is aborted (the server ends its request too).
    const abort = (item) => { try { item.controller.abort(); } catch { /* done */ } };
    const fetchAudio = (item, g) => speech(item.text, item.controller.signal)
      .then((blob) => { if (g !== generation) return null; item.marks?.fetched?.(); return URL.createObjectURL(blob); })
      .catch(() => { if (g === generation && !item.controller.signal.aborted && call && !call.spokeFailed) { call.spokeFailed = true; toast(tr("Couldn't speak the reply. Check the ElevenLabs key in Settings."), true); } return null; });
    // The piece playing and the one after it are fetched, no more: the rest waits, so speech talked over is not paid for.
    function fetchAhead() {
      for (const item of [playing, queue[0]]) if (item && !item.url) item.url = fetchAudio(item, generation);
    }
    // Starts a piece whose audio is ready: not while paused (it starts when the voice carries on).
    function start(item, url, g) {
      if (paused) { held = () => start(item, url, g); changed(); return; }
      audio.src = url;
      live = true;
      const done = () => { live = false; audio.onended = audio.onerror = null; if (!item.keep) URL.revokeObjectURL(url); if (g !== generation) return; lastEnd = Date.now(); said.push({ text: item.text, at: lastEnd }); said = said.slice(-2); playing = null; next(); };
      audio.onended = audio.onerror = done;
      // A pause that lands before play() settles makes the browser reject it with an AbortError: the piece has not been
      // heard, so it is not over; resume() plays it again.
      replay = () => {
        const at = pauses;
        audio.play().then(() => item.marks?.playing?.(), (e) => { if (e?.name === 'AbortError' && pauses !== at && g === generation) return; done(); });
      };
      replay();
    }
    async function next() {
      if (playing || !queue.length) { fetchAhead(); changed(); return; }
      const item = (playing = queue.shift());
      const g = generation;
      fetchAhead();
      changed();
      const url = await item.url;
      if (g !== generation) return;
      if (!url) { playing = null; next(); return; }
      start(item, url, g);
    }
    return {
      // Played in order; the next piece is fetched while one plays (and no further ahead).
      say(text, marks) { queue.push({ text, controller: new AbortController(), url: null, marks }); next(); },
      // A filler: its audio was made before and is kept, so it plays at once. It goes through the same queue, so stop()
      // and saying() cover it as they cover the reply, and what the reply says next follows it straight after.
      filler(text, url) { queue.push({ text, controller: new AbortController(), url: Promise.resolve(url), keep: true, filler: true }); next(); },
      // The owner spoke over it (or hung up): what is playing stops, what waits is dropped, and what is being fetched is aborted.
      // A partial transcript that looks like the owner: the audio is paused, and the queue, what is being fetched and what the
      // reply still writes are kept. resume() carries on from where it paused; stop() is the end of what waited.
      pause() {
        if (paused) return;
        paused = true;
        pauses++;
        if (live) audio.pause();
        changed();
      },
      resume() {
        if (!paused) return;
        paused = false;
        const go = held;
        held = null;
        if (go) go();
        else if (live) replay();
        else next();
        changed();
      },
      paused: () => paused,
      stop() {
        generation++;
        paused = false;
        held = null;
        live = false;
        audio.onended = audio.onerror = null;
        audio.pause();
        lastEnd = Date.now();
        for (const item of [playing, ...queue]) if (item) { abort(item); forget(item); }
        queue = [];
        playing = null;
        changed();
      },
      busy: () => !!playing || queue.length > 0,
      // The words of the reply the voice has not said (what plays, what waits); a filler is no part of it.
      unsaid: () => [playing, ...queue].filter((item) => item && !item.filler).map((item) => item.text),
      // How long the voice has been silent (0 while it speaks).
      silentFor: () => (playing || queue.length ? 0 : Date.now() - lastEnd),
      // What is being said, with the piece before it and (for a moment after it ended) the last: the words the microphone may hear again.
      saying: () => [...said.filter((s) => Date.now() - s.at < ECHO_MS).map((s) => s.text), playing?.text || ''].join(' '),
      unlock() { audio.src = SILENCE; audio.play().catch(() => {}); },
      listen: (fn) => listeners.add(fn),
      unlisten: (fn) => listeners.delete(fn),
    };
  })();

  // ---------- fillers and the turn's timings ----------

  // The few lines the voice says while the bot gets going, in the interface's language (made once for the conversation).
  const fillerTexts = () => ({
    ack: [tr('Mhm.'), tr('Okay, let me see.'), tr('One moment.'), tr('Let me check.')],
    still: [tr('Still on it.'), tr('Still working on it.')],
  });
  const fillerKey = () => `${info?.voice?.id || ''}|${I18n.language || 'en'}`;

  // Made through the same /api/voice/speak as the reply, once for the conversation and again only when the voice (or the
  // language) is not the one they were made in. A filler that could not be made is left out: it is never an error.
  function ensureFillers(c) {
    const key = fillerKey();
    if (c.fillersKey === key) return;
    c.fillersKey = key;
    c.fillerAbort?.abort();
    for (const f of [...(c.fillers?.ack || []), ...(c.fillers?.still || [])]) URL.revokeObjectURL(f.url);
    releaseLines(c);
    const made = (c.fillers = { ack: [], still: [] });
    const abort = (c.fillerAbort = new AbortController());
    for (const [kind, texts] of Object.entries(fillerTexts())) {
      for (const text of texts) {
        speech(text, abort.signal).then((blob) => { if (call === c && c.fillers === made) made[kind].push({ text, url: URL.createObjectURL(blob) }); }).catch(() => {});
      }
    }
  }
  // One of the kind, at random and never the one before it; null when none is made yet.
  function pickFiller(c, kind) {
    const all = c.fillers?.[kind] || [];
    const others = all.filter((f) => f.text !== c.lastFiller?.[kind]);
    const list = others.length ? others : all;
    if (!list.length) return null;
    const f = list[Math.floor(Math.random() * list.length)];
    (c.lastFiller ||= {})[kind] = f.text;
    return f;
  }
  // The owner's words went, and by now no sentence of the reply is ready or on its way: say "Mhm." The reply wins: a
  // sentence that is ready first means no filler; the owner starting to speak again means none either.
  function acknowledge(c, turn) {
    if (call !== c || c.turn !== turn || turn.marks.sentence != null || player.busy() || c.caption) return;
    const f = pickFiller(c, 'ack');
    if (f) player.filler(f.text, f.url);
  }
  // Called often: while the bot's run goes on and nothing was said for a while, what it is doing now if that was not said yet
  // (its working line, in its spoken form), else "still on it"; not more often than every STILL_EVERY_MS and never while
  // the owner is speaking (a partial transcript is coming in). The line is the latest of the turn's run; one with a name in
  // it has no spoken form (the server leaves it out) and is "still on it"; once the reply's first sentence is ready no line is said.
  function stillOnIt(c) {
    const turn = c.turn;
    if (!turn || c.caption || player.busy() || !working(c)) return;
    const now = Date.now();
    if (Math.min(now - turn.at, player.silentFor()) < STILL_AFTER_MS || now - (c.lastStill ?? -Infinity) < STILL_EVERY_MS) return;
    const line = turn.line?.spoken;
    if (line && turn.marks.sentence == null && !turn.said?.has(line)) { sayLine(c, turn, line, now); return; }
    const f = pickFiller(c, 'still');
    if (!f) return;
    c.lastStill = now;
    player.filler(f.text, f.url);
  }
  // Is it still the moment to say something of the bot's work (the reply, the owner or the end of the run may have come)?
  const stillWorking = (c, turn) => call === c && c.turn === turn && turn.marks.sentence == null && !player.busy() && !c.caption && working(c);
  // The line's audio is made the first time it is needed and kept for the conversation, as the fillers are (a repeated phrase
  // is free). It is said once a turn; if it can't be made, "still on it" is.
  function sayLine(c, turn, text, now) {
    (turn.said ||= new Set()).add(text);
    c.lastStill = now;
    const lines = (c.lines ||= new Map()); // spoken text -> Promise of its audio's URL
    if (!lines.has(text)) {
      const made = speech(text, c.fillerAbort?.signal).then((blob) => URL.createObjectURL(blob));
      lines.set(text, made);
      made.catch(() => { if (lines.get(text) === made) lines.delete(text); });
    }
    lines.get(text).then((url) => { if (stillWorking(c, turn)) player.filler(text, url); }, () => {
      const f = stillWorking(c, turn) && pickFiller(c, 'still');
      if (f) player.filler(f.text, f.url);
    });
  }
  const releaseLines = (c) => { for (const made of c.lines?.values() || []) made.then((u) => URL.revokeObjectURL(u), () => {}); c.lines = null; };

  // Where a turn's time goes, from the committed transcript (turn.at): one console line a turn.
  const LABELS = [['sent', 'sent'], ['run', 'run'], ['text', 'first text'], ['sentence', 'first sentence'], ['fetched', 'audio fetched'], ['playing', 'playing']];
  function mark(turn, name) {
    if (!turn || turn.marks[name] != null) return;
    turn.marks[name] = Date.now() - turn.at;
    if (name === 'playing') report(turn);
  }
  function report(turn) {
    if (!turn || turn.reported) return;
    turn.reported = true;
    console.log(`[voice] turn: ${LABELS.map(([k, label]) => (turn.marks[k] == null ? `${label} none` : `${label} +${turn.marks[k]}ms`)).join(', ')}`);
  }
  // The turn a run's news belongs to: the owner's latest, whose run is the first one that starts after their words. A run
  // the bot already had then (it was still writing when they spoke over it, or the chat was drawn again and follows it
  // once more) is not it: that run's words are the old reply's, and the owner's message runs as a new one.
  function turnOf(c, run) {
    const t = c.turn;
    if (!t || t.before.has(run.id) || (t.runId && t.runId !== run.id)) return null;
    if (!t.runId) { t.runId = run.id; mark(t, 'run'); }
    return t;
  }
  // A piece of the reply to say. The first of a turn's reply is timed.
  function speak(c, run, piece) {
    const turn = turnOf(c, run);
    if (turn && turn.marks.sentence == null) {
      mark(turn, 'sentence');
      player.say(piece, { fetched: () => mark(turn, 'fetched'), playing: () => mark(turn, 'playing') });
    } else player.say(piece);
  }

  // ---------- what is heard ----------

  const base64 = (buffer) => {
    const bytes = new Uint8Array(buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return btoa(s);
  };
  // A hint of the language, from the interface's: it speaks the account's language first and English too.
  function languageQuery() {
    const lang = String(I18n.language || 'en').split('-')[0];
    return lang === 'en' ? {} : { language_code: lang, secondary_languages: 'en' };
  }

  async function openSocket(c) {
    const { token } = await api('/voice/token', { method: 'POST' });
    if (call !== c) return;
    const q = new URLSearchParams({ model_id: 'scribe_v3_live', audio_format: 'pcm_16000', commit_strategy: 'turn_prediction', vad_silence_threshold_secs: TURN_SILENCE_SECS, ...languageQuery(), token });
    const ws = new WebSocket(`${STT}?${q}`);
    c.ws = ws;
    ws.onopen = () => { c.failures = 0; };
    ws.onmessage = (msg) => { try { heard(c, JSON.parse(msg.data)); } catch { /* not ours */ } };
    ws.onclose = () => { if (call === c && c.ws === ws) reconnect(c); };
  }
  // A connection that ended is opened again with a new token (one is used up by one connection), a few times.
  function reconnect(c) {
    c.ws = null;
    if (++c.failures > 3) { toast(tr('The voice conversation ended: botdot lost the connection to ElevenLabs.'), true); hangUp(); return; }
    setTimeout(() => { if (call === c) openSocket(c).catch(() => reconnect(c)); }, 1000 * c.failures);
  }

  function heard(c, ev) {
    const type = ev.message_type;
    if (type === 'partial_transcript') {
      const text = String(ev.text || '').trim();
      // Over the voice: the owner's words are at least 3 letters that the voice is not saying. That only pauses it: a cough,
      // a "mhm" or a voice in the room is no reason to lose the rest of the reply. It is stopped when the committed words are
      // the owner's, and carries on when they are not or none come (pausedFor).
      if (text && player.busy() && SpeechText.isInterruption(text, player.saying())) pauseFor(c);
      c.caption = text;
      draw(c);
    } else if (type === 'committed_transcript') {
      const text = String(ev.text || '').trim();
      c.caption = '';
      draw(c);
      if (!text || c.muted) { carryOn(c); return; }
      // The voice heard again, not the owner (and nothing the voice is saying is theirs to answer).
      if (SpeechText.isInterruption(text, player.saying()) === false && (player.busy() || player.saying())) { carryOn(c); return; }
      if (!player.busy()) carryOn(c); // nothing is left to say (a pause is over with it)
      sendHeard(c, text, player.busy() ? interrupt() : '');
    } else if (['auth_error', 'quota_exceeded', 'invalid_request', 'transcriber_error', 'input_error', 'error'].includes(type)) {
      console.error(`[voice] ${type}: ${ev.error || ev.message || ''}`);
      if (type === 'auth_error' || type === 'quota_exceeded') { toast(tr('ElevenLabs refused the voice conversation. Check the key and the plan in ElevenLabs.'), true); hangUp(); }
    }
  }

  // The voice pauses for words that look like the owner's, and carries on where it paused when no more come for PAUSE_MS
  // (each partial transcript that still looks like them starts the wait again: someone speaking a while is not talked over).
  function pauseFor(c) {
    player.pause();
    clearTimeout(c.pauseTimer);
    c.pauseTimer = setTimeout(() => carryOn(c), PAUSE_MS);
  }
  // What was heard was not the owner's words (nothing, the voice heard again, or the microphone is muted), or none came: the voice carries on.
  function carryOn(c) {
    clearTimeout(c.pauseTimer);
    c.pauseTimer = null;
    if (call === c) player.resume();
  }

  // The owner's words cut the voice off: what waits stops, and what the runs still write of the reply is not said (the runs go
  // on). Returns the words of the reply that were not said, for the bot: what was playing (the owner heard part of it) and what
  // waited, and what the planners held back; the words the runs write after it are not known yet.
  function interrupt() {
    const c = call;
    if (!c) return '';
    clearTimeout(c.pauseTimer);
    c.pauseTimer = null;
    const planners = [...c.planners.values()];
    const unsaid = [...player.unsaid(), ...planners.map((p) => p.held())].filter(Boolean).join(' ').slice(0, UNSAID_MAX);
    player.stop();
    for (const p of planners) p.drop();
    return unsaid;
  }

  // `unsaid`: the words of the reply the owner's words cut off, which botdot tells the bot (docs/api.md, `unsaid`).
  async function sendHeard(c, text, unsaid = '') {
    report(c.turn);
    clearTimeout(c.turn?.timer);
    const turn = (c.turn = { at: Date.now(), marks: {}, runId: null, before: new Set(replyIds(c)) });
    ensureFillers(c); // a no-op unless the voice changed
    turn.timer = setTimeout(() => acknowledge(c, turn), FILLER_AFTER_MS);
    c.sending = true; // a Chief chat that is new has no id until the message is sent
    try {
      await (isChief(c) ? globalThis.sendVoiceMessageToChief(text, unsaid) : globalThis.sendVoiceMessage(c.target.id, text, unsaid));
      mark(turn, 'sent');
    } catch (e) { clearTimeout(turn.timer); if (c.turn === turn) c.turn = null; toast(e.message, true); }
    c.sending = false;
    if (call === c && isChief(c) && c.chatId == null) c.chatId = state.chatId || null;
    draw(c);
  }

  // ---------- the replies ----------

  // The replies the chat has now, to be left out of a turn: a bot's runs; the Chief's reply that is going on, if one is.
  // (The Chief has no run: a reply is known by its message's `at`, which the page gets from botdot with the stream it
  // follows. A count of the ends this page saw would not do: a stream closed or reconnected misses its `done`, and the
  // next reply would take the old one's number.)
  const replyAt = new Map(); // chat id -> the `at` of the reply the page follows there, as chiefStarted last gave it
  const chiefReply = (c, at) => ({ id: `chief:${at ?? replyAt.get(c.chatId) ?? ''}`, chief: true });
  const chiefReplying = (c) => c.chatId != null && typeof chiefTurns === 'object' && chiefTurns.has(c.chatId);
  const replyIds = (c, running = false) => (isChief(c)
    ? (chiefReplying(c) ? [chiefReply(c).id] : [])
    : state.runs.filter((r) => r.botId === c.target.id && (!running || r.status === 'running')).map((r) => r.id));

  // A reply that is said: not one that was going when the conversation opened. A bot's: no job's or watch's run.
  const eligible = (c, run) => !!run && !c.before.has(run.id)
    && (isChief(c) ? run.chief === true : run.botId === c.target.id && !run.jobId && (run.trigger || 'manual') === 'manual');
  const plannerOf = (c, id) => { if (!c.planners.has(id)) c.planners.set(id, SpeechText.planner()); return c.planners.get(id); };

  // A followed run of the bot has started (bot-chat.js): the turn's run, when it is the first since the owner's words.
  function startedOf(run) {
    if (call && eligible(call, run)) turnOf(call, run);
  }
  function draftOf(run, text) {
    if (!call || !eligible(call, run)) return;
    if (text) mark(turnOf(call, run), 'text');
    for (const piece of plannerOf(call, run.id).draft(text)) speak(call, run, piece);
  }
  // The latest working line of the turn's run, and how a voice says it (null: it is not one of the server's fixed phrases).
  function lineOf(run, text, spoken) {
    if (!call || !eligible(call, run)) return;
    const turn = turnOf(call, run);
    if (turn) turn.line = text ? { text, spoken: typeof spoken === 'string' && spoken.trim() ? spoken.trim() : null } : null;
  }
  async function endedOf(run) {
    const c = call;
    if (!c || !eligible(c, run)) return;
    try { await refresh(); } catch { /* the run as the page has it */ }
    const done = state.runs.find((r) => r.id === run.id);
    finish(c, run, done?.status === 'success' ? done.result : '');
  }
  // The reply is over: what remains of it is said (`reply` is its whole text, '' when it failed or said nothing).
  function finish(c, run, reply) {
    const p = plannerOf(c, run.id);
    if (call === c && reply) for (const piece of p.end(reply)) speak(c, run, piece);
    c.planners.delete(run.id);
    if (c.turn?.runId === run.id && c.turn.marks.sentence == null) report(c.turn); // the reply ended without a word to say
  }

  // The Chief's reply, from its chat's stream (chief.js followChief). It is the reply of the chat the conversation is in:
  // a new chat has no id until the owner's first words are sent, and takes the one the page shows then.
  function inChief(chatId) {
    const c = call;
    if (!c || !isChief(c)) return null;
    if (c.chatId == null && chatId === state.chatId) c.chatId = chatId;
    return c.chatId === chatId ? c : null;
  }
  // `at`: the reply's message's, from botdot. A reply that follows one whose end this page did not see is another one:
  // the old one's planner goes, and the new one's words are not mixed into it.
  function chiefStarted(chatId, at) {
    const before = replyAt.get(chatId);
    if (at != null) replyAt.set(chatId, at);
    const c = inChief(chatId);
    if (!c) return;
    if (at != null && before != null && before !== at) c.planners.delete(chiefReply(c, before).id);
    if (eligible(c, chiefReply(c, at))) turnOf(c, chiefReply(c, at));
  }
  function chiefLine(chatId, text, spoken, at) {
    const c = inChief(chatId);
    if (c) lineOf(chiefReply(c, at), text, spoken);
  }
  function chiefDraft(chatId, text, at) {
    const c = inChief(chatId);
    if (c) draftOf(chiefReply(c, at), text);
  }
  // `message` is the reply as the chat has it (the stream's `done`): null or with an error, when none came.
  function chiefEnded(chatId, message, at) {
    const c = inChief(chatId);
    const run = c && chiefReply(c, at);
    if (replyAt.get(chatId) === (at ?? replyAt.get(chatId))) replyAt.delete(chatId); // none goes on now
    if (run && eligible(c, run)) finish(c, run, message && !message.error ? String(message.text || '') : '');
  }

  // ---------- the bar ----------

  const working = (c) => (isChief(c)
    ? chiefReplying(c) && eligible(c, chiefReply(c))
    : state.runs.some((r) => r.botId === c.target.id && ['running', 'queued'].includes(r.status) && eligible(c, r)))
    || (typeof queuedIn === 'function' && queuedIn(isChief(c) ? `chief:${c.chatId}` : `bot:${c.target.id}`).length > 0);
  function draw(c) {
    if (!c.bar?.isConnected) return;
    const mode = player.busy() ? 'speaking' : working(c) ? 'thinking' : 'listening';
    c.bar.dataset.mode = mode;
    $('.voice-mode', c.bar).textContent = c.muted ? tr('Muted') : mode === 'speaking' ? tr('Speaking') : mode === 'thinking' ? tr('Working') : tr('Listening');
    $('.voice-caption', c.bar).textContent = c.caption || '';
    const mute = $('.voice-mute', c.bar);
    mute.innerHTML = c.muted ? MIC_OFF : MIC;
    mute.setAttribute('aria-pressed', String(!!c.muted));
    mute.setAttribute('aria-label', c.muted ? tr('Unmute') : tr('Mute'));
    mute.title = mute.getAttribute('aria-label');
  }

  // ---------- start and hang up ----------

  async function start(form, target) {
    if (call) return;
    player.unlock(); // inside the tap: the page may speak later
    if (!await AiNotice.ask()) return toast(AiNotice.refused(), true); // before the microphone opens (ai-notice.js)
    if (call) return;
    const c = (call = { target, chatId: target.kind === 'chief' ? state.chatId || null : null, form, muted: false, caption: '', planners: new Map(), failures: 0, before: new Set() });
    c.before = new Set(replyIds(c, true));
    c.bar = document.createElement('div');
    c.bar.className = 'voice-bar';
    c.bar.setAttribute('role', 'status');
    c.bar.innerHTML = `<span class="voice-mode"></span><span class="voice-caption grow"></span>
      <button type="button" class="icon-btn voice-mute">${MIC}</button>
      <button type="button" class="icon-btn voice-end" aria-label="${tr('Hang up')}" title="${tr('Hang up')}">${HANG_UP}</button>`;
    $('.composer-box', form).before(c.bar);
    $('.voice-btn', form)?.classList.add('on');
    $('.voice-mute', c.bar).onclick = () => { c.muted = !c.muted; c.stream?.getAudioTracks().forEach((t) => { t.enabled = !c.muted; }); if (c.muted) c.caption = ''; draw(c); };
    $('.voice-end', c.bar).onclick = hangUp;
    draw(c);
    // A window whose browser engine grants the page no microphone (the desktop app's before it was allowed one) has no
    // `navigator.mediaDevices`: say so, not the TypeError.
    if (!navigator.mediaDevices?.getUserMedia) {
      toast(tr("This window can't use the microphone."), true);
      hangUp();
      return;
    }
    try {
      c.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (call !== c) { c.stream.getTracks().forEach((t) => t.stop()); return; }
      ensureFillers(c); // the owner's first turn is seconds away: the fillers are ready by then
      c.ctx = new AudioContext();
      await c.ctx.audioWorklet.addModule('/voice-worklet.js');
      if (call !== c) return;
      const node = new AudioWorkletNode(c.ctx, 'voice-pcm');
      node.port.onmessage = (m) => {
        if (c.ws?.readyState !== WebSocket.OPEN) return;
        c.ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: base64(m.data), commit: false, sample_rate: 16000 }));
      };
      c.ctx.createMediaStreamSource(c.stream).connect(node);
      await c.ctx.resume();
      await openSocket(c);
    } catch (e) {
      if (call !== c) return;
      toast(e?.name === 'NotAllowedError' || e?.name === 'NotFoundError' ? tr("Can't use the microphone. Allow it for this page in the browser.") : e?.message || tr("Couldn't start the voice conversation."), true);
      hangUp();
      return;
    }
    c.tick = setInterval(() => {
      // Gone from the screen (another view, another chat): the microphone is not kept open.
      if (!c.form.isConnected || !c.bar.isConnected || c.bar.offsetParent === null) { hangUp(); return; }
      // Another Chief chat shown (or a new one): the Chief's own message box stays where it is, so this is how leaving is seen.
      if (isChief(c) && !c.sending && c.chatId !== (state.chatId || null)) { hangUp(); return; }
      stillOnIt(c);
      draw(c);
    }, 300);
    player.listen(c.redraw = () => draw(c));
  }

  function hangUp() {
    const c = call;
    if (!c) return;
    call = null;
    clearInterval(c.tick);
    clearTimeout(c.pauseTimer);
    clearTimeout(c.turn?.timer);
    report(c.turn);
    c.fillerAbort?.abort();
    for (const f of [...(c.fillers?.ack || []), ...(c.fillers?.still || [])]) URL.revokeObjectURL(f.url);
    releaseLines(c);
    if (c.redraw) player.unlisten(c.redraw);
    player.stop();
    try { c.ws?.close(); } catch { /* closed */ }
    c.ws = null;
    c.stream?.getTracks().forEach((t) => t.stop());
    c.ctx?.close().catch(() => {});
    c.bar?.remove();
    $('.voice-btn', c.form)?.classList.remove('on');
  }

  return { available, load, attach, attachChief, started: startedOf, line: lineOf, draft: draftOf, ended: endedOf, chiefStarted, chiefLine, chiefDraft, chiefEnded, hangUp, fillerTexts };
})();
