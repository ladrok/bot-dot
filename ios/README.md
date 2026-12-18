# The iOS app

Native SwiftUI on the Android app's shared data layer ([ADR 242](../docs/adr/242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)): every rule, parser and call to botdot is Kotlin in [`android/shared`](../android/shared), which the app links as `BotdotShared.xcframework` (SKIE turns a Flow into an AsyncSequence and a suspend function into `async`). Swift draws the screens and nothing else.

**Build and test** on a Mac with Xcode, XcodeGen (`brew install xcodegen`), a JDK 21 and the Android SDK (the shared layer is built by Android's Gradle; it finds the SDK as `sdk.dir` in `android/local.properties`, or in `ANDROID_HOME` or `ANDROID_SDK_ROOT`): `make ios` builds the framework (`./gradlew :shared:assembleBotdotSharedDebugXCFramework`, a Debug build: it links in seconds where Release takes minutes), makes `BotDot.xcodeproj` from `project.yml` (the project is not in git) and builds and tests the app in an iPhone simulator (the first iPhone on iOS 26 or later; `IOS_SIMULATOR=<its UDID>` picks one, `xcrun simctl list devices` shows them). No Apple account is needed: a simulator build is signed ad hoc ("Sign to Run Locally"), so its Keychain and App Group entitlements apply, and a device build is not signed. CI does the same on GitHub's Mac (`.github/workflows/ios.yml`) and keeps a screenshot of the app in the simulator.

**Release to TestFlight** (#1365, #1409): Actions → iOS release → Run workflow, on main, with the version testers see (`.github/workflows/ios-release.yml`). It runs this workflow's tests on the commit, then `scripts/ios-archive.sh --upload`: the shared layer's Release framework (`:shared:assembleBotdotSharedReleaseXCFramework`), the project from `project.yml` with that framework (`project-release.yml`, not in git), the Release configuration archived for a device and signed by hand with the Apple Distribution certificate and an App Store profile per app and extension target (`scripts/ios-profiles.js` finds or makes them with the App Store Connect key; automatic signing would want development profiles, which need a registered device), with the production push service, and the build uploaded to App Store Connect. Its build number is the workflow's run number, and the tag `ios-v<version>-<build>` marks the commit. The key and the certificate are secrets of the `release` environment ([release signatures](../docs/release-signing.md#the-ios-apps-app-store-connect-key)); without the key the run archives unsigned and uploads nothing. `scripts/ios-archive.sh --export` signs the same way on a Mac and keeps the `.ipa`, uploading nothing. `scripts/ios-archive.sh --unsigned` (`IOS_VERSION=1.0 IOS_BUILD=1`) is the same archive without an Apple account, which `ios.yml` runs when a change touches what it is made of.

**Words** come from the same dictionary as Android's ([ADR 108](../docs/adr/108-the-interface-speaks-english-or-polish-from-one-dictionary-the-server-hands-out.md)): Swift writes `tr("Saved")` (`BotDot/I18n.swift`), which is the shared layer's, and their Polish is in `lib/i18n/pl/android.json` with the Android app's.

**Calling Kotlin from Swift.** A shared `suspend` function the app calls carries `@Throws(Exception::class)`: Kotlin/Native hands Swift only the exceptions a function declares, and any other ends the app (a sign-out without a network did). Add it to each one the app starts calling. A shared type the app hands to its own async calls is marked `@unchecked Sendable` in `BotDot/SharedSendable.swift`.

**A fake botdot for the shared tests.** `Api` takes a Ktor engine of its own (an `internal` constructor), so a test in `android/shared/src/commonTest` answers its requests with Ktor's `MockEngine` (`io.ktor:ktor-client-mock`), on Android's host and in the iOS simulator alike: `NeedsDeskTest` does. It also unblocks the fake-server tests that were skipped earlier.

## Layout

```
project.yml       the Xcode project: the app, its notification extension and its tests; iOS 26 and later
BotDot/           the app (app.botdot): the address and sign-in screens, Home (HomeView: Needs you, with Allow and No
                  on a permission, the Board's numbers with note tiles (BoardCards, the shared BoardGrid), "All" or
                  "Waiting on me", the bots and groups as keys in sections in the owner's order (KeypadView.swift:
                  KeySections, QuietKey), a category folded by a tap on its heading, a key that says Needs you opening
                  what waits, press, hold and drag a key to its place, the catch-up line over the Chief's field, pull to refresh), Needs you (NeedsYouView: the shared
                  layer's cards, NeedsDesk, with their buttons), a bot's chat (ChatView: its replies' Markdown, the live
                  feed, send, Stop, waiting messages with Steer, notes waiting, watches, folds (ChatParts), the empty chat, files from Photos and Files, a failed send back in the box; a file
                  path in a reply opens in the viewer, MarkdownView(paths:); quick-answer choices and question boxes,
                  QuestionsBox, under the reply that asks, each answering its run), the Chief's chat (ChiefView: its
                  conversations and the latest three under its header, what each message is about, 👍/👎 under the Chief's unasked messages, a bot's
                  suggestion with Approve and Decline, question boxes under its newest reply), one message box for all
                  (Composer), a group's chat (GroupChatView: each member's reply under its own name, which opens its
                  chat, with its step line and when it ended and how long it took, a tapped answer with its question
                  above it, who had nothing to add and who got no turn, "@all" marked in the box and the bubble, the
                  members at work with Stop all, who is next, Go on and Stop here, waiting messages,
                  the plan dock, question boxes; its title opens the members panel, GroupPanelView: name, members,
                  notes, delete); in all three a reply's pictures show as themselves and its other files as chips,
                  each opening in the viewer (ReplyFilesView, the shared ReplyFiles),
                  Passwords (VaultView, from Home's ⋯ menu: the entries in their categories, which fold, a search over
                  a list longer than eight, a login's editor, Bitwarden's unlock), Files (FilesView, from Home's ⋯
                  menu: a bot's or the Chief's places and folders, sort, search, upload from Photos or Files, a new
                  folder, rename, keep in mind, share, delete), the document viewer (ViewerView: text and code with line
                  numbers, a CSV as a table, the rest in QuickLook), a bot's computer screen (ScreenView: the shared
                  layer's ScreenStore, noVNC in a WKWebView with the session's cookie, Take control and I'm done, opened
                  from Home's ⋯ menu), a bot's settings (BotSettingsView: icon, colour, name, assignment, pinned, its
                  Browser on a server from before every bot has a computer, with Advanced its place of its own (this
                  machine, the Boat PC, its own PC) and its machine on the Boat PC, each move asking about its files,
                  a move's progress with Try again, See its screen on this machine (ScreenView has no Boat PC or own PC page yet), its skills with where each comes from and the ones
                  every bot has, its Files, May message on a server from before every bot may, other bots asking it,
                  shared rooms and who may mention it, Undo last change, its key, with Advanced its model;
                  BotSettingsDesk saves each change by itself), Settings (SettingsView:
                  Apps, Models (ModelSettingsView: Selected models with the Default model, its Reasoning level, the
                  Background model and Refresh model list, a picker searched from a dozen models on, and the bots with
                  their own model or level, each opening its settings), Proxy (ProxyView, ProxiesDesk), Appearance (Look:
                  System, Light or Dark, kept on the phone), language, Computer, Usage with tokens and Custom days,
                  Backups with Download, Accounts and keys (AccountsKeysView), Updates with When, Update now and What's new, Notifications, the
                  Subscription of a managed account, Feedback to the developers, Sign-ins, Advanced, Version, the
                  address; AppSettingsDesk), Settings →
                  Computer (ComputerSettingsView: the account's own boat.dev key, Where, Size, the own PC with its line to
                  paste, polled every 3 s while open; ComputerDesk and ComputerSection), Apps (AppsView: the Composio key, the connected apps and who
                  uses them, search, Connect opening the sign-in in Safari, your own MCP servers with Bots… and Remove; AppsDesk), the Board (BoardView: BoardDesk's tiles, taps and Building cards), shared
                  rooms (RoomsView: RoomsDesk's list, a room's chat and its settings), the account's parts (AccountViews:
                  Delete account, Feedback, the paused account), What's new once after an update (WhatsNewSheet),
                  projects (ProjectView, from Home's switch of spaces, and while one is not running its setup instead,
                  CompanySetupView, with the Chief or by the About and Team steps of SetupStepsView; a project's page with its board (with overview-board
                  also Needs you, Current work, Blockers and Latest replies as its tiles, ADR 245, and its teams behind
                  Team, ADR 238), its cards, Tidy,
                  its teams with the lead first and their panel and chat, its own bots with Add bot, the Files tile and
                  its default chat; ProjectSettingsView behind the gear: name, colour, site or idea, sources (a link
                  or files added, one taken off), the folder with Open, the Vault logins, Project Manager, the teams
                  (New team; Edit: name, bots, lead, Delete team), ✕ and Add bot, project updates or each lead's
                  report rhythm and the morning standup, Never without asking, Time, Archive and Delete project),
                  answer views in replies (AnswerView: a ui fence drawn from the catalog, AnswerLayout, AnswerText,
                  AnswerData, AnswerCharts, AnswerMedia; AnswerInputs: inputs, buttons, links and copy, with one Send,
                  posting the owner's own message in the newest reply's views, "Sent: …" or "Not sent" under an older
                  one; AnswerLive: a tile's live numbers; what is drawn and sent is the shared ViewDraw's and ViewForm's),
                  bots drawn by FigureView, and tr(). Home's ⋯ menu opens Settings, Apps, each bot's
                  settings, Feedback and Delete account
BotDotNotify/     the notification service extension (app.botdot.notify): opens a push's seal (Seal.swift, CryptoKit) with the
                  key in the shared Keychain group (PushKey.swift) and shows botdot's words and buttons; no shared layer
BotDotWidget/     the home-screen widget (app.botdot.widget, ADR 301): the heads that wait and the Chief's line, as the app
                  keeps them in the App Group (WidgetShelf, the shared layer's WidgetFollow), read again four times a day
BotDotTests/      XCTest: Swift reaches the shared layer and gets the Android app's answers, a project's board draws; the
                  extension's opener reads the seals the server made (test/fixtures/push-seals.json)
```

The app and its extension share the App Group `group.app.botdot` and a Keychain access group, for the session and what a push needs.

## Notifications

ADR 150: a botdot that announces `apns-push` (by default; its admin can turn it off with `BOT_DOT_PUSH_RELAY=off`) gets this phone's APNs token and a 32-byte key the app makes and keeps in the shared Keychain group (`POST /api/push/apns`, after the permission, asked when Home first shows such a botdot). Each push comes through the project's relay as "botdot" / "New notification" with a seal; the extension opens it and shows the real title and body, with the buttons the server named (`buttons`: Reply on a chat's, Decline and Approve on a card's), registered as a category of their own. A tap or a button goes to `Notifications.swift`, which asks the shared layer (`PushNotices`) what it opens and sends: a chat (the hook `AppModel.chatToOpen`, for the chat screen), else Home, where Needs you is. Opening the app clears what was delivered. Signing out removes the device.

A simulator gets no push from Apple without the team's key. `xcrun simctl push <udid> app.botdot <payload.json>` delivers one as the relay sends it (`{ "aps": { "alert": …, "mutable-content": 1, "thread-id": … }, "sealed": … }`), and the extension opens it when the seal was made with this simulator's key. A real device build needs the App ID `app.botdot` with Push Notifications and a provisioning profile with `aps-environment` (relay/README.md).

## Android's screens on iOS

Every screen of the Android app (`android/app/src/main/java/dev/botdot/app/ui/*Screen.kt`, the routes of `MainActivity`'s
NavHost, its settings panels and its dialogs), and the iOS view that draws it or the ticket of [#1355](https://github.com/ladrok/bot-dot/issues/1355)
that builds it. A screen added on Android adds its row here. "Left" is part of #1372 that is not built yet.

| Android | Opened from | iOS |
| --- | --- | --- |
| `ConnectScreen` (`connect`) | first run, ⋯ | `AddressView` |
| `SignInScreen` (`sign-in`) | the front door asks | `SignInView` |
| `PausedScreen` (`paused`) | an account the admin paused | `PausedView` |
| `ModelSetupScreen` (`model-setup`) | the first run, while botdot asks for it (`SetupInfo.opensModelSetup`) | `ModelSetupView` in Home's place: the OpenAI project key, ChatGPT with its models to use, Mistral, Google, custom connections and Claude's settings, Other and Unavailable connections, the Chief's name (`ModelConnectionsDesk`) |
| `HomeScreen` (`home`), `HomeParts` | start | `HomeView`, with search (the members' turns in groups too): Home as `KeypadSections` (`KeySections`, `QuietKey` in `KeypadView.swift`), "Waiting on me", keys that open what waits, the catch-up line (`CatchUpRow`) and note tiles in `BoardCards` |
| The wide layout: `ListPanel`, `ListWidth` (`ListGrip`), `HomeMain`, `SettingsPanel`, `SpaceRail` (`MainActivity`) | a window from 600 dp (an unfolded phone, a tablet) | from 600 points of a regular iPad window (`WideLayout`, the shared `Keypad.home`) the list beside the chat (`WideSplit` in `WideHome.swift`, `ListColumn`): the Board, the Chief and Needs you, then the pages as rows with their status lines, what a row shows by the list's width (the shared `ListWidth`), its edge dragged or tapped twice (`ListGrip`, kept in `Settings.listWidth`); a row opens its chat in place of the one beside it, the Chief's below them all. Up to 840 points the list hides and comes back (`ListToggle`); from 840 Home's page is below the rest (`HomePageView` in `HomePage.swift`): the Board, then Today with Needs you and Activity (the shared `HomeTab`, `TodayRuns`). The rail and the settings panel beside the chat (the shared `SettingsPanel`) are left (#2415) |
| `NeedsYouScreen` (`needs`) | Home's Needs you, the Board | `NeedsYouView`, with Open chat on a bot's plan for the Chief, and on a login's card the logins saved for other websites (each used after a second question, `OtherLoginConfirm`), what a save replaces and Pick its file |
| `DashboardScreen` (`dashboard`), `TileBlocks`, `BlockKit`, `AppCard` | Home's Board cards | `BoardView` with table and picture blocks (`BoardBlocks`), the colour wheel (`ColorWheel`), drag to move, the Building cards of the apps the Chief builds with Stop, Dismiss and Try again (`BuildingCard`, ADR 354, ADR 360), a tile's alert bell, with its words in the tile's pop-up and its change sheet (ADR 303), and an interactive page's tile as its app (`AppCardView`, ADR 353: the page in its card as high as it says, its data kept by the shared `AppDesk`, with Open full screen, Change it…, Versions, Reset its data… and Remove from Board) |
| `InteractivePage`, `PageBlocks` | a page tile, a chat's page link | `ViewerView`: a page in Markdown, an interactive page in its own isolated frame with Full screen, Versions and Download (`InteractivePageView`), from a page tile or a chat's page chip, a page's blocks (`PagePartsView`), read again while it is open; an app's page is the same app as its card (`AppHold`, ADR 353) |
| `HomeTilesSheet` | holding Home's Board cards | `HomeTilesView` |
| `WhatsNewDialog` | after an update | `WhatsNewSheet` |
| `FeedbackDialog` | Home's ⋯ | `FeedbackView`, with My reports (`MyReportsView`), and the Fixed notice once after What's new (`FixedNoticeSheet`) |
| `ChiefNameQuestion` | the first run | the alert in `HomeView` |
| `SettingsScreen`: Delete account | Settings | `AccountDeletionView`, from Home's ⋯ until Settings is there |
| `RoomsScreens`: `RoomsScreen`, `RoomChatScreen`, `RoomSettingsScreen` (`rooms`, `room/{id}`, `room/{id}/settings`) | Home's Rooms row | `RoomsView`, `RoomChatView`, `RoomSettingsView` |
| `CompanyScreen` (`company`) with `CompanyHome`, `CompanyAbout`, `CompanyTeam`, `CompanyGoals`, `CompanyTodo`, `CompanyCalendar` | a project's space | `ProjectView` and `CompanySetupView` (the row below), with a setup started without the conversation its About and Team steps (`SetupStepsPage`: the questions with their chips, the stories, the delivery date with its presets and calendar, the review with the SWOT; the bots' cards with Routines, Asks first and Connect, Add existing bot, the starter board, Create N bots), its To-do (`TodoPanelView`) with its week plan and decisions, a row swiped to tick or delete, a day or rhythm read from the end of Add a task's words with × to keep them as text, its calendar tile and month (`CalendarTileView`), the Chief's suggested bot and New team (`ProjectTeamTiles`) |
| `SpaceSwitch` (the rail and sheet of spaces), `ProjectTree`, `ProjectSettings`, `ProjectOverview`, `ProjectCardsRow`, `ProjectChatSheet`, `ProjectCreation` | the spaces | `ProjectView` (with overview-board the Overview's tiles on its board and the teams under Team, `ProjectTeamView`, ADR 238), its Overview page (`ProjectOverviewView`, without it), each Overview row with its head (`OverviewHead`), a card or an overview tile on the canvas with "{n} more" for the lines it hides (`FitLines`), `ProjectSettingsView`, `CompanySetupView`, an arranged board as one column in the canvas's reading order where the canvas would be drawn under 0.8 of its size (`BoardCanvas.column(width)` on the board's measured width, never the size class: ADR 147, ADR 273) and, from 960 wide, the canvas itself, a tile moved or resized by a long press and a drag (`BoardCanvasView`), zoomed in by two fingers; each card, goal and New card fills its tile; a long press on a board never arranged starts the canvas (ADR 130); the check-in and the monthly review (`CheckinCard`, in the days tile and the flow); a goal's Change and Remove (`GoalCard`, `GoalAskSheet`); a chip per team under the title (`TeamChipsRow`, #1513); the pencil on a titled tile (`CardPencil`, ADR 276) with its chip above the message box and the tile's name above the message; New bot in Add bot |
| `BotChatScreen` (`bot/{id}`), `EmptyChatUi` | Home's rows | `ChatView`: Reply to a task, "@" mentions and Quote, Steer, a task's steps, a reply's page chips and "Learned" chips; its top bar (head and name to its settings, Files, Its screen, Scheduled jobs with a dot), the empty chat with its jobs (`EmptyChatView`), notes waiting with Run now, what it watches with ✕, steered messages, a message from a bot or the Chief, a reply between bots and a long reply folded (`ChatParts`, the shared `ChatParts`), a card's unsent answers kept (`QuestionsBox`, `CardDrafts`); from a row of Current work, "About …" above its box with "Ask about this work…", kept with the bot's draft (`CardPointer`, ADR 337) |
| `AnswerViewUi`, `AnswerCharts` (a reply's `ui` fence, ADR 264) | the replies of a bot's chat, the Chief's, a group's and a room | `AnswerView` and, one file per group, `AnswerLayout`, `AnswerText`, `AnswerData`, `AnswerCharts` (Swift Charts, with Data) and `AnswerMedia`, from the catalog `AnswerViewsLoad` asks of a botdot with `ui-catalog`; `AnswerInputs` (inputs, buttons, links, copy, with one Send in `AnswerView`, wired in each chat by `viewReply` from the shared `ViewChats`) and `AnswerLive` (a tile's live numbers, with `ui-live`); and `AnswerTail` (tree, calendar, kanban, heatmap grid, alert, empty state, countdown in the phone's own zone, poll and quiz, from the shared `ViewTail`) |
| `PlanDock` | a chat at work | `ChatPlanDock` in a bot's chat and the Chief's, `PlanDock` in `GroupChatView` |
| `ChiefScreen` (`chief/{id}`), `MailDraft`, `PreparedCard`, `FactsCardView` | Home | `ChiefView`, with the mail draft card and its action chips (`MailCardView`, with From, Sending…, Maybe sent and why a send failed when botdot sends it, `prepared-actions`), a prepared card as data (`PreparedCardView`), the "Remember these" card (`FactsCardView`), the cards a message names (`NamedCardsView`), steered messages, quick answers sent with the message's `answerKey` and put away with ×, the questions' quick answers, a reply's page chips and the latest earlier chats under the header (`RecentChatsRow`); its chat counts as read only while it is loaded and on screen (`ChiefDesk` with `HomeStore.reading`); here and in a bot's and a group's chat the "New" line, placed before the chat counts as read, and a search match or a question opening the chat at its message, a group's fold opened (`NewReplies`, the shared `ChatJump`) |
| `GroupChatScreen` (`group/{id}`), `GroupSettingsScreen` | Home's group rows | `GroupChatView` (a member's name opening its chat, its step line and footer, the faint "had nothing to add" and no-turn lines, Stop here, "@all" marked in the box and the bubble from `MentionBox.marks` and `tints`, a questions card keeping its unsent answers through `QuestionsBox(of:)` and the shared `GroupReplyView.questionsOf`), `GroupPanelView`; a new group from a bot's chat, its "+" (`NewGroupSheet`) |
| `ProjectUpdateCardUi` (with `BlockKit`'s levels) | a project update in a bot's chat or the Chief's | `ProjectUpdateCardView`: the head with Board, the status pills, and unfolded Needs you (Open card, Open chat or Reply, faded once it no longer waits), Blockers, Goals, Done, In progress, Decisions, Latest replies and the faint line; what each row does is the shared `ProjectUpdateCard` (`need`, `blocker`, `row`), where it opens Home's `ProjectUpdateWays` |
| `FilesScreen` (`files/{id}`), `DocumentViewer`, `FileMentionsUi` | chats, settings, Home's ⋯ | `FilesView` with Move to… and Copy to… (`CarryView`), Select with All and the bar of Move, Copy, Share and Delete, Upload folder, the grid with pictures as themselves, New project and a project's Bots… and Delete project in the place menu; `ViewerView` with an HTML file rendered in its sandboxed frame (ADR 281), Export…, Keep up to date and On Board on a page (`PageBarView`), and Save to Google Docs in Export…; a bot's files and folders under "@" in its chat (`Composer`) |
| `VaultScreen` (`vault`) | Settings | `VaultView`, from Home's ⋯: Bitwarden's setup, unlock, Sync and Lock, ＋ File, ＋ SSH key with its public key to copy, a GitHub App's key, who may use a card, an identity, a key or a file, and Remove the file |
| `SettingsScreen`: Accounts and keys (`ClaudeSettings`, `ChatgptControls`, the OpenAI project key, Mistral, Google, `ProviderSettings` with `ProviderSetupForm`, `CustomResponsesControls`) | Settings, Models | `AccountsKeysView`: Claude's subscription, sign-in with the pasted code, Sign out, the Anthropic API key, ChatGPT (`ChatgptControls`: Continue with ChatGPT in Safari and the address pasted back, Check connection, Sign out, Allow background work) with the OpenAI project key, Mistral's key, the Google sign-in, other providers (`ProvidersSection`) and custom connections (`CustomConnectionsSection`) (`ModelConnectionsDesk`); the iPhone doesn't catch ChatGPT's redirect itself, as Android does (ADR 346): Safari is in front |
| `SettingsScreen` (`settings`), `BotSettingsScreen`, `ChiefSettingsScreen`, `JobsScreen`, `SkillsConnectorsScreens` (`skills`, `connectors`), `PagesScreen` (`pages`), `StorageScreen` (`storage`), `KeypadView` | Home, a chat's settings | `SettingsView` with Appearance, Proxy, Backups, Updates' When and Update now, Notifications, Feedback to the developers, Sign-ins and Version (#2333), with Models (`ModelSettingsView`: Selected models, Background model, Bots with their own model or level), Settings → Computer with the boat.dev key, Where, Size and the own PC (`ComputerSettingsView`, Android's `BoatKeyControls` and `OwnPcSettings`), `BotSettingsView`, Home's keys (`KeypadView.swift`), a bot's scheduled jobs (`JobsView`), every bot's pages (`PagesView`), a bot's Apps, Pages, Always approved, Rules you lifted, where its computer is, its own place and machine, a move's progress, See its screen, its skills in detail, Files, May message and its proxy in its settings, Duplicate in a bot's settings (`DuplicateSheet`), Skills (`SkillsView`), Storage (`StorageView`, with Ask the Chief), the Chief's settings behind its chat's gear (`ChiefSettingsView`, with its files) |
| `LiveScreen`, `BoatScreen` (`screen/{id}`) | a bot's settings, Home's ⋯ | `ScreenView`, with Reset, Update, and a bot's old computer of its own with Copy its files and Erase it |
| `ShareScreen` (`share`) | another app's Share | `BotDotShare`, the share extension |
| `BotWidget` (`widget/`, ADR 301) | the home screen | `BotDotWidget`, the widget extension: the shared `WidgetModel` and `WidgetFollow`, a tap opening the chat through `botdot://widget` |
| `AppUpdateRow` | Home, Settings | none: the App Store updates the iPhone app |
