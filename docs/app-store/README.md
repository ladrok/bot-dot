# Publishing the iOS app on the App Store

How the iOS app ([ADR 242](../adr/242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)) gets from this repository through TestFlight to the App Store and its review ([#1374](https://github.com/ladrok/bot-dot/issues/1374)), in the order the steps are done. The Android app's twin is [docs/google-play](../google-play/README.md). What is here:

| File | What |
| --- | --- |
| [listing-en.md](listing-en.md), `listing-<lang>.md` | The App Store listing texts: English, and one translation for each language the app speaks (step 7) |
| [connect-answers.md](connect-answers.md) | The answers for App Store Connect: App Privacy, age rating, App Review Information, export compliance, the EU trader status |

The privacy policy and the account deletion page are the site's: `https://botdot.app/privacy` and `https://botdot.app/account-deletion`.

## The build

- **Upload:** Actions → iOS release → Run workflow on `main`, with the version (`.github/workflows/ios-release.yml`; [ios/README.md](../../ios/README.md)). It tests the commit, archives the Release build, signs it by hand with the Apple Distribution certificate and App Store profiles ([release signatures](../release-signing.md#the-ios-apps-app-store-connect-key)) and uploads it to App Store Connect; the build number is the run number.
- **Bundle ids:** `app.botdot` (the app, as on Google Play), `app.botdot.notify` (the notification extension), `app.botdot.share` (the share extension), `app.botdot.widget` (the home-screen widget), App Group `group.app.botdot`. They are registered in Certificates, Identifiers & Profiles → Identifiers (a new target's id too, before its first release): the release makes their App Store profiles but registers no id.
- **Export compliance** is answered in the app itself (`ITSAppUsesNonExemptEncryption` false in `ios/project.yml`: only Apple's own encryption), so a build needs no answer in App Store Connect.

## Steps, in order

1. **The Apple Developer account** (the owner): enrolled and active. The team id (ten characters) is in Membership details.
2. **The App Store Connect API key** for the upload: see [release signatures](../release-signing.md), "The iOS app's App Store Connect key". Its four secrets and the certificate's two go in GitHub → Settings → Environments → `release`.
3. **The push key and the relay** (notifications, [ADR 150](../adr/150-iphone-notifications-go-sealed-through-a-project-relay.md)): Certificates, Identifiers & Profiles → Keys → + → Apple Push Notifications service, download the `.p8` once. It goes on the project's relay (`relay/README.md`), never in this repository or a botdot server. Without the relay the app works, but rings nothing while closed.
4. **Create the app.** App Store Connect → Apps → + → New App: iOS, name `botdot`, primary language English (U.S.), bundle id `app.botdot`, SKU `botdot-ios`, full access.
5. **First build.** Run the iOS release workflow (step "Upload" above). After Apple's processing (10 to 30 minutes) it shows under TestFlight → iOS builds.
6. **Internal testers.** TestFlight → Internal Testing → + → a group "Team", automatic distribution on, add yourself. Install TestFlight on the iPhone and accept the invite. Every later upload reaches the group by itself.
7. **Store listing.** App Store → the version → paste [listing-en.md](listing-en.md); add a localisation for each other listing (App Information → Localizable Information → +, then the version's page in that language). Category: Productivity (secondary: Business). Screenshots: the eight of [screenshots/iphone/](screenshots/iphone/) for the 6.9-inch iPhone (1320 × 2868) and the seven of [screenshots/ipad/](screenshots/ipad/) for the 13-inch iPad (2064 × 2752), in their order; **the owner approves them before they are uploaded**. `make ios-store-screenshots` makes them again on a Mac (`scripts/ios-store-screenshots.sh`): the Play screenshots' made-up data (`docs/google-play/screenshots/scene.cjs`, a botdot on 127.0.0.1 for the run, no sign-in) drawn by the app's own screens in simulators made for the run and deleted after it, dark, in U.S. English, the status bar at 9:41 with full battery.

   Each file and the App Store Connect locale it goes in:

   | File | Locale |
   | --- | --- |
   | [listing-en.md](listing-en.md) | `en-US` (primary) |
   | [listing-de.md](listing-de.md) | `de-DE` |
   | [listing-es.md](listing-es.md) | `es-ES` |
   | [listing-fr.md](listing-fr.md) | `fr-FR` |
   | [listing-id.md](listing-id.md) | `id` |
   | [listing-it.md](listing-it.md) | `it` |
   | [listing-ja.md](listing-ja.md) | `ja` |
   | [listing-ko.md](listing-ko.md) | `ko` |
   | [listing-nl.md](listing-nl.md) | `nl-NL` |
   | [listing-pl.md](listing-pl.md) | `pl` |
   | [listing-pt-BR.md](listing-pt-BR.md) | `pt-BR` |
   | [listing-ru.md](listing-ru.md) | `ru` |
   | [listing-tr.md](listing-tr.md) | `tr` |
   | [listing-zh-Hans.md](listing-zh-Hans.md) | `zh-Hans` |
8. **App Privacy, age rating, trader status.** As [connect-answers.md](connect-answers.md) says. The EU trader / non-trader declaration (Digital Services Act) is the owner's own: App Store Connect asks it once per account under Business.
9. **App Review Information.** The demo server and its demo code, and the notes in [connect-answers.md](connect-answers.md#app-review-information). The owner types the demo code into App Store Connect himself; it is not kept in this repository or in botdot's Vault.
10. **Submit for review.** Add the build to the version, Add for Review, Submit. A first review takes one to three days. Release: manual, so the owner picks the moment. 1.0 is in the store since 23 December 2026.

## An update

1. **Build.** Actions → iOS release → Run workflow on `main`, with the new version. The owner approves it once.
2. **Release what waits.** While an approved version waits for its release ("Pending Developer Release"), App Store Connect lets you add no other ([Apple's forum](https://developer.apple.com/forums/thread/132412)).
3. **Add the version.** App Store → + → its number. The texts, the screenshots and the review information come over from the last one.
4. **What's New**, in each language: the titles of the notes in [whats-new/](../../whats-new/README.md) added since the tag of the build in the store (`ios-v1.0-8`) that are about something the iPhone app has.
5. **Submit.** Release: automatically, so that an approved version does not wait and hold up the next one (step 2). Add the build, Add for Review, Submit.
6. **Raise the default version** in `.github/workflows/ios-release.yml` to the one after it. **Build all** uses that default, and App Store Connect refuses new builds of a version that is out.

## Reviewers

Apple's reviewers get the same review demo as Google's ([ADR 216](../adr/216-managed-computers-prepare-in-the-background-and-demo-access-is-explicit.md), [docs/api.md](../api.md#dedicated-review-demo)): a separate managed one-account machine started with a demo code, whose sign-in page takes that code instead of a passkey. Deleting the demo account and "Sign out everywhere" do not touch it, so one reviewer does not lock out the next (#1465).

## What Apple's guidelines ask of this app

| Guideline | How the app meets it |
| --- | --- |
| 2.1 App completeness | A working demo server and code in App Review Information (step 9) |
| 4.2 Minimum functionality | A native SwiftUI app with chats, Needs you, the Board, files, a share extension and notifications, not a web view |
| 5.1.1(i) Privacy policy | `https://botdot.app/privacy` in App Store Connect (App Privacy → Privacy Policy URL), and inside the app: "Privacy policy" under the address screen, before any sign-in, and as the last row of Settings, both in Safari (`Legal.privacyPolicy` in `ios/BotDot/Screens.swift`) |
| 5.1.1(v) Account deletion | Settings → Delete account (`ios/BotDot/SettingsView.swift`), on a managed machine and for every account but the admin's on a self-hosted one; the admin's own account goes when the server is uninstalled |
| 5.1.2(i) Data sent to third-party AI | The full-screen notice before anything goes to the bots (AiNoticeView), in the app and in the share extension, until Continue: the owner's messages, files and what the bots read for them go to the provider of the model each bot uses (Anthropic for Claude, OpenAI for ChatGPT, Mistral, Google, or another provider the owner connects); background work, such as who answers in a group, a group's notes and the weekly review of a bot's memory, can go to the provider of another model of the account; where the server uses Jev, some of it also goes to OpenRouter and TypeSafe; what a bot reads or does in an app the owner connects through Composio goes through Composio, also in scheduled jobs and when the server checks the app by itself; and in a voice conversation what the owner says and the replies also go to ElevenLabs. A phone that accepted the earlier notice, which named only Anthropic and ElevenLabs, is asked once more (`AiNotice.VERSION`), and until then a notification's buttons send nothing either. The Android app, the web page and the desktop app show the same notice |
| 3.1.1 In-app purchase | No purchase in the app and no link or call to action to one. **Kept:** Settings → Subscription opens a managed account's billing page in Safari (ADR 234), shown only on a managed machine. The owner chose to keep it (2026-11-16). Review may reject such a link outside the US; then the row is hidden in the iOS app |
| 4.8 Login services | No third-party or social login: sign-in is a passkey (or the demo code) on the user's own botdot |

## What changes the answers

A new kind of data the app sends, a new third party it talks to, or a new permission changes `ios/BotDot/PrivacyInfo.xcprivacy`, [connect-answers.md](connect-answers.md) and the site's privacy policy in the same pull request, and App Privacy in App Store Connect after it is merged. A new AI provider or new data sent to one also changes the notice (`AiNotice.kt`) and raises its `VERSION`, so that everyone is asked again.
