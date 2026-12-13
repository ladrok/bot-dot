# ADR-364: Web Push previews belong to the session that subscribed

- **Status:** Accepted
- **Owning task:** [#2296](https://github.com/ladrok/bot-dot/issues/2296)
- Amends [ADR 300](300-an-unasked-messages-answers-are-on-its-notification-and-sent-through-the-chats-own-route.md) for Web Push delivery.

## Context

A browser subscription outlives a front door session. The user can sign out everywhere from another device while the browser is closed.

## Decision

The front door strips any supplied push session header. For signed-in push requests it supplies an opaque fingerprint derived from the session, usable only for equality checks. The account never sees the cookie. The browser registers its subscription under this fingerprint. A Web Push carries a random preview identifier. The service worker asks for its contents through the front door, and the account checks that the original session still owns that subscription. A missing session or a failed lookup displays only the generic botdot name. The front door asks the account to remove the subscription at sign-out. That cleanup is best effort. If it fails, the session check still prevents delivery of message text. The live feed and iPhone delivery are unchanged.

## Alternatives

Unsubscribing on the device alone cannot cover remote sign-out. Sending a revocation to the account can fail while the account is stopped. A durable queue would leave extra copies of private messages on disk.

## Consequences

The browser needs connectivity to retrieve the message. Keep up to 1,000 pending deliveries per account in memory for up to the push lifetime of one day. A restart, eviction or expiry can lose a notification. The message remains in its chat. Old subscriptions without a session need a visit from the signed-in browser to register again. A push queued by a previous version can still contain text. An old worker receiving a new push can show only a generic notification until it updates.
