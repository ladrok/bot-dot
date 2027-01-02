# App Store Connect: the answers

The answers for App Store Connect, matching the app as `ios/project.yml` builds it and its privacy manifests (`ios/BotDot/PrivacyInfo.xcprivacy`, `ios/BotDotShare/PrivacyInfo.xcprivacy`). A change to what the app sends, or to whom, changes these answers in the same pull request. `node --test test/app-store.test.js` checks that App Privacy names every data type the manifests declare.

## Privacy Policy URL

`https://botdot.app/privacy`

## App Privacy

Data leaves the iPhone for the botdot server the user signs in to: their own, or a machine that gives them an account. Apple counts that as collected by the developer where the developer runs the machine, so it is declared, linked to the user, for App Functionality only, never for tracking. Three features also connect the iPhone elsewhere. The screen of a Boat PC comes straight from boat.dev: after Take control, the owner's taps and typing go there. A bot's interactive page can load from and send to any https website (ADR 363): it can send what it shows, what the owner types in it and what they do in it. Both are declared as Other User Content, the taps too: they are input to that computer or page, not a record of how the app is used, so Usage Data is not declared. The third is a voice conversation (ADR 328), which the owner turns on by saving their own ElevenLabs key and tapping the microphone button: while it goes on, the app streams what the owner says from the phone to ElevenLabs' realtime speech to text, with a single-use token the owner's botdot mints from that key, and the botdot sends each sentence of the reply to ElevenLabs to be read aloud. Neither the app nor the botdot keeps the audio; ElevenLabs handles it under the owner's own account.

- Do you or your third-party partners collect data from this app? **Yes.**
- Used for tracking? **No**, for every type. No tracking domains.

| Data type (App Store Connect) | Manifest key | Linked to the user | Tracking | Purpose |
| --- | --- | --- | --- | --- |
| User Content → Other User Content (messages to bots, answers on cards, settings, the passwords of saved logins, what is typed and done on a Boat PC's screen or in an interactive page, other files picked there, what such a page shows) | `NSPrivacyCollectedDataTypeOtherUserContent` | Yes | No | App Functionality |
| User Content → Photos or Videos (picked or shared into a chat, picked in an interactive page, and Feedback's screenshots) | `NSPrivacyCollectedDataTypePhotosorVideos` | Yes | No | App Functionality |
| User Content → Audio Data (what the owner says in a voice conversation, streamed to ElevenLabs' speech to text) | `NSPrivacyCollectedDataTypeAudioData` | Yes | No | App Functionality |
| User Content → Customer Support (the text of a Feedback report) | `NSPrivacyCollectedDataTypeCustomerSupport` | Yes | No | App Functionality |
| Contact Info → Email Address (the "Username or email" of a login saved in Passwords) | `NSPrivacyCollectedDataTypeEmailAddress` | Yes | No | App Functionality |
| Identifiers → User ID (the account on the botdot) | `NSPrivacyCollectedDataTypeUserID` | Yes | No | App Functionality |

Not collected: other contact info, health, financial info, location, sensitive info, contacts, browsing and search history, purchases, usage data, diagnostics, device ID. The push token goes to the user's botdot and, with the sealed notification, through the project's relay to Apple (ADR 150): it is sent to deliver the notification and not kept. The relay can also see the IP address the botdot sends from. Where Feedback to the developers is on, a report goes through the botdot to its developers (ADR 259): the text the owner writes, the screenshots they add, its kind (bug or feature), a random id, which app it came from and the botdot's version. A self-hosted botdot sends them with a random install token, which stands for the botdot and not for a person, and the Feedback relay can also see the IP address that botdot sends from; a managed machine sends them with the account's name and the time. Apple's exception for optional forms does not cover it, as the form does not show the owner's name beside what is sent.

## Age Rating

All questions **None** or **No**, except:

- Unrestricted web access: **No** (links open in Safari).
- User-generated content / messaging: **Yes**, the user chats with their own bots, and with other people of the same botdot in shared rooms and groups.
- AI-generated content: **Yes**, bot replies come from the AI model the account uses (Claude or another provider's), through the user's own botdot; in a voice conversation the reply is read aloud by ElevenLabs.

Then pick the age rating Apple proposes, at least **18+** (the service's terms are for adults).

## App Review Information

- **Sign-in required:** Yes. User name: `demo` (the form has only a code; Apple's field needs a value); password: the review demo code, typed in by the owner. Not kept in this repository or in botdot's Vault.
- **Before submitting:** #1465 (the demo account survives Delete account and Sign out everywhere) is merged and on the demo server.
- **The demo server** must be up at `https://demo.botdot.app` before submitting, installed with `BOT_DOT_DEMO_CODE_SHA256` (ADR 216). The notes below name that address: change both together.
- **Contact:** the owner's name, phone and email.
- **Notes:**

```
botdot is the iPhone app for a botdot server, where the user's AI bots run. The app shows nothing without a server, so we run a separate demo server for review.

1. Open the app, enter the address https://demo.botdot.app and tap Connect.
2. On the sign-in page that opens, enter the code from the password field above under "Demo access code" and tap Open demo. (The page may ask once to accept the terms.)
3. Read the notice about data sent to AI (guideline 5.1.2(i)) and tap Continue.
4. Open the Chief of Staff and send a message: a bot replies in under a minute. Home shows the bots, Needs you and the Board.

Account deletion (5.1.1(v)): Settings, Delete account. On the demo account it goes through every step but keeps the account, so the next reviewer can still sign in.

The app has no in-app purchases and sells nothing. Sign-in is a passkey on the user's own server, not a third-party login.
```

## Export Compliance

Answered in the app: `ITSAppUsesNonExemptEncryption` is false in `ios/project.yml` (the app uses only Apple's encryption: HTTPS, the Keychain, CryptoKit to open a notification's seal), so a build asks nothing. If App Store Connect asks anyway: uses encryption **Yes**, qualifies for an exemption **Yes** (only standard encryption within Apple's operating system).

## Content Rights

Does the app contain, show or access third-party content? **No**: what it shows is the user's own bots' work on the user's own server.

## Digital Services Act (EU)

The trader / non-trader status is the owner's own declaration (App Store Connect → Business → the account). The app is free and botdot sells no hosted service at launch, so whether the owner is a **trader** is theirs to decide (a trader's address, phone and email are then shown on the EU App Store). The owner decides and fills it in.

## Pricing and Availability

Price: **Free**. Availability: all countries and regions where the owner can publish. Not for Apple silicon Macs: off (a Mac uses the desktop app).
