# ADR-346: ChatGPT plan sign-in is offered on every install

- **Status:** Accepted (2026-12-10, the owner's decision).
- **Owning task:** [#2195](https://github.com/ladrok/bot-dot/issues/2195), part of [#2153](https://github.com/ladrok/bot-dot/issues/2153).
- **Amends:** [ADR 344](344-chatgpt-plan-sign-in-belongs-to-the-local-owner.md): the plan is no longer limited to the local owner's computer. **Reverses** the "Hold" for an owner-run VPS and for botdot Hosted in the [deployment eligibility decision](../research/2026-12-09-chatgpt-plan-deployment-eligibility.md) ([#2162](https://github.com/ladrok/bot-dot/issues/2162)).

## Context

[#2162](https://github.com/ladrok/bot-dot/issues/2162) went ahead with local installs and held an owner-run VPS and botdot Hosted. OpenAI's terms keep persistent tokens in "the user's local environment" and exclude remote or managed environments, and nothing confirmed how a VPS or Hosted machine could hold them. ADR 344 followed: the plan was off wherever `BOT_DOT_REACH` is not `local` or `BOT_DOT_MANAGED` is `1`, and sign-in worked only through the front door's own loopback port on the owner's computer.

The owner decided on 2026-12-10 to offer ChatGPT plan sign-in on every botdot deployment, local, public, tailnet and managed, and accepts the open question about OpenAI's terms for their own installs. The eligibility note's reasons stay on record as the risk taken.

## Decision

The `chatgpt-plan` feature is on for every install, and so is Settings → Models → ChatGPT and the ChatGPT step of Setup, on the web page and in the Android app. Nothing else of ADR 344 changes: botdot's own dynamic client registration, the owner's OpenAI browser consent, state, nonce and PKCE, the checks of the ID token, the account and the `chatgpt.tokens.use.direct` scope, the verified model catalog and streamed probe, refresh and sign-out with revocation, the owner's separate consent for background work ([#2161](https://github.com/ladrok/bot-dot/issues/2161)), and the rule that a shared room or an outside call never spends the owner's plan.

**Credentials stay with the account.** The file is the account's own, in its key directory (`keyDir()`), as before. On a machine of several accounts each account's server holds its own registrations: no account sees or uses another's, and nothing is stored in the front door, the data folder or a backup.

**The management routes** (`/api/setup/chatgpt…`) need no loopback port. They answer the owner's own session through the front door, where the account's server has decided `by === 'you'`, and answer `404` to a room, a bot's sandbox and the Chief's tools. A write whose `Origin` is not the address of the page that was asked for answers `403`, as before.

**Where the owner's browser is on the server's computer** (the local install's front door sends its loopback port), sign-in is as ADR 344 decided: a one-use launch address, and OpenAI redirects the same browser to the front door's loopback port.

**Everywhere else, the owner pastes the address back.** OpenAI accepts only a loopback `redirect_uri`, and the owner's browser is not the server's computer, so nothing there answers it. botdot keeps a loopback `redirect_uri`, `http://127.0.0.1:41735/auth/callback`, and returns OpenAI's sign-in address. After consent the browser lands on that address and fails to load it. The page shows "Paste the address from your browser's address bar" and the owner pastes the address it shows. The server reads `code` and `state` from it and runs the one `finish()` of the loopback callback, so every check is the same. An address that is not that loopback callback, has neither `code` nor `error`, or carries another attempt's `state` is refused, and the attempt stays until it expires or the owner cancels it. The port is one few programs listen on (not Codex CLI's 1455), so the address does not load by accident.

## Alternatives

- **Keep the hold** until OpenAI confirms the VPS and Hosted topologies. The owner decided to take the question on for their own installs.
- **Let the server listen on the loopback port it names.** It would only help where the server is the browser's computer, which the local flow already covers.
- **Paste only the `code`.** The address is what the owner can copy, and the server needs the `state` too, to refuse another attempt's callback.

## Consequences

- A public, tailnet or managed machine can hold ChatGPT plan credentials in its accounts' key directories. Whether that fits OpenAI's terms for a given install is the owner's to carry, not botdot's to check. [Hosted](154-one-vps-per-customer-a-managed-machine-run-from-a-fleet-console.md) is administered by the fleet console, so its administrator can read an account's key directory; this is accepted.
- The consent page shows the redirect address, and the owner pastes it into a page of their own botdot, over their own session. A person who can see the owner's address bar sees `code` and `state`, but needs the PKCE verifier on the server to use the code.
- An older web page or app on a newer server still works locally. On a remote server it shows the ChatGPT card, but not the paste field; the owner updates the app.
- `docs/api.md` gains `POST /api/setup/chatgpt/login/paste` and `pasteBack`.
