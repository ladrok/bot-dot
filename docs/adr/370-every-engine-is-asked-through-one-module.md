# ADR-370: Every engine is asked through one module

- **Status:** Accepted (2026-12-21).
- **Owning task:** [#2511](https://github.com/ladrok/bot-dot/issues/2511).
- **Builds on:** [ADR 338](338-codex-runs-alongside-claude-code.md), [ADR 349](349-vibe-uses-the-tools-granted-to-its-run.md), [ADR 355](355-agy-uses-the-tools-granted-to-its-run.md), [ADR 358](358-the-chief-groups-rooms-and-jobs-run-on-agy-and-a-short-call-never-does.md).

## Context

Claude Code, Codex, Vibe and Google's Antigravity CLI each have an adapter (`codex-run.js`, `vibe-run.js`, `agy-run.js`), but every caller chose and started the engine itself: a bot's run, the Chief's turn, a look, a "/btw", a replay, a short call and a room turn. `lib/bots.js` and `lib/chief.js` had 4 lines that branched on the engine on 9 December and 160 on 21 December. A caller that forgot a case fell through to Claude. A replay for a bot on Mistral ran on Claude Code with no model set, so its card showed Claude's score. A Mistral bot in a shared room was refused with "Claude isn't signed in" on a server without Claude Code.

## Decision

`lib/engines.js` is the one place that knows the engines. `settings.runRoute` still resolves a model to its route (engine, connection, credential), and `engines.of(route)` gives the engine. Each engine has the same interface:

- `may(work)`: whether it does this kind of work at all. ADR 358's list for Google is this function.
- `problem(…)`: why the work can't start now, in the owner's words.
- `open(…)`: one turn, which is started, driven, nudged, interrupted and closed the same way on every engine.
- `ask(…)`: one call that only answers, a replay with its dry-run tools among them.
- `tools(…)`: how botdot's tool servers are offered to it, and `failed(lang)`: its plain failure.

What differs between engines and matters to a caller is a named fact of the engine (`appServer`, `pinsAccount`, `cardCarriesOn`, `staysOn`), not its name. An engine botdot does not know is an error. No path leads to Claude by default.

Claude Code's arguments differ with each kind of work and hold the retries and the session it resumes. They stay with the caller, which hands over the function that starts its process.

**Replays.** A replay runs on the bot's own model on Codex and Vibe as on Claude. A bot on Google is not replayed: ADR 358 lists the work that may run on Google's CLI, and a replay is not on it. Its card comes at once, without a score, and no other engine is tried in its place.

**Codex as the other two.** A message botdot sorted into a run that ended without reading it starts as the owner's own chat on Codex too, where it was refused. A bot's Codex process that could not start says "Codex could not finish this reply."; the cause is in the log.

## Alternatives

- **A shared base for the three adapters.** Their protocols have little in common. The callers were where the repetition was.
- **Replaying a Google bot on Claude.** Its score would say nothing about the bot the owner has.
- **Claude's arguments behind the seam too.** It would move the resume and retry rules of a run and of a turn into one module that has to know both.

## Consequences

A fifth engine is one entry in `lib/engines.js` with its row in the table of `test/engines.test.js`, which fails until it has one. That test also fails when a bot's run, the Chief's turn, a short call or a room turn (`bots.js`, `chief.js`, `dresser.js`, `routes/room-turn.js`) compares an engine's name again. The provider checks that hold work before it starts (`bots.js` `isHeld`) and the model lists in `settings.js` still name connections, because they are about credentials, not engines.
