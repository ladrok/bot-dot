# Play Console: App content answers

The answers for Play Console → Policy → App content, matching the app as built by `bundlePlay` (ADR 173). A change to the app's permissions or to where it sends data changes these answers in the same pull request.

## Privacy policy

`https://botdot.app/privacy` (the site's page, Kordal/botdot-site; the same URL the App Store and the iPhone app name). [privacy.md](privacy.md) is its source here: a change to one changes the other.

## Ads

No, the app has no ads.

## App access

"All or some functionality is restricted." Add one set of instructions:

- Name: `Demo server`
- Username: `demo` (the sign-in page has only a code; Play's field needs a value). Password: the review demo code (ADR 216), typed in by the owner. It is not kept in this repository or in botdot's Vault.
- Instructions: `botdot connects to the user's own botdot server. Open the app, enter https://demo.botdot.app and tap Connect. On the sign-in page, enter the password above under "Demo access code" and tap Open demo. Read the notice about data sent to AI providers and tap Continue. Open the Chief of Staff and send a message: a bot replies in under a minute. Delete account (Settings) goes through every step on the demo account but keeps it, so the next reviewer can still sign in.`
- Before submitting: the demo server runs a release with #1465 (the demo account survives Delete account and Sign out everywhere), installed with `BOT_DOT_DEMO_CODE_SHA256`.

## Content rating (IARC questionnaire)

- Category: **All other app types** (communication tool).
- Violence, sexuality, language, controlled substances, gambling: **No**.
- Users can interact or exchange information: **Yes** (the user chats with their own bots; group chats and shared rooms with other people of the same server exist).
- Shares the user's location: **No**. Allows purchases: **No**.
- Generates content with AI: **Yes**, bot replies come from the AI model the account uses (Claude or another provider's), through the user's own server.

## Target audience and content

- Target age: **18 and over** only. Not designed for children. No appeal to children.

## Data safety

Data that leaves the phone goes to the server the user signs in to, which the user runs or chooses. Google counts that as collected, so it is declared, not as shared, with one exception: the username of a saved login (**Email address**, below). Three features also connect the phone elsewhere, so what they send is declared as shared too:

- **Voice conversation** (ADR 328): the app streams what the owner says to ElevenLabs, with the owner's own key.
- **The screen of a Boat PC**: it comes straight from boat.dev. After Take control, the owner's taps and typing go there.
- **A bot's interactive page** (ADR 363): it can load from and send to any https website. It can send what it shows (Board values, for example), what the owner types in it and what they do in it.

**Feedback to the developers** (ADR 259), where it is on, goes through the server to botdot's developers: the text the owner writes, the screenshots they add, its kind (bug or feature), a random id, which app it came from and the server's version. A self-hosted server sends them, through a relay the developers run, with a random install token, which stands for the server and not for a person, and the relay can also see the IP address that server sends from; a managed machine sends them with the account's name and the time. The developers are the first party, so it is collected, not shared. They may publish the text, after a person has taken personal details out; never a screenshot.

- Does the app collect or share user data? **Yes**, both.
- Is all data encrypted in transit? **Yes** (HTTPS only: the app allows no plain HTTP connection).
- Can users request deletion? **Yes**, deletion URL: `https://botdot.app/account-deletion` (the site's page; [delete-account.md](delete-account.md) is its source here)

The form asks the purpose of collecting and of sharing apart. Where a type is shared, the purpose of sharing is App functionality alone.

| Data type | Collected | Shared | Optional | Purpose of collecting |
| --- | --- | --- | --- | --- |
| Personal info → User IDs (the account's name) | Yes | No | No | App functionality, Account management |
| Personal info → Email address (the "Username or email" of a login saved in Passwords) | Yes | Yes (the providers of the account's AI models) | Yes | App functionality |
| Messages → Other in-app messages | Yes | No | No | App functionality |
| Photos and videos → Photos (attached to a chat, and Feedback's screenshots) | Yes | No | Yes | App functionality, Analytics |
| Photos and videos → Videos | Yes | No | Yes | App functionality |
| Audio files → Voice or sound recordings (what the owner says in a voice conversation) | Yes | Yes (ElevenLabs, with the owner's own key) | Yes | App functionality |
| Audio files → Other audio files (attached to a chat) | Yes | No | Yes | App functionality |
| Files and docs | Yes | No | Yes | App functionality |
| App activity → Other user-generated content (answers on cards, Board, settings, the passwords of saved logins, Feedback's text, what is typed on a Boat PC's screen or in an interactive page, what such a page shows) | Yes | Yes (boat.dev; the websites an interactive page sends to) | No | App functionality, Analytics |
| App activity → Other actions (taps on a Boat PC's screen or in an interactive page) | Yes | Yes (boat.dev; the websites an interactive page sends to) | Yes | App functionality |

**Email address** is there for the username field of a saved login, which asks for it by name; botdot itself asks for no address to sign in or to reach the owner. It is **Optional: Yes**, as the app works without a saved login. It is **Shared: Yes**, with the providers of the account's AI models, for App functionality (the owner's decision, 2 January 2027). The app sends it to the user's server alone, and that server passes the username on:

- to Bitwarden, where that is connected to keep the logins;
- to the login's own site and the additional sites the owner approved for it: when a bot signs in or calls an API with it, and when botdot does so itself for a script job, a Board tile, a project's card or something a bot waits for;
- to the computer the bot works on (a Boat PC is at boat.dev), and to another server, in a file the owner approved there;
- to the AI model provider of a bot that may use the login, and of the Chief of Staff, which can list the username of every saved login. botdot does not give the model the password, and blanks it in the answers of its own login tools; that is a safeguard, not a guarantee;
- to the off-site backup, where the server's admin or operator turned it on, encrypted before it leaves the server.

The reason for Yes is the Chief of Staff's list: it reaches the Chief's AI model provider without the owner doing anything for that login, also for a login no bot may use. Google leaves out a transfer that follows from a specific action of the user, where they reasonably expect it, and that does not fit here. Its other exception, the in-app AI notice, does not fit either: the notice does not name saved logins. The other places would not need a Yes: the owner let a bot use the login, connected Bitwarden or approved the place, and the backup's storage only keeps an encrypted copy for the server, as a service provider does.

**Analytics** is there for Feedback alone: Google's definition of it includes "to diagnose and fix bugs or crashes". The app has no usage analytics.

Videos and audio files are collected only as files the owner attaches to a chat or shares into botdot from another app, through Android's own file picker and share sheet, which take a file of any type; they go to the user's own server like any other file. Attaching is optional, so both are **Optional: Yes**. The app has no camera code and does not ask for the camera. It has microphone code for one thing, the voice conversation (ADR 328, `RECORD_AUDIO`, asked for at the first tap on the microphone button and not at install): while the owner has a conversation going, the app streams what they say to ElevenLabs' speech to text with a single-use token the owner's server minted from the owner's own ElevenLabs key; that is why voice recordings are **Shared: Yes** (to ElevenLabs, the owner's own service and account), still **Optional: Yes** (the owner turns it on by saving a key and tapping the button) and processed **ephemerally** (the app keeps no audio, and the server keeps none). The manifest says the microphone is not required (`uses-feature required="false"`), so the app installs on a device without one. Review these answers in Play Console before the release that brings the voice button.

Not collected: location, contacts, calendar, health, financial info, web history, device IDs, crash logs, diagnostics, and audio the app keeps (it records only for a voice conversation, and keeps none). Processed ephemerally: No, for every type above, videos and audio files included: the user's server stores what is attached, and nothing shows that boat.dev or a website keeps what reaches it in memory only; the one exception is what the owner says in a voice conversation, which is processed ephemerally. Data is processed by the user's own server and the services named above. That server also sends what the bots work with to the providers of the account's AI models (Anthropic, OpenAI, Mistral, Google, or another one the user connects) and, where its admin or operator turned Jev on, short texts to OpenRouter and TypeSafe. Where the user connects an app through Composio, it sends Composio what each action in that app needs, and reads some connected apps through it on a timer. None of this is declared as shared, except the username of a saved login: see the decision below. On a server the user or someone they trust runs, the developer gets only Feedback to the developers. On a managed machine that botdot's developers run (ADR 154), the account's data is on their server, and a request to delete the account goes to them with its name.

**Not declared as shared (the owner's decision, 2 January 2027): what the server sends to AI providers, OpenRouter, TypeSafe and Composio.** The one exception is the username of a saved login, declared as shared under Email address above. Google counts a transfer from the developer's server to a third party as sharing, but leaves out two kinds, and the decision rests on both:

- **An action the user starts and expects to share data:** a message to a bot on a model they chose, or an action in an app they connected through Composio.
- **A prominent in-app disclosure and consent** that meet Google's User Data policy: the AI notice, which names the AI providers, OpenRouter, TypeSafe and Composio. This is the basis for what no single action of the user starts: background work (such as scheduled jobs, who answers in a group, a group's notes and the weekly memory review), what Jev is asked, the timed reads through Composio, and what a bot does in such an app in a scheduled job.

**Before submitting:** do not submit the form with this left out until the Android version that shows the AI notice is live, and no version without it is still distributed on the production, open or closed testing tracks. Google's form covers every version on those tracks; one that is only on internal testing needs no form.

The timed reads through Composio, and an action in such an app that a bot takes in a scheduled job, start without a single action of the user. They rest on the notice, which says that Composio gets them, and on the user having connected the app.

## Foreground service (Android 14+)

Play Console → App content → Foreground service permissions. Type: **Special use** (`FOREGROUND_SERVICE_SPECIAL_USE`), subtype as in the manifest.

- Description: `botdot keeps one open connection (server-sent events) to the user's own self-hosted botdot server, so a bot's reply or a request that needs the user's approval shows as a notification within seconds. A self-hosted server cannot use Firebase Cloud Messaging without a relay run by the developer, which would route every user's notifications through a third party. The service starts when the user signs in, shows an ongoing notification for as long as it runs, and stops when the user signs out.`
- User impact if deferred: `Notifications would arrive minutes to hours late: approvals a bot waits for would block its work.`
- Video: a screen recording of under a minute: sign in, the ongoing notification appears, send a message to a bot, lock the phone, the bot's reply arrives as a notification, tap it, the chat opens. Made by the **Play video** workflow ([README](README.md#making-the-foreground-service-video)); upload it to YouTube as Unlisted and paste the link.

## Other declarations

- News app: No. Government app: No. Financial features: None. Health: None.
- COVID-19 contact tracing: No. Data safety for kids: not applicable (18+).
