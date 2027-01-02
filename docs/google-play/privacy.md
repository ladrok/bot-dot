# botdot for Android and iPhone: privacy policy

Last updated: 2 January 2027. This is the privacy policy of the botdot apps: for Android, as published on Google Play (`app.botdot`) and on GitHub (`dev.botdot.app`), and for iPhone, as published on the App Store (`app.botdot`). Where the two differ, the text says so.

## What the app is

botdot is a window onto a botdot server: software you, or someone you trust, run on your own computer or rented server ([github.com/ladrok/bot-dot](https://github.com/ladrok/bot-dot)). The app shows your bots, their chats and your Board, and sends what you type and share to that server. The app needs no separate account with its developer: your account is on the server you sign in to, which botdot's developers run only if you use a managed machine of theirs.

## What the app sends, and where

- **To the botdot server you sign in to.** Your messages to bots and the Chief of Staff, the files, photos and text you share or attach, your answers on cards, and your settings go to that server, and its replies, files and notifications come back from it. The address is the one you type when you connect.
- **Sign-in** happens on the server's own page in your browser with a passkey. The app keeps the session it gets back on the phone. It never sees the passkey.
- **Voice conversation, only if you turn it on.** If you save your own ElevenLabs key in Settings and tap the microphone button in a chat, the app records what you say, while the conversation is going and nothing else, and streams it from the phone to ElevenLabs ([elevenlabs.io](https://elevenlabs.io)) to be turned into text, with a single-use token your server hands out. The key you save in Settings goes only to your server: the app keeps no copy of it and never sends it to ElevenLabs. Your server sends each sentence of the reply to ElevenLabs to be read aloud. The app keeps no recording, and your server keeps no audio. ElevenLabs handles it under your own account and its own terms.
- **The screen of a Boat PC.** If your bots work on a Boat PC and you open its screen, the app connects straight to boat.dev, which hosts that computer, to show it. What you tap and type there while you have control goes to it too.
- **Interactive pages.** A page that one of your bots built as a small site can load from, and send to, any https website while it is on your screen, also as a card on your Board. It can't read your session or the rest of the app, but it can send out what it shows, such as values from your Board, and what you type and do in it. On an iPhone that includes a photo or file you pick in it.
- **Feedback, only if you send it.** Your report, whether it is a bug or a feature request, and the screenshots you add go to your server. Where Feedback to the developers is on, the server passes them on to botdot's developers, with a random id, which app you used and the server's version. A self-hosted server adds a random token that stands for the server; a managed machine adds your account's name and the time you sent it. The developers use them to fix and improve botdot. They may publish the text without personal details and never publish a screenshot. Otherwise they go to the server's admin.
- **Notifications on an iPhone.** Apple delivers them. Unless the server's admin turned this off, your server sends each one through a relay, by default the one botdot's developers run, which passes it on to Apple. Its text is sealed on your server so that only your iPhone can read it. The relay and Apple see the phone's notification address (its device token), the size, and ids that say which chat or card it belongs to. The relay keeps no copy of it. On Android, notifications come straight from your server.
- **Nothing else goes to the developer**, unless botdot's developers run your managed machine: then your account's data is on their server, and your request to delete the account goes to them with its name. The app has no analytics, advertising, crash reporting or tracking of any kind, and no third-party software that sends data anywhere.
- **The server's admin** (you, on your own server, or the person who runs a machine of several accounts) can technically reach everything in the accounts on that machine, as its sign-up page says. What the server then does with your data, including what your bots send to the AI model provider your account uses (Anthropic for Claude, or another one) and to the services you connect, is set by that server and the bots you make there, not by this app.

## What stays on the phone

The session, the server's address, your choice of light or dark and similar settings, and a cache of pictures and files you opened. Signing out removes the session. Uninstalling the app removes the rest too. On an iPhone, sign out before you remove the app: iOS may keep the session and the notification key in its Keychain. Android's backup of the app is off.

## Permissions

- **Internet and network state**: to reach your server and to reconnect when the network changes.
- **Notifications**: to show your bots' new replies and what needs you.
- **Microphone**: only for a voice conversation you start with the microphone button, asked for the first time you tap it. It records only while the conversation goes on, and the conversation ends when you leave the chat or the app.
- **Foreground service and start at boot** (Android only): to keep the connection to your server open, so notifications arrive without a push service of Google or the developer. It shows as an ongoing notification.
- **Installing apps and running without battery limits** (only the Android app from GitHub): to install its own updates when you ask for one, and to keep the connection to your server open in the background.

## Deleting your data

Your data lives on the botdot server, not with the developer, except Feedback you sent to the developers and an account on a managed machine they run. To delete your account and all its data, open Settings → Delete account, or ask the admin of the machine your account is on: they delete it in the admin page. Both erase the account's data, bots and files from the server. Your server also asks botdot's developers to delete the Feedback it sent them; a report already published as a public issue stays, without personal details. An uninstall doesn't ask that: to have yours deleted, write to the developer contact below and say when you sent it and what it said, so that it can be found. On a managed machine (a server a hosting service runs for you), Delete account pauses the account at once and erases it within 7 days. The admin's own account goes when the server is uninstalled. Where off-site backup is on, copies stay longer: at least 14 days after an account is deleted, and after an uninstall until someone removes them from the storage. An uninstall also leaves the server's Boat PCs at boat.dev, with the bots' files on them, until boat.dev removes them, about 14 days after they stop, or whoever owns the boat.dev account they were made with (the admin, or an account's owner who added a key of their own) deletes them there sooner. See [Deleting your botdot account](delete-account.md).

## Children

The app is not meant for children under 18.

## Changes and contact

A change to this policy is published here with a new date. Questions: the developer contact on the app's Google Play or App Store page, or an issue at [github.com/ladrok/bot-dot/issues](https://github.com/ladrok/bot-dot/issues).
