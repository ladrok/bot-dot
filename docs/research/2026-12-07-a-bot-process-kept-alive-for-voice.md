# A bot's process kept alive for a voice conversation

Findings of the trial ticket [#2087](https://github.com/ladrok/bot-dot/issues/2087). Written 2026-12-07. The scripts and the raw results are in [voice-warm-process-trial/](voice-warm-process-trial/README.md).

**Status: run, on one Mac, with the Claude sign-in that was there.** Claude Code 2.1.337, macOS 27.0 on an Apple M5, Node 26.13. About 160 messages were sent to the model in all: 115 for the timing matrix and 46 for the smoke tests, the functional checks and their reruns (the ticket's "about 150" is slightly exceeded; the helper model's 30-second pause case was left out to keep it close). No sign-in refusal and no rate limit stopped anything. **The numbers are indicative, not a measurement of a botdot machine:** there was no privilege broker, no Docker and no gVisor, and the bots' tool servers were not served by botdot (see [Where the setup differs](#where-the-setup-differs-from-a-real-run)). What was not run is said under [What was not measured](#what-was-not-measured).

## Recommendation

**Go, by the ticket's threshold, as a next step to build a spike and not as a change to adopt.** A warm process (one `claude -p --input-format stream-json` kept open, a user message per turn on its stdin) reached the first **text** piece of small talk in a **median of 0.63 s (90th percentile 0.88 s)** on the model a bot runs on (`claude-opus-5-5` for this sign-in), against the ticket's 2 s. After a 30-second pause it was 0.70 s (p90 1.00 s); after a 5-minute pause 0.54 s (p90 0.83 s, three turns only). Nothing I ran on it that botdot relies on broke: each turn has its own `result` line, the reply draft's partial messages arrive as the reply is written, both steer hooks fire, a turn can be ended while the process stays, and a message written mid-turn behaves in one of three known ways.

Two things to weigh before building on it:

1. **The threshold does not separate the two ways on this machine.** Today's way, a new process per message, already reached the first text in a median of 1.23 s (p90 1.68 s), under 2 s. A warm process saves **about 0.6 s** (half) of the first text and about 0.55 s of the first sentence. If a botdot machine on Linux under gVisor starts a process much slower than this Mac does, the saving is larger; this trial cannot say. Measure the fresh path there first: `node trial.js --only fresh:default:small,warm:default:small` is 21 model turns.
2. **A warm process breaks things botdot's design assumes, which the trial could not test** (ADR 040's "stdin stays closed", a prompt built per run, one process per run record, the 3-runs-at-once rule). They are the decisions listed under [What a product change would have to decide](#what-a-product-change-would-have-to-decide).

## The timing

Milliseconds from the message to each point; median / 90th percentile (nearest rank: the 9th of 10). A fresh process is timed from its start, its prompt on stdin at once, as a bot's run is. A warm process's first turn includes starting it, so it is shown apart and is not in these figures. **Small talk** needs no tool; **one tool** is a lookup through an MCP tool that answers at once. `claude-opus-5-5` is what no `--model` resolved to on this sign-in ("default"); the helper model is `claude-haiku-5-5` (`lib/helper-model.js`). "First text" is the first `content_block_delta` whose delta is text (`phases.firstToken` also counts thinking and a tool's input); "first sentence" is when the text so far holds a sentence end followed by a space or a new line, or its text block ended. For one tool, these are the text after the tool's result (the model wrote a line before its call in 1 of the 42 turns).

### Small talk

| Model | How | n | First text | First sentence | `result` |
| --- | --- | ---: | ---: | ---: | ---: |
| default | **Fresh**, a new process per message | 10 | 1.23 s / 1.68 s | 1.45 s / 2.09 s | 2.32 s / 4.10 s |
| default | **Fresh with `--resume`**, as the Chief of Staff's turns start | 10 | 1.50 s / 1.62 s | 1.68 s / 1.96 s | 2.27 s / 2.85 s |
| default | **Warm**, turns right after each other | 10 | **0.63 s / 0.88 s** | 0.89 s / 1.18 s | 1.37 s / 2.14 s |
| default | **Warm after a 30 s pause** | 10 | **0.70 s / 1.00 s** | 0.87 s / 1.40 s | 1.71 s / 2.32 s |
| default | **Warm after a 5 min pause** | 3 | 0.54 s / 0.83 s | 0.82 s / 0.86 s | 1.48 s / 1.88 s |
| default | The first message to a process started beforehand and ready | 5 | 0.88 s / 1.00 s | 0.94 s / 1.18 s | 1.26 s / 1.66 s |
| helper | Fresh | 10 | 1.58 s / 2.31 s | 1.71 s / 2.34 s | 2.09 s / 2.48 s |
| helper | Warm | 10 | 0.68 s / 0.77 s | 0.87 s / 0.96 s | 0.97 s / 1.03 s |

The first turn of a warm process, which includes starting it, was 1.76 s (default, small talk) and 1.85 s (helper) to the first text, one sample each; the same first turn of the 30-second and 5-minute cases was 1.25 s and 1.04 s. Where the time goes: a fresh process says `init` after a median of 0.28 to 0.50 s; a warm one says it again 6 to 15 ms after each message. The rest, about 0.6 s, is the model's.

### One tool call

| Model | How | n | First text | First sentence | `result` |
| --- | --- | ---: | ---: | ---: | ---: |
| default | Fresh | 10 | 2.65 s / 3.06 s | 2.65 s / 3.06 s | 2.68 s / 3.07 s |
| default | Warm | 10 | 1.77 s / 2.06 s | 1.77 s / 2.06 s | 1.78 s / 2.07 s |
| helper | Fresh | 10 | 2.94 s / 3.22 s | 3.01 s / 3.26 s | 3.02 s / 3.28 s |
| helper | Warm | 10 | 1.64 s / 1.75 s | 1.77 s / 1.89 s | 1.86 s / 1.95 s |

Part of a warm process's gain here is not the start but the session: with the trial's tool servers Claude Code lists the MCP tools as deferred and the model first calls `ToolSearch` to load `lookup_code`. Every fresh turn but one did (two tool calls each); a warm process did it in its first turn only, for the default model (one call in each of the later 10 turns), and not at all for the helper (one call in every turn). Only 1 of the 42 tool turns of the matrix had a line before its tool call, so there is almost no "looking that up" to speak earlier: a bot would have to be told to write one.

The prompt cache is not where the gain is: a fresh process wrote about 5,000 tokens to it every turn (median 4,962 for small talk), a warm one about 100, and a turn whose prompt is cached is quick either way. On this sign-in the cache lives an hour (`ephemeral_1h_input_tokens` in the result lines), so the 5-minute pause cost nothing (a median of 86 tokens written after it, 31,556 read). A sign-in with a 5-minute cache would not be as lucky: a turn whose prompt is not cached writes about 20,000 tokens; the five turns of the matrix that did (the first turn of four cases, and the turn I caused) took 1.10 to 2.31 s to the first text.

Figures that need a caveat:

- `fresh:default:small` turn 4 wrote 20,176 tokens: its prompt was not in the cache because I rewrote the prompt fixture while that case ran. It and turn 0 (also cold, 20,172) are in the 10; they are why its 90th percentile of `result` is 4.10 s. Its first text on those two turns was 1.10 s and 1.20 s.
- The 5-minute case is three turns. The 90th percentile of three or five values is the largest.
- The 5-minute pause case ran at the same time as the main run (its three timed turns fell among its cases), and the 30-minute idle check and the first functional checks ran at the same time as both. At most three Claude Code processes were busy at once, for seconds.
- `costUsd` of the result lines adds up to 7.36 for the matrix (notional on a subscription); most is the default model's turns.

The full tables, with `init`, `firstToken` and the cache figures, come from `node report.js results/*-main.json results/*-pause5m.json`; the raw lines of every turn are in [results/](voice-warm-process-trial/results/).

## What still works on a warm process

Each check has the lines it saw. Haiku, Claude Code 2.1.337, a warm process started as a bot's run is plus `--input-format stream-json` (and `--replay-user-messages` where it says). Times are ms from the message. The scripts are [checks.js](voice-warm-process-trial/checks.js); the raw output is in [results/](voice-warm-process-trial/results/).

### Each turn ends with its own `result`, and the reply draft's lines arrive

Three turns on one process: three `result` lines, all `subtype: "success"`, one session id, each `result` text the turn's reply, and the third turn knew the first two.

```
10 ms    system/init model=claude-haiku-5-5            (turn 2: it says init again at each message)
851 ms   assistant text:"Goodbye, and safe sailing!"
864 ms   result subtype=success is_error=false stop_reason=end_turn num_turns=1 duration_ms=859 session=b0c65ff5 result="Goodbye, and safe sailing!"
```

`--include-partial-messages` still gives the reply as it is written: a four-sentence reply came as 46 `text_delta` lines over 2.6 s (3 and 11 for the two short ones). Fed to `lib/reply-draft.js` (`drafter`), the first turn's lines gave 33 drafts, the last the whole reply. A one-line reply sends nothing until its message ends, as ADR 042 has it. [Run output](voice-warm-process-trial/results/2026-12-07T18-21-33-checks-results-hooks.json).

### The steer hooks fire, on every turn

The settings file had the same `http` hooks as `steerSettings` and `withStopHook` (`PostToolUse`, `PostToolUseFailure`, `Stop`), posting to a small server of the trial.

- `PostToolUse` was posted after each tool call: 2 in the first turn (`ToolSearch`, then `mcp__trial__lookup_code`), 1 in the second, on the same process. The body has `hook_event_name`, `tool_name`, `tool_input`, `tool_response`, `tool_use_id` and no `agent_id` for the run's own call.
- A reply of `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"… Also end your answer with the word PINEAPPLE …"}}` was acted on in the same turn: `The access code for the north gate is 4711. PINEAPPLE`.
- `Stop` was posted at the end of every turn (4 posts in 3 turns). A reply of `{"decision":"block","reason":"… Also end with the word KIWI …"}` kept the same turn going: two assistant texts, **one** `result`, which holds the second: `Good morning! PINEAPPLE KIWI` (the PINEAPPLE of the first turn's hook was repeated, as the turn before it was in the session).

```
1990 ms  user text                      (the Stop hook's reason, handed to the model as the next step)
3494 ms  assistant text:"…"             (the second answer)
3508 ms  result subtype=success … num_turns=2
```

[Run output](voice-warm-process-trial/results/2026-12-07T18-21-33-checks-results-hooks.json).

### A turn can be ended while the process stays

**Yes: a `control_request` with `subtype: "interrupt"` on stdin.** It is the SDK's own, [documented for streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode) (it ends the response with an `error_during_execution` result, and messages sent before it that Claude had not read still reach it once the response ends). Written as `{"type":"control_request","request_id":"int-tool","request":{"subtype":"interrupt"}}`, during a tool call that was running (the lookup tool made to take 12 s):

```
11 ms   control_response {"subtype":"success","request_id":"int-tool","response":{"still_queued":[]}}
13 ms   user tool_result
13 ms   user text
14 ms   result subtype=error_during_execution is_error=true stop_reason=tool_use num_turns=4 duration_ms=2253
```

And while the answer was being written (a 400-word story):

```
13 ms   control_response {"subtype":"success","request_id":"int-text","response":{"still_queued":[]}}
13 ms   assistant text:"# The Last Light at Harrow Point\n\nEvery evening for thirty-o…"
18 ms   result subtype=error_during_execution is_error=true stop_reason=null num_turns=2 duration_ms=2695
```

The process was alive after both, and answered the next message in 1.7 s and 2.0 s to the first text; it remembered the ended turn (it named the place whose code was asked, and the story's keeper). The partial text the model had written is kept in the session. So the turn ends within 15 ms of the control message, with a `result` that **is an error** (`is_error: true`, empty `result`), which the code that reads a run's result would have to take as an ended turn and not as a failure.

**`SIGINT` to the process we started** ends the turn the same way (`result subtype=error_during_execution` 22 ms later) **and the process too**: it had exited within 0.6 s. That is Stop for a run, not for a turn.

### A message written mid-turn

ADR 040's spike (Claude Code 2.1.304) saw three behaviours. With `--replay-user-messages` on 2.1.337 they are these, each written 0.6 to 1.2 s after the tool call or the text had begun:

1. **During a tool call: read after that tool, in the same turn.** The tool took 12 s; the message `Also end your answer with the word MANGO.` was written at 2.6 s. Its echo and the tool's result came together at 14.2 s, then the answer: `The access code for the mill is 4711, according to the lookup tool. MANGO`, **one** `result`. Holds as ADR 040 found.

```
14232 ms  user tool_result
14238 ms  user (replayed) "Also end your answer with the word MANGO."
14239 ms  system/status requesting
15179 ms  result subtype=success … result="The access code for the mill is 4711, according to the lookup tool. MA…"
```

2. **While the last answer is being written: not read by it, and started as a turn of its own after its `result`.** ADR 040 saw it echoed and never read. Here the first answer (a story, being written when the message was sent at 2.7 s) ended without the word; its `result` came at 6.6 s; Claude Code then said `init` at once and echoed the message at 7.4 s, and a **second** turn answered it (`The Last Watch of Harrow Point, with PAPAYA at the very end: …`) with its own `result` at 9.1 s. This differs from the spike, which says it was not read.

```
6572 ms  result subtype=success …            (the first answer's)
6583 ms  system/init model=claude-haiku-5-5
7407 ms  user (replayed) "Now also say the word PAPAYA at the very end."
9122 ms  result subtype=success … result="The Last Watch of Harrow Point, with PAPAYA at the very end:…"
```

3. **A moment after the `result`: a second turn starts by itself**, as ADR 040 found (here it is the ordinary way a warm process takes a message).

What the echo says: on this version it came **when the message was taken in**, not when it was written: at 14.2 s in case 1, at 7.4 s in case 2, after the first answer ended. That is what these runs show; it is two runs, not a rule.

**A written message can be taken back while it is queued.** In case 2 (a message queued while the answer is written), `{"type":"control_request","request_id":"cancel-1","request":{"subtype":"cancel_async_message","message_uuid":"2222…"}}` was answered `{"cancelled":true,"message_uuid":"2222…"}`; the answer ended with its `result` and **no second turn** came in the 6 s after. The message needs the `uuid` the trial wrote on it. **`cancel_async_message` is not in the documentation I found** (the SDK docs and the pages a search gave); it is a name I knew from the SDK's control request types and it worked on 2.1.337, so a product change must not rest on it without a test per Claude Code version. Without it: `interrupt` does **not** discard a queued message. Its response listed it, `"still_queued":["1111…"]`, and after the ended turn's `result` Claude Code started a turn on it by itself and answered `PAPAYA`.

### Memory and life while idle

One warm process, a turn, then 30 minutes with nothing written, the memory of the process and its children sampled by `ps`:

| After | Claude Code alone | With its 3 MCP servers (4 processes) |
| --- | ---: | ---: |
| its first turn | 247 MB | 392 MB |
| 5 minutes idle | 230 MB | 349 MB |
| 10 minutes | 212 MB | 314 MB |
| 30 minutes | 221 MB | 323 MB |

(Resident size, `rss`, from the samples in [the check's output](voice-warm-process-trial/results/2026-12-07T18-04-35-checks-idle.json); the server processes are three Node processes of 32 to 38 MB each, because the trial's MCP file starts them as processes; botdot serves its tools itself over HTTP by default (ADR 270), so a real one has none of them.) The process **did not end by itself in 30 minutes**, and the message written then was answered at once (786 ms to the first text). The same held after the 5-minute pause. It ends when its stdin is closed (the scripts close it, wait up to 10 s and then kill; no Claude Code process was left behind afterwards, but whether any needed the kill was not recorded) and on `SIGINT`. **Longer than 30 minutes was not tried.**

## Where the setup differs from a real run

| Real run | The trial |
| --- | --- |
| Started by the privilege broker, as the bot's own user, in the account's container on Linux, under gVisor | Started directly by Node on a Mac, as the developer's user, no container |
| The bot's own `HOME`, with no settings, plugins or hooks of a person | The developer's `HOME` (the sign-in is in it) with `--setting-sources ""`; its settings, plugins and hooks were left out |
| `--plugin-dir` for the kit and the bot's skills; `mcp__computer`, `Read(<workspace>/uploads/**)` | Not given (the kit's skills and the computer's tools are not loaded) |
| The tool servers `vault`, `self` and `computer` served by botdot over HTTP (ADR 270) | `vault` and `self` as their stdio processes of `lib/` (they list their tools; none was called, they point at a port nobody serves), and the trial's own `trial` server that answers `lookup_code` |
| The steer hooks post to botdot, which answers from its queue | They post to a 20-line server of the trial in the same process, which answers `{}` at once |
| The system prompt: the bot's rules, notes, chat, the lookup, the time | 44,286 characters (8,016 words) built by `lib/bots.js` for a new bot with no notes, files, tiles or chat, captured from a throwaway botdot server with the stand-in for Claude Code ([capture-bot-run.js](voice-warm-process-trial/capture-bot-run.js)); a bot with a past has a longer one |
| The account's own sign-in or key, the account's default model | The developer's sign-in (cache of one hour), `claude-opus-5-5` as the default |
| Arguments | The captured ones except what is in the rows above; a warm process adds `--input-format stream-json` |
| `CLAUDECODE` removed; Claude Code's own memory and non-essential traffic off; the plan tool on | The same (`lib/identity.js`'s variables) |

## What was not measured

- Anything on Linux, under gVisor, through the privilege broker or in the account's container. The only documented figure there is ADR 040's: a hook command cost 0.24 s per call under gVisor.
- The tool servers as botdot serves them (HTTP), and their cost to start; the `computer` server; the kit's plugin and skills at start; a Chief of Staff turn with a real session's history (`--resume` here is a session of 11 short turns).
- A conversation longer than 11 turns; compaction was not reached.
- Idle longer than 30 minutes, and a process that was started and then idle before any message beyond the `init` wait of 2 s.
- Three or more bots, or a bot's other runs, going while a conversation is on; the load a warm process puts on a machine that holds several accounts.
- The hearing and the speaking (Scribe, text-to-speech), the network between them and the botdot machine, the time of day, other days: the figures are from one afternoon.
- A real botdot steer route: the trial's hook server answered a fixed reply, it did not take a message out of a queue.
- The 30-second pause for the helper model, and the helper with `--resume` (left out to keep the spend); "one tool" with a slow tool, with a failing tool or with several.
- A turn that needs a card's OK (the run that waits ten minutes inside a tool call for the owner).
- Other models than `claude-opus-5-5` and `claude-haiku-5-5`, other Claude Code versions (a flag and a control message here are 2.1.337's), and any other provider's route (ADR 267).

## What a product change would have to decide

- **ADR 040's "stdin stays closed" and ADR 011's one prompt per run.** A warm process is the opposite, a prompt per turn on an open stdin, so a conversation would be a new kind of run, with the process owned by something that is not one run. What ADR 040 gave up for (a message that cannot be taken back once written) is not true on 2.1.337 while a message is queued (`cancel_async_message`), but it rests on an undocumented subtype.
- **Steer.** Written mid-turn, a message is read at the next tool call or starts a turn of its own: both are what Steer is meant to give, without the hooks. The hooks keep working, so the botdot route can stay; the two ways must not read the same message twice. The echo may say when a message was taken in, a thing ADR 040's spike could not say; it needs a test beyond the four runs here.
- **Take back.** Possible while a message is queued, through `cancel_async_message` (undocumented); not after a tool call took it in. With the hooks, as ADR 040 has it: the server decides.
- **Stop.** Ending a turn is the `interrupt` control message, which leaves the process, the session and what the model had written; it gives an error `result`, and a message already queued still starts. Stopping the process is `SIGINT` or closing stdin. A product "Stop" ends what the bot started (milestone 7): in a conversation the owner would want the turn ended and the conversation kept, and "Stop" says who ended it, so the two ends need two words.
- **The 3-runs-at-once rule of ADR 062.** A conversation holds a process for as long as it lasts, not for the length of one answer, at about 250 MB for Claude Code (and 32 to 38 MB more for each tool server started as a process). Whether it counts as one of a bot's three runs, and what ends one that has been idle (nothing ended it in 30 minutes), are decisions, and the load of several accounts' conversations at once was not measured.
- **What is fixed at the start.** A run's prompt (the date and time, the notes, the lookup of the memory for the message, the chat so far, the other runs beside it), its run token in the MCP and settings files, its working line, its reply draft and its record are made per run. A warm process has the prompt of its start (its `Now:` line would be old); the lookup that gives the right note without a tool call (milestone 9) would have to ride in each user message. Its run token, hooks and vault keys would live for the whole conversation, where today each ends with its run.
- **Where a turn's phases go.** `phases` of a run (`spawned`, `init`, `firstToken`, `result`) would be per turn, and `firstText` is the one a voice conversation needs (`init` is said again at each message).
- **The fallback.** If the saving is not worth it, the ticket's: an ElevenLabs agent as a voice in front of the bot, with one tool that hands the request on. The 0.6 s saved by a warm process has to be weighed against that.
