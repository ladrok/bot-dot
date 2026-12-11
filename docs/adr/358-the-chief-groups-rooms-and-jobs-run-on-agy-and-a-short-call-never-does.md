# ADR-358: The Chief, groups, rooms and jobs run on agy, and a short call never does

- **Status:** Accepted (2026-12-11).
- **Supersedes:** the "Where agy runs" part of [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md).
- **Owning task:** [#2219](https://github.com/ladrok/bot-dot/issues/2219), part of [#2215](https://github.com/ladrok/bot-dot/issues/2215).
- **Builds on:** [ADR 355](355-agy-uses-the-tools-granted-to-its-run.md), [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md), [ADR 350](350-mistral-serves-the-chief-and-bots-in-their-working-contexts.md), [ADR 267](267-several-providers-at-once-and-the-model-decides-which-one-runs.md), [ADR 081](081-a-short-model-call-picks-who-answers-a-group-message-without-a-mention.md), [ADR 357](357-the-owner-chooses-the-model-of-the-background-calls.md) (the owner's background model).

## Context

[ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md) ran a Google model only in a bot's own chat. Everything else answered "This work needs another model." The owner chooses a model for a bot, the Chief of Staff and the account default, and expects it to work wherever that bot or the Chief works, as Mistral's does since [ADR 350](350-mistral-serves-the-chief-and-bots-in-their-working-contexts.md).

Google's Antigravity Additional Terms (clause 6) allow the unmodified CLI to be driven over ACP by another app. They forbid using it as a raw model proxy for another agent loop, and pooling one person's sign-in across users. botdot's short background calls (who answers a group message, a group's notes, whether a note or a call needs a run, what a message to a busy bot is, a shadow script's check, an app's error explained, a project's team proposal, the weekly memory review, a room turn somebody else asked for) are single model calls with no tools of their own. They are exactly what a raw proxy would be.

## Decision

**A run with its own tools runs on `agy`.** When the model names the account's Google connection, `agy` runs every run that has botdot's tools and is the owner's, a job's, a watch's, a group's or a room's:

- A bot's chat, its jobs and watches, a tile's request, its turns in a group (turn-taking, mentions, the twelve-reply limit and one Stop for all are the group's, whatever each member runs on), a teammate's hand-off, and a run that carries on after the owner's yes or a restart.
- In a shared room, a turn the owner asked for by mention: its tools wait on room cards as on every engine.
- The Chief's chat, with its own tool set (botdot's server, the connected apps), delegation, Steer, Stop, and a turn cut by a restart.
- The Chief's looks, checkups, jobs, objective sources and card builds, with the reading tools each has.

Each is the [ADR 355](355-agy-uses-the-tools-granted-to-its-run.md) run: a fresh `agy acp` process with the run's own tools over botdot's MCP route, a copy of the account's sign-in, and nothing of another account's. A failure holds only the Google connection ([ADR 272](272-a-usage-limit-holds-only-the-runs-on-the-connection-that-reached-it.md)), so a job that fails is said once and not at night, as on every engine. A failing run never goes to another provider.

**A short call never runs on `agy`.** A side question, a memory run, and every short background call stay off the Google connection. One that names a Google model fails saying so. One that asks for a small model runs on the owner's background model when one is chosen ([ADR 357](357-the-owner-chooses-the-model-of-the-background-calls.md)), whatever the account default is; that chooser never offers a Google model, the server refuses to save one, and one saved anyway is never called. With "Automatic choice" it goes to the Claude connection when the account default is a Google model (`settings.forHelper` never answers a Google model). A room turn somebody else asked for is refused with `503`. When such a call would go to Claude and Claude does not work either (the account default or the Chief on Google, Claude out), nothing is called. `GET /api/settings/models-in-use` gives each of those background calls a `needs` sentence: "{call} can't run on your Google sign-in. It needs another connection in Models." The Chief reads it with its `models_in_use` tool. A group still works without its router: each member gets the turn, as when the router fails.

**The prompt waits for the tools.** `agy` 1.5.29 answers `session/new` before it has registered the tools its MCP servers listed. A prompt sent at once can reach the model without them for the whole turn. The tests measured this with the Chief's 84 tools: about one turn in twenty went without botdot's server. So `lib/mcp-sessions.js` marks each run's server once botdot has answered its `tools/list`. `lib/agy-run.js` sends `session/prompt` only after every server of the run has been listed, plus 400 ms (`SETTLE_MS`). With a wait, 0 of 30 tries failed (before, 1 of 15 to 25 did). A server that is never listed is waited for at most 20 seconds, and Stop ends the wait.

**The Chief sees what a tool answered.** `agy`'s `tool_call_update` carries `rawOutput`, and the Chief's turn reads it to put "Started Scout" and the other links under its reply, as on Vibe.

## Alternatives

- **Sending short calls to `agy` with no tools.** That is the raw model proxy the terms forbid.
- **Sending short calls to whichever other connection works (Codex, Mistral) when Claude is out.** botdot would guess a connection for each call. The owner chooses one instead, with the background model of [ADR 357](357-the-owner-chooses-the-model-of-the-background-calls.md); with "Automatic choice" and a Google default the calls go to Claude, and the owner is told when Claude is out.
- **A fixed wait after `session/new`, without the list.** It would be shorter or longer than needed on a busy server. Waiting for botdot's own record that `agy` was answered ties the wait to the event that matters, and the short settle covers `agy`'s own processing of the list.
- **`session/load` of a prepared session.** It would carry history across turns, which [ADR 355](355-agy-uses-the-tools-granted-to-its-run.md) rules out for forget.

## Consequences

The Google connection serves the whole account, except botdot's own short calls. Those need the owner's background model of another connection, or Claude signed in, which `models_in_use` says when it is not. Each turn on `agy` starts about 0.4 seconds later. `test/agy-roles.test.js` runs the real pinned `agy` against the fake Gemini server. It covers the Chief, delegation, a look, jobs and their failure at night, a group with Claude, Codex, Vibe and Google members, hand-off to twelve replies, one Stop, a room mention with cards, short calls kept off Google, and a side question. `test/agy-ready.test.js` checks the wait with a stand-in for `agy`. Not checked: a real Google account or model, Linux under the privilege broker, and the wait on another version of `agy`, which a pin update tests again.
