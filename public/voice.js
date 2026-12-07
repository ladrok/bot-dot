// A voice conversation with a bot, in its chat (ADR 328). The microphone goes to ElevenLabs' realtime speech to text with
// a single-use token botdot mints (the key never reaches this page); what ElevenLabs hears as a finished turn is sent as
// the owner's message, marked `voice: true`; the bot's reply is spoken a sentence at a time as its draft grows (ADR 042),
// through botdot's /api/voice/speak. Speaking over the voice stops it; the bot's run goes on. Loaded after bot-chat.js,
// which calls Voice.attach (the button), Voice.draft and Voice.ended (a followed run). Uses speech-text.js.
const Voice = (() => {
  const STT = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
  const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; // plays nothing: lets the page speak later
  const ECHO_MS = 1500; // a transcript this soon after the voice stopped may be the voice, heard through the microphone
  let info = null; // { key, voice } of GET /api/voice, once read
  let call = null; // the conversation that is open: { botId, bar, ... }

  const available = () => !!(state.features.includes('voice-conversation') && info?.key);
  async function load() {
    if (!state.features.includes('voice-conversation')) { info = null; return null; }
    try { info = await api('/voice'); } catch { info = null; }
    return info;
  }

  const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
  const MIC_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M4 4l16 16"/></svg>';
  const HANG_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  // The button of a bot's chat, by its message box; the bar opens above the box.
  function attach(form, bot) {
    if (call && call.botId !== bot.id) hangUp();
    if (!info) { load().then(() => { if (info && form.isConnected) attach(form, bot); }); return; }
    if (!available() || $('.voice-btn', form)) return;
    const send = $('.send-btn', form);
    send.insertAdjacentHTML('beforebegin', `<button class="voice-btn" type="button" aria-label="${tr('Voice conversation')}" title="${tr('Voice conversation')}">${MIC}</button>`);
    $('.voice-btn', form).onclick = () => (call ? hangUp() : start(form, bot));
    if (call?.botId === bot.id) { call.form = form; $('.voice-btn', form).classList.add('on'); }
  }

  // ---------- speaking ----------

  const player = (() => {
    const audio = new Audio();
    let queue = []; // { text, controller, url: Promise<blob url | null> | null (not fetched yet) }
    let playing = null; // the piece being fetched for playing, or playing
    let generation = 0;
    let said = []; // the last pieces, for telling the voice from the owner: { text, at }
    const listeners = new Set();
    const changed = () => listeners.forEach((fn) => fn());
    const forget = (item) => item.url?.then((u) => u && URL.revokeObjectURL(u));
    // What is fetched is billed by ElevenLabs, so what the owner talks over is aborted (the server ends its request too).
    const abort = (item) => { try { item.controller.abort(); } catch { /* done */ } };
    const fetchAudio = (item, g) => fetch('/api/voice/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1' }, body: JSON.stringify({ text: item.text }), signal: item.controller.signal })
      .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.blob(); })
      .then((blob) => (g === generation ? URL.createObjectURL(blob) : null))
      .catch(() => { if (g === generation && !item.controller.signal.aborted && call && !call.spokeFailed) { call.spokeFailed = true; toast(tr("Couldn't speak the reply. Check the ElevenLabs key in Settings."), true); } return null; });
    // The piece playing and the one after it are fetched, no more: the rest waits, so speech talked over is not paid for.
    function fetchAhead() {
      for (const item of [playing, queue[0]]) if (item && !item.url) item.url = fetchAudio(item, generation);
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
      audio.src = url;
      const done = () => { audio.onended = audio.onerror = null; URL.revokeObjectURL(url); if (g !== generation) return; said.push({ text: item.text, at: Date.now() }); said = said.slice(-2); playing = null; next(); };
      audio.onended = audio.onerror = done;
      audio.play().catch(done);
    }
    return {
      // Played in order; the next piece is fetched while one plays (and no further ahead).
      say(text) { queue.push({ text, controller: new AbortController(), url: null }); next(); },
      // The owner spoke over it (or hung up): what is playing stops, what waits is dropped, and what is being fetched is aborted.
      stop() {
        generation++;
        audio.onended = audio.onerror = null;
        audio.pause();
        for (const item of [playing, ...queue]) if (item) { abort(item); forget(item); }
        queue = [];
        playing = null;
        changed();
      },
      busy: () => !!playing || queue.length > 0,
      // What is being said, with the piece before it and (for a moment after it ended) the last: the words the microphone may hear again.
      saying: () => [...said.filter((s) => Date.now() - s.at < ECHO_MS).map((s) => s.text), playing?.text || ''].join(' '),
      unlock() { audio.src = SILENCE; audio.play().catch(() => {}); },
      listen: (fn) => listeners.add(fn),
      unlisten: (fn) => listeners.delete(fn),
    };
  })();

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
    const q = new URLSearchParams({ model_id: 'scribe_v3_live', audio_format: 'pcm_16000', commit_strategy: 'turn_prediction', vad_silence_threshold_secs: '1.2', ...languageQuery(), token });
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
      // Over the voice: the owner's words are at least 3 letters that the voice is not saying.
      if (text && player.busy() && SpeechText.isInterruption(text, player.saying())) interrupt();
      c.caption = text;
      draw(c);
    } else if (type === 'committed_transcript') {
      const text = String(ev.text || '').trim();
      c.caption = '';
      draw(c);
      if (!text || c.muted) return;
      // The voice heard again, not the owner (and nothing the voice is saying is theirs to answer).
      if (SpeechText.isInterruption(text, player.saying()) === false && (player.busy() || player.saying())) return;
      if (player.busy()) interrupt();
      sendHeard(c, text);
    } else if (['auth_error', 'quota_exceeded', 'invalid_request', 'transcriber_error', 'input_error', 'error'].includes(type)) {
      console.error(`[voice] ${type}: ${ev.error || ev.message || ''}`);
      if (type === 'auth_error' || type === 'quota_exceeded') { toast(tr('ElevenLabs refused the voice conversation. Check the key and the plan in ElevenLabs.'), true); hangUp(); }
    }
  }

  // The reply being said is dropped: what waits stops, and what the runs still write of it is not said (the runs go on).
  function interrupt() {
    player.stop();
    for (const p of call?.planners.values() || []) p.drop();
  }

  async function sendHeard(c, text) {
    try { await globalThis.sendVoiceMessage(c.botId, text); } catch (e) { toast(e.message, true); }
    draw(c);
  }

  // ---------- the bot's runs ----------

  // A run of this bot that is said: not one that was going when the conversation opened, and no job's or watch's.
  const eligible = (c, run) => run && run.botId === c.botId && !c.before.has(run.id) && !run.jobId && (run.trigger || 'manual') === 'manual';
  const plannerOf = (c, id) => { if (!c.planners.has(id)) c.planners.set(id, SpeechText.planner()); return c.planners.get(id); };

  function draftOf(run, text) {
    if (!call || !eligible(call, run)) return;
    for (const piece of plannerOf(call, run.id).draft(text)) player.say(piece);
  }
  async function endedOf(run) {
    const c = call;
    if (!c || !eligible(c, run)) return;
    try { await refresh(); } catch { /* the run as the page has it */ }
    const done = state.runs.find((r) => r.id === run.id);
    const p = plannerOf(c, run.id);
    if (call === c && done?.status === 'success' && done.result) for (const piece of p.end(done.result)) player.say(piece);
    c.planners.delete(run.id);
  }

  // ---------- the bar ----------

  const working = (c) => state.runs.some((r) => r.botId === c.botId && ['running', 'queued'].includes(r.status) && eligible(c, r)) || (typeof queuedIn === 'function' && queuedIn(`bot:${c.botId}`).length > 0);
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

  async function start(form, bot) {
    if (call) return;
    player.unlock(); // inside the tap: the page may speak later
    const c = (call = { botId: bot.id, form, muted: false, caption: '', planners: new Map(), failures: 0, before: new Set(state.runs.filter((r) => r.botId === bot.id && r.status === 'running').map((r) => r.id)) });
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
    try {
      c.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (call !== c) { c.stream.getTracks().forEach((t) => t.stop()); return; }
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
      draw(c);
    }, 300);
    player.listen(c.redraw = () => draw(c));
  }

  function hangUp() {
    const c = call;
    if (!c) return;
    call = null;
    clearInterval(c.tick);
    if (c.redraw) player.unlisten(c.redraw);
    player.stop();
    try { c.ws?.close(); } catch { /* closed */ }
    c.ws = null;
    c.stream?.getTracks().forEach((t) => t.stop());
    c.ctx?.close().catch(() => {});
    c.bar?.remove();
    $('.voice-btn', c.form)?.classList.remove('on');
  }

  return { available, load, attach, draft: draftOf, ended: endedOf, hangUp };
})();
