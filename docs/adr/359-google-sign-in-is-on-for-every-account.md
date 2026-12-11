# ADR-359: Google sign-in is on for every account

- **Status:** Accepted (2026-12-11).
- **Changes:** the "Where and who" part of [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md): there is no operator switch, and managed installations are no exception.
- **Owning task:** [#2243](https://github.com/ladrok/bot-dot/issues/2243), part of [#2215](https://github.com/ladrok/bot-dot/issues/2215).
- **Builds on:** [ADR 352](352-one-installed-bot-can-reply-through-the-antigravity-cli.md), [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md), [ADR 357](357-the-owner-chooses-the-model-of-the-background-calls.md), [ADR 358](358-the-chief-groups-rooms-and-jobs-run-on-agy-and-a-short-call-never-does.md).

## Context

ADR 356 offered Google sign-in only where the operator set `BOT_DOT_AGY_ENABLED=1`, and never on a managed installation. The owner decided on 2026-12-11 that every account, self-hosted or managed, can choose **Sign in with Google** in Setup and Settings → Models without the operator setting anything.

Turning it on everywhere has costs the switch used to hide: every server downloads the pinned Antigravity CLI (about 60 MB) from GitHub, a server may be offline or fail the download, and a server that runs as root never runs `agy`.

## Decision

**No switch.** `BOT_DOT_AGY_ENABLED` is gone from the code and from `compose.yaml`; an old `.env` that still holds it changes nothing. `agy-google` is in every server's `features`. The operator pilot of ADR 352 (`BOT_DOT_AGY_PILOT_BOT`, `BOT_DOT_AGY_MODEL`, `BOT_DOT_AGY_SIGNIN_DIR`) is unchanged, and still never runs on a managed installation.

**Google's terms hold as before.** Each account signs in to its own Google account (no shared sign-in), the unmodified CLI runs over ACP, and botdot's short background calls never go through it (ADR 357, ADR 358).

**The download never holds the server.** The privilege broker starts the download in the background at each start and the server starts without waiting. A failed download writes `<runtime volume>/agy/<version>.failed` (readable by the server's user), logs why, and tries again every 30 minutes until it succeeds, which removes the marker; a new start removes it too, and says it is downloading again. A test's broker (`BOT_DOT_TEST_TICK=1`) downloads nothing unless `BOT_DOT_AGY_FETCH=1`; a run with `AGY_BIN` uses that executable and downloads nothing.

**Where Google can't run, the owner is told why.** The status of the connection is then `unavailable`, with a `reason` in the account's language that the owner can act on: botdot is still getting it ready (look again in a few minutes), the download failed (it retries; check that the machine reaches github.com), botdot runs as root (run it as an ordinary user, as the installer does), nothing downloads it (a server without the broker: set `AGY_BIN`), or the system has no release. The web page and the Android app show that sentence in place of the sign-in, and every action answers `409` with it. Running as root still refuses every `agy` run (`agy-run.js` `canRun`, `agy-runtime.js` `installed`).

## Alternatives

- **Keep the switch, default on.** A switch nobody is meant to turn off is a setting to document and test for no one; the owner chose none.
- **Put `agy` in the server image.** Google's licence does not allow redistributing it (ADR 352).
- **Hide Google where it can't run**, as before. The owner would not know why it is missing, nor that a download is under way; a reason costs one line.

## Consequences

Every installation downloads about 60 MB once per pinned version, the install tests included. An app from before this ADR shows an `unavailable` connection as not connected, and its sign-in answers with the reason. The iOS app has no Google card yet ([#1375](https://github.com/ladrok/bot-dot/issues/1375)).
