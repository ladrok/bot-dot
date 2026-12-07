# ADR-328: The owner talks to a bot by voice on the web page, through their own ElevenLabs key

- **Status:** Accepted
- **Owning task:** [#2091](https://github.com/ladrok/bot-dot/issues/2091)

## Context

[Milestone 2's research](../archive/product/milestone2-research.md) set voice input aside ("not picked: each adds controls, against the owner's minimal-UI rule"). The owner now wants to talk to one of their bots, hands-free and back and forth, from that bot's chat. The trial [#2087](https://github.com/ladrok/bot-dot/issues/2087) ([findings](../research/2026-12-07-a-bot-process-kept-alive-for-voice.md)) found that a fresh run of a bot starts fast enough for a spoken exchange, so no process has to be kept alive: a spoken message can be an ordinary run. What changes since Milestone 2 is the owner's wish, and that the cost in controls is one button, shown only to an owner who saved a key, and a bar that appears only during a conversation.

## Decision

- **A "voice conversation"** (`CONTEXT.md`) is a bot's chat in which the owner speaks and the bot's reply is read aloud. It is the web page's, in a bot's own chat only. Android, iOS, the Chief of Staff and groups come later; the Android app has its own follow-up issue.
- **The owner's own ElevenLabs key.** Saved in Settings next to the Anthropic key's pattern: `lib/voice-key.js` keeps it in `data/voice-key.json`, encrypted with the Vault's key, answers only its last four and never logs it. Without a key the page offers no voice button. `GET/PUT/DELETE /api/voice[/key]`, `GET/PUT /api/voice/voices`, `POST /api/voice/token`, `POST /api/voice/speak` (docs/api.md), the owner's alone; `features` lists `voice-conversation`. A key is checked when it is saved with the list of voices (one voice): a key made for speech only may lack `user_read`, but the voices are what a conversation needs.
- **Hearing: the page talks to ElevenLabs, with a single-use token.** botdot mints it (`POST /v1/single-use-token/realtime_scribe`, valid 15 minutes, used up by one connection) and the page streams the microphone (16 kHz PCM from an `AudioWorklet`, with echo cancellation, noise suppression and automatic gain) to `wss://api.elevenlabs.io/v1/speech-to-text/realtime`, model `scribe_v3_live`, `commit_strategy=turn_prediction`: the server ends a turn when the model judges the speaker finished, not at the first pause, with a 1.2 s silence as the limit. The interface's language is the language hint (`language_code`, with English as the second). The page's `connect-src` gains `wss://api.elevenlabs.io` and nothing else. The key never reaches the page.
- **The bot: an ordinary run.** The heard words are sent with `POST /api/bots/:id/run` as the owner's message, with one more field, `voice: true`. The message is the owner's own words in the chat, and queues, is steered, stopped and kept as any message. The run's prompt (not the message) gets one added instruction: answer in a few short spoken sentences, without lists, tables, links or code, unless asked for detail.
- **Speaking: botdot proxies ElevenLabs.** The page speaks each sentence of the reply draft ([ADR 042](042-a-reply-is-sent-as-it-is-written-on-the-streams-that-follow-it.md)) as soon as it is complete, then what remains of the reply at the run's end. A sentence is `POST /api/voice/speak`, which streams ElevenLabs' `POST /v1/text-to-speech/{voice_id}/stream` (`eleven_v4_turbo`, Eleven v4 Turbo, 90+ languages with Polish, mp3 44.1 kHz 64 kbit/s) through; the key stays on the server and the text is limited to 600 characters. The voice is the owner's pick from their account's voices, else the first premade voice of the list. The first piece is short (at most 90 characters, cut at a clause), later ones up to 220; only the next is fetched while one plays. `public/speech-text.js` makes the text speakable (no code, Markdown, links' addresses, tables, `ui` fences or `[[choices:…]]` markers) and splits it into sentences (abbreviations, decimals, Polish).
- **Interrupting.** A partial transcript with at least 3 letters that are not words of what is being said stops the audio and drops the rest of that message; the run goes on. Every request for speech that is still going is aborted (also on hang-up), and botdot ends its request to ElevenLabs with it, so what is talked over is not made or paid for. A transcript that is only the voice heard again is not the owner's message.
- **Tests use a stand-in** for ElevenLabs (`BOT_DOT_ELEVENLABS_API_URL`, used only in tests, as `BOT_DOT_ANTHROPIC_API_URL` is).

## Alternatives

- **An ElevenLabs agent as the voice, with one tool that hands the request on** (the ticket's fallback). Rejected: it puts a second model with its own prompt between the owner and the bot, and a bot's chat, memory and Stop would not be the same thing.
- **The browser's own speech recognition and `speechSynthesis`.** Rejected: uneven across browsers, no Polish voice on many, and no streaming of the bot's reply sentence by sentence with a quality voice.
- **Streaming the microphone through botdot.** Rejected: an extra hop for every audio chunk, and botdot would need a WebSocket route. The token keeps the key on the server without it.
- **Playing the speech from ElevenLabs directly with a token** (`tts_websocket`). Rejected for the first slice: a proxied request per sentence is simple to test and keeps the key out of the page, and its delay is small next to the reply's.
- **A process kept alive for the bot** ([#2087](https://github.com/ladrok/bot-dot/issues/2087)). Not now: it saves about 0.6 s a turn and costs a process per bot; it can follow.

## Consequences

- What the owner says goes to ElevenLabs, and what the bot says goes to ElevenLabs, under the owner's key and plan. botdot stores no audio.
- The owner's plan pays for it, which is why the key is theirs and no usage is shown in botdot (rule 5).
- The voice has no echo handling beyond the browser's: speaking over the bot is told from the bot's own voice by the words it is saying.
- A message steered into a run that was not asked to speak is read aloud without the short-sentences instruction; the page still speaks it.
- The real service and a real microphone were not tried in this change; the tests use the stand-in.
