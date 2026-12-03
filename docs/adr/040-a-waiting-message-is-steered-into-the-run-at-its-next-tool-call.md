# ADR-040: A waiting message is steered into the run that is going, at its next tool call, by the owner's press

- **Status:** Accepted
- **Owning task:** [#173](https://github.com/ladrok/bot-dot/issues/173)
- **Changed by:** [ADR 253](253-a-waiting-message-in-a-group-is-steered-into-the-busy-members-run.md): a group's waiting message can be steered too; amended on 2026-12-03 (below): a run about to end with its answer reads what was steered meanwhile

## Context

[ADR 011](011-a-bot-does-one-thing-at-a-time-and-the-owners-message-waits.md) keeps the owner's message to a working bot on the botdot server and starts it as its own run when the bot is free: "A message waits for the next run or turn. It is not handed to one that is going." It rejected handing it over (`claude -p --input-format stream-json`, as Claude Code and Codex steer a turn) for that milestone. The only way to get a waiting message read sooner is Stop, which throws away the work the run did.

On 2026-10-20 the owner asked for a second way: a "Steer" button under a waiting message, next to "Take back". A press hands that message to the run that is going, which reads it at its next tool call and changes course in the same run. Without a press a message waits as before. It covers the bots and the Chief (under its own heading below).

A spike on Claude Code 2.1.304 (`claude -p`, Haiku) tried the two ways to get a message into a turn that is going:

- **An open stdin** (`--input-format stream-json --replay-user-messages`, a user message written mid-turn). Written while a tool runs, it is read after that tool, in the same turn. But it cannot be taken back once written. Written while the last answer is being made, it is echoed back (`--replay-user-messages`, `command_lifecycle: completed`) and never read: the answer that follows was begun before it. Written a moment later, after the turn's `result`, Claude Code starts a second turn on it by itself, so botdot would have to kill the process to keep the message for its own run. Neither the echo nor the lifecycle says whether the model saw it.
- **A `PostToolUse` hook** that botdot gives the run in `--settings`. It runs after every tool call, before the next request to the model, and its `additionalContext` goes into that request. A hook that asked a file for a message delivered it after the next tool, and the model acted on it in the same turn ("Now running the additional command from your message").

## Decision

- **Steer is the owner's press, on one waiting message.** `POST /api/bots/:id/queued/:queuedId/steer`. The message stays in the queue, on disk, marked as steered into the run that is going (`steering`, that run's id), until that run reads it. A message without a press waits as ADR 011 decides. So ADR 011's "It is not handed to one that is going" now reads: not unless the owner presses Steer on it.
- **The run reads it through a hook, at its next tool call.** A run that may be steered is started with a `PostToolUse` hook (`lib/steer-hook.js`; an `http` hook since #206, see the amendment below; in a private settings file beside its MCP file, with the run's key). After each tool call the hook asks botdot for what was steered into its run (`POST /api/self/session/steer`). botdot takes those messages out of the queue and onto the run's record in the same step, and answers with them in botdot's words; the hook hands that to Claude as context for its next step. The server alone decides when a message is read, so it is read once or not at all.
- **stdin stays closed.** A run is still one prompt on its input, closed at once (ADR 011). No process stays open between turns, and nothing is written into a run that botdot can't take back.
- **Take back works until it is read.** A steered message is still the owner's waiting message: Take back answers its text and files, and the run never sees it.
- **Not read before the run ends: it starts as its own run.** (Amended on 2026-12-03: a run that is about to end with its answer reads it first, see the amendment of 2026-12-03 below.) When the run ends, its steered messages that were not read lose the mark and wait as any message; the oldest of the owner's starts next, as ADR 011 orders them. After a restart the mark is gone too: the run it was for is `interrupted`, and the message starts once, in its order.
- **The run keeps what it read.** Its record has `steered`, the messages it read, in the order read: `{ id, text, attachments, at, readAt }`, `id` being the id the message waited under and `at` when it was sent. The chat shows them after the run's request, as the owner's messages, without buttons. A later run is given them in its history, after the request of the run that read them. For the rules of [ADR 009](009-the-botdot-server-carries-on-after-an-ok.md) each counts as a message the owner sent the bot from `at`, as it did while it waited.
- **Which runs can be steered.** A run in the bot's own chat that answers the owner: the owner's message, a Board tile's request, a job's run, a run that carries on. Not a turn in a group (another chat), a teammate's message or a run the Chief asked for (their reply goes to who asked), nor a run without tools, as the memory review or a new bot's first message (no tool call comes). Steer on a bot whose run can't take it answers `409` with a sentence, and the message keeps waiting.
- **What the apps see.** A waiting message that was steered has `steering: true` in `queued`, and the apps show "Steering…" in place of "Waits until … is free", with Take back. A run that read one is announced on the feed (`run_steered`, with the run's `steered`), and `steered` is on the run in every answer. `features` has `steer`; an app that does not find it shows no button.

### The Chief

The same press in a Chief chat, under a message that waits behind the Chief's reply (ADR 011, "Resolved by BUSY-002"): `POST /api/chief/chats/:id/queued/:queuedId/steer`, feature `chief-steer`.

- **Only a reply the owner started takes it.** Such a turn is started with the hook too, with the Chief's key and its chat in a private settings file; the hook asks `POST /api/chief/steer`, the Chief's own route. A turn botdot started (a bot's result, a reminder, an answered card) has no hook and answers `409`: it has read text that is not the owner's and is not given the tools that write memory (ADR 017), so the owner's words wait for a turn of their own.
- **Read, it is on the reply.** The reply gets `steered`, as a bot's run does, and the chat draws those messages before the reply. They are not put into the chat as messages of their own: the reply's place in the chat stays what it was, and with it the ids that point at it (ratings, the memory index). The Chief's session has the message from the hook's context, so a later turn that resumes it knows it.
- **The chat first, then the waiting list**, as for a bot: a crash between the two leaves the message in both, and botdot does not start it again, since the chat holds it.
- **Not read before the reply ends: it starts as its own turn,** first among what waits, as any message of the owner's. After a restart the same.
- **Groups** stay out: a group keeps its own waiting list (ADR 019).

## Alternatives

- **An open stdin with `--input-format stream-json`**, as the issue proposed. Not chosen, from the spike: a written message can't be taken back, can be echoed and still never read, and with stdin open a late message starts a second turn, so botdot would kill processes to keep the order of ADR 011.
- **Every message to a working bot steers.** The owner's first decision on 2026-10-20, replaced the same day by the button: a message often is the next task, not a change to this one.
- **A tool the bot calls to fetch new messages.** Read only when the bot thinks of asking, and a model that does not call it never reads one.
- **Stop and start again with both messages.** What the owner can already do; it throws away the run's work.

## Consequences

- Every run that may be steered runs a small Node process after each tool call. It answers at once when nothing was steered.
- A run waiting on one long tool call (an action in a connected app that waits for the owner's OK, a teammate's answer) reads a steered message only after that call. "Steering…" stays until then.
- A run that makes no more tool calls before its reply never reads it: the message then starts as its own run, as if it had not been steered.
- The message is part of the run that read it: Stop on that run stops it with it, and the message is not started again.
- The hook's text is context for Claude, marked as botdot's handing over of the owner's words. Claude Code shows it to the model as hook output, not as a user turn.
- Groups are not covered: a group keeps its own waiting list (ADR 019).
- In a Chief chat a turn botdot started can't be steered: the owner's message waits for the reply to end, as before.

Amended by [#206](https://github.com/ladrok/bot-dot/issues/206) (2026-10-20), the hook's form:

- **The hook is an `http` hook, not a command.** The settings file holds `{ "type": "http", "url": "http://127.0.0.1:<port>/api/self/session/steer", "headers": { "X-Run-Token": …, "X-Bot-Dot": "1" }, "timeout": 10 }` (the Chief's: `/api/chief/steer` with `X-Chief-Key` and `X-Chief-Chat`). Claude Code posts each call to it itself, so no `sh` and `node lib/steer-hook.js` start after every tool call: measured 0.15 s plain and 0.24 s under gVisor per call, before any HTTP ([#203](https://github.com/ladrok/bot-dot/issues/203)). `lib/steer-hook.js` is gone.
- **The route answers in Claude Code's hook output.** `{ "hookSpecificOutput": { "hookEventName": "PostToolUse", "additionalContext": … } }` when something was steered, `{}` when nothing was. What Claude Code posts (the call, with the tool's output) is not parsed, as it can be larger than any body botdot reads, but taken in to its end before the message is: an answer cut off mid-upload must not lose it.
- **The key stays off every command line,** in the private settings file only, as before.
- **botdot not answering leaves the run as it was:** Claude Code takes a refused connection, a timeout or an answer that is not 2xx as a hook error that does not stop the run, as the script did by saying nothing.
- The consequence "a small Node process after each tool call" no longer holds: each tool call is one local HTTP request.

Amended on 2026-12-03, the run that is writing its answer:

- **Why.** Steer reached a run only at a tool call. A message steered while the bot wrote its final answer (no tool call coming) was dropped when the run ended and started as a run of its own, without what the first run had read and done. Claude Code does not have that gap: a message sent as the answer is written goes into the same turn. A spike on Claude Code 2.1.332 (`claude -p --model haiku --settings <file>`) showed what closes it: a `Stop` hook that answers `{"decision":"block","reason":"<text>"}` keeps the same session going, the model acted on the reason, and wrote a second final answer. The stream had two assistant texts and one `result`, holding the last.
- **A `Stop` hook beside `PostToolUse`.** A run that takes steered messages (the owner's, a teammate's, a group's) and a Chief turn the owner started are given an `http` Stop hook in the same private settings file: `POST /api/self/session/steer-stop` (the Chief's: `/api/chief/steer-stop`), with the same headers as the tool hook. It is its own route, so the body Claude Code posts (the answer, which can be long) is taken in to its end as the tool hook's is and never read. Only the main agent's end is a `Stop`: a helper's end is `SubagentStop`, which has no hook, so a helper never takes a message.
- **What it does.** If something was steered into the run, botdot reads it exactly as at a tool call (`takeSteered`: out of the queue and on the run's `steered` in one step, `run_steered` on the feed, read once) and answers `{"decision":"block","reason":<the context>}`; Claude Code then goes on in the same run with the message as its next step. If nothing was steered, it answers `{}` and the run ends. The context is the tool hook's, with its closing sentence changed: the bot had already written its answer, is to deal with the message now, and writes a final reply that replaces the earlier one, as the whole answer to what it was asked before and to the message.
- **Bounded.** One run (or Chief turn) is kept from ending at most three times (`STOP_BLOCKS_MAX`), counted by botdot, not read from the hook's `stop_hook_active`. After that Stop answers `{}`: the run ends, and a message steered later is not read and starts as its own run, as before this amendment. A run cannot loop on it, and a message is read once.
- **Two answers, one reply.** The run's `result`, which the chat shows, a teammate that waits for the run and the owner's questions on it all use, is the last answer, as Claude Code writes it. The first answer is in the run's log, and was shown while it was written as the reply draft (ADR 042), which the second answer replaces. Not kept in the record: the second answer is told to cover what was asked before and the message, so what the owner is left with is whole, and the first answer cannot be shown beside it without two replies to one request, answering a request that has changed. The chat draws the run as it does any with a steered message: the request, the message with "Steered", the reply. No change to the apps or to the record's fields.
- **Not covered.** A run that ends without a `Stop` (Stop, a limit, a crash) reads nothing; the unread message starts as its own run, as before. A run that waits inside one tool call reads a message after that call, as before.

Amended on 2026-12-03 (a second time, after the Stop hook), two gaps of the tool hook found by a spike on Claude Code 2.1.332:

- **Only the run's own calls take what was steered.** Claude Code fires `PostToolUse` for the tool calls of its subagents too (the Agent tool, background ones among them), and posts those with `agent_id` and `agent_type`; the run's own calls have neither. A subagent that asked first took the message: the run never read it, yet the chat showed it as read. A call with `agent_id` is now answered `{}` and takes nothing, and neither do the other news the hook hands over (what the owner told the bot to keep in another run, the runs of the bot that started beside it, the plan reminder): they too are for the run, which hears them at its own next call. The route still reads none of the body but its first 16 KB, where `agent_id` and `hook_event_name` stand before the tool's own words, and drains the rest before it answers, as above (the Stop route above reads none of its body, so it is not touched). The Chief's route does the same, though its turns have no Agent tool.
- **A failed call takes it too.** A tool that errors is not `PostToolUse` to Claude Code but `PostToolUseFailure`, so a run whose tools kept failing never read a message steered into it. The settings now give the same hook to both events (the Stop hook is as it was), and the route answers with the name of the event that asked (`hookEventName: "PostToolUseFailure"`), which Claude Code takes as context for the next step as it does after a call that worked.

## Alternatives (the amendment)

- **Keep both answers in the result** (the first, a rule, the second). Rejected: the first answers a request the message has since changed, and a `[[choices: …]]` or card in it would stand mid-text; the owner would read two replies to one request.
- **Let the model decide whether to loop** (`stop_hook_active` alone). Rejected: botdot counts, so that a hook that answers `block` for a message cannot be kept going by the model.
