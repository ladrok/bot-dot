# ADR-380: Google's `agy` runs as a user of its own beside each bot

- **Status:** Accepted (2026-12-30)
- **Changes:** "Isolation" of [ADR 352](352-one-installed-bot-can-reply-through-the-antigravity-cli.md) (the user and the run's folder), who may call the tools of a run in [ADR 355](355-agy-uses-the-tools-granted-to-its-run.md), and who of botdot's own numbers is answered in [ADR 379](379-a-board-apps-scripts-are-started-as-a-user-that-owns-nothing.md)
- **Keeps:** [ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md): only `agy` reads the account's token, and a run that ends well keeps the token it renewed

## Context

A run on a Google model starts from a copy of the account's sign-in, and a token that `agy` renews goes back to the account ([ADR 356](356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md)). Only `agy` reads the token, and the operating system is to keep that rule.

## Decision

- **A user beside each bot's.** The privilege broker starts `agy` for a bot as that bot's UID + 1000 (62000 to 62999), and for the Chief as 60700. The name of such a principal is `agy:<bot>` or `agy:chief`. It may start the pinned `agy` and nothing else, and no other principal may start `agy`.
- **The run's folder is that user's**, in `data/agy-runs/<bot>/`, mode 0700, and not in the bot's home. botdot fills it and reads the renewed token through the broker as that user, as it does a bot's files as the bot. The folders are removed when botdot starts, before anything of a bot's does, with any that a run had in a bot's home. The backup an owner downloads leaves them out, as it does the sign-in itself; a backup root makes of the machine holds both.
- **The run's tools answer that user alone.** botdot's MCP route takes the token of such a run only from the `agy` user of the same bot (or the Chief's), and that user reaches nothing else of botdot's. The tools do their work as before: the workspace tools act on the bot's files as the bot's user, whoever called them.
- **`agy`'s own service asks for a key.** `agy` serves its own parts on two ports of 127.0.0.1. `ANTIGRAVITY_SERVER_CSRF_TOKEN` in its environment makes it refuse every call without that key. Each process gets a new one, which the broker makes for a run and botdot for the sign-in, its check and the sign-out, which run as the server's user.
- **Without separate users** (`npm start` on a Mac) everything is the owner's user, as before; a bot there is not offered commands on a Google model.

The users are made by the broker when a run first needs them (`ensureUser`), in the container's own `/etc/passwd`: an updated install gets them as a new one does, and the installer has nothing to do.

## Alternatives

- **One user for every run of `agy`**: a run could open another bot's folder, and a call of the tools would not say whose run it is.
- **Never taking a token back from a run**: a token renewed in a run would be lost.
- **Not letting `agy` listen at all** (a filter as [ADR 379](379-a-board-apps-scripts-are-started-as-a-user-that-owns-nothing.md)'s): it calls itself on that port, and no session starts without it.

## Consequences

- Each new pin of `agy` must still honour the key. `test/agy-google.test.js` asks both ports of the real `agy`.
- The broker keeps one more file worker for a while for each bot that ran on a Google model ([ADR 145](145-the-broker-keeps-one-file-worker-for-each-principal.md)).
