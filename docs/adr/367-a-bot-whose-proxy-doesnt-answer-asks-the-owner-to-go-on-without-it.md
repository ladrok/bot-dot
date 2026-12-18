# ADR-367: A bot whose proxy doesn't answer asks the owner to go on without it

- **Status:** Accepted, 2026-12-17 (the owner decided Yes and No on the issue)
- **Owning task:** [#2321](https://github.com/ladrok/bot-dot/issues/2321)
- **Amends:** [ADR 171](171-a-bots-browser-goes-out-through-the-accounts-proxy.md) ("a bot never browses directly because its proxy failed") and [ADR 262](262-a-bots-commands-on-the-external-virtual-pc-go-through-the-accounts-proxy-too.md) ("Never out directly")
- **Builds on:** [ADR 009](009-the-botdot-server-carries-on-after-an-ok.md) and Milestones 6 and 8 (a bot carries on after the owner's yes on its own proposal), [ADR 192](192-every-bot-has-the-web-files-a-computer-and-every-other-bot.md) (a changed bot that asks for a setting)

## Context

When a bot's proxy doesn't answer, its browser stays closed and its proxied commands don't run (ADR 171, ADR 262). The bot then tells the owner to test the proxy in Settings → Proxy and stops. The work waits until the owner fixes the proxy, changes it, or sets the bot to none in its settings, and nothing asks them which they want. The owner wants the bot to ask: "Bel1 doesn't answer. Go on without a proxy?"

## Decision

- **The bot asks on a card.** Its tool `ask_without_proxy` (`POST /api/self/session/no-proxy`) puts a card in Needs you, and `open_browser` tells the bot to use it when the proxy doesn't answer. The card is the existing card of a changed bot that asks for a setting (`kind: "bot-change"`, `asked: "proxy"`, like `asked: "app"`), not a new control: its title says which proxy doesn't answer and asks whether this bot may go on without a proxy, and its one part says what a yes means. The web page and the Android app draw it from the server's words as they draw every changed bot's card.
- **Yes sets this bot's proxy to none.** The yes is the same update the bot's settings make: `proxy: "none"` on this bot, shown in its Proxy row, until the owner or the Chief sets a proxy again. The account's proxy and every other bot keep theirs. The run that asked carries on, under the rules of a yes since Milestone 6 (once, not after a newer message of the owner, not after 24 hours). A bot whose proxy changed since it asked has its yes refused as stale.
- **No keeps the proxy.** Nothing goes out directly, as before, and the bot's next ask that week is refused, as for every setting a bot asks for.
- **Only that yes goes around the proxy.** ADR 171's "never directly because the proxy failed" still holds for botdot and the bot: a bot never drops its own proxy, and the only way around a failed proxy is the owner's tap on this card. The card is asked for by the bot and botdot does not test the proxy for it; the owner reads the card and can test it in Settings → Proxy before they answer.
- **On the Boat PC, no card.** There the proxy is the account's, for the one browser and the one forwarder every bot of the account shares (ADR 262), and a bot's own choice does not apply. A yes could not take this bot alone off the proxy, so the tool refuses with words for the bot, and `open_browser` and a command still point the owner at Settings → Proxy, as before. On the account's computer and on the owner's own PC, where a bot's own choice applies, the card is asked.
- **A bot without a proxy** (its own `none`, or none for the account) gets an error and no card.

## Alternatives

- **botdot raises the card itself when the proxy fails.** Rejected for now: the browser's failure is seen inside the bot's computer tools, which reach botdot only through the computer, and a command's failure at the proxy is only the tool's own error. The bot sees both, and a card it asks for carries on its run as every other card does.
- **A yes that lasts for this run only.** Rejected by the owner: the bot's settings show the choice, and it stays until a proxy is set again.
- **The same card on the Boat PC, taking the bot off the account's proxy there.** Rejected: one browser and one forwarder serve every bot on the Boat PC, so its browser would still go through the account's proxy, and a choice per bot there needs a forwarder per bot.

## Consequences

- A bot can go on after a proxy outage within one tap, and the owner sees the change in the bot's settings.
- A bot that was set to none this way goes out from its computer's own address until someone sets its proxy again; nothing sets it back by itself when the proxy answers again.
- On the Boat PC a proxy outage still stops the bot's browser and commands until the owner fixes or changes the account's proxy.
