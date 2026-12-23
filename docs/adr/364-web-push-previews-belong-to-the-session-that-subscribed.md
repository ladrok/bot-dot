# ADR-364: Web Push previews belong to the session that subscribed

- **Status:** Accepted
- **Owning task:** [#2296](https://github.com/ladrok/bot-dot/issues/2296)
- Extended to the iPhone app by [#2615](https://github.com/ladrok/bot-dot/issues/2615), which amends [ADR 150](150-iphone-notifications-go-sealed-through-a-project-relay.md).
- Amends [ADR 300](300-an-unasked-messages-answers-are-on-its-notification-and-sent-through-the-chats-own-route.md) for Web Push delivery.

## Context

A browser subscription outlives a front door session. The user can sign out everywhere from another device while the browser is closed.

## Decision

The front door strips any supplied push session header. For signed-in push requests it supplies an opaque fingerprint derived from the session, usable only for equality checks. The account never sees the cookie. The browser registers its subscription under this fingerprint. A Web Push carries a random preview identifier. The service worker asks for its contents through the front door, and the account checks that the original session still owns that subscription. A missing session or a failed lookup displays only the generic botdot name. The front door asks the account to remove the subscription at sign-out. That cleanup is best effort. If it fails, the session check still prevents delivery of message text. The live feed is unchanged.

The iPhone app's device tokens belong to a session too (#2615). `POST /api/push/apns` keeps the token under the same fingerprint, and a sign-out of that session, or of every session of the account, drops it. An iPhone opens its notifications by itself, with no request to the front door, so the phone does its part as well: once it is signed out of its last botdot, it deletes the key its notifications are sealed with. What still arrives then shows "botdot" and "New notification". While it is signed in to another botdot the key stays, as that one seals with it too. The next sign-in makes a new key and registers it.

## Alternatives

Unsubscribing on the device alone cannot cover remote sign-out. Sending a revocation to the account can fail while the account is stopped. A durable queue would leave extra copies of private messages on disk. A key per botdot on the iPhone would let one go without the others, but the notification extension can't tell which botdot sent a push, and app versions already in the App Store have one key.

## Consequences

The browser needs connectivity to retrieve the message. Keep up to 1,000 pending deliveries per account in memory for up to the push lifetime of one day. A restart, eviction or expiry can lose a notification. The message remains in its chat. Old subscriptions without a session need a visit from the signed-in browser to register again. A push queued by a previous version can still contain text. An old worker receiving a new push can show only a generic notification until it updates.

A token registered before #2615 has no fingerprint. It goes only when every session ends, and gets its fingerprint when the app registers again: at its next start, if iOS allows its notifications and the server answers. No app update is needed for the server's part.

For an iPhone the server's cleanup is the only thing that stops the text on a phone out of the owner's hands. It is sent once: if the account's server is stopped or suspended at that moment, the phone keeps its notifications, until "Sign out everywhere" is used again while the server runs or that phone's app is opened, finds its session ended and deletes its key. A session that ends by itself, after 90 days unused, sends no cleanup either. A phone still signed in to another botdot (it holds a session for it, even one that has ended there without the app knowing) keeps its key, so a sign-out that never reached the first botdot leaves that one's text readable there.
