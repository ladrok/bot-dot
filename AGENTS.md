# AGENTS.md

Canonical instructions for every agent working in this repository. Nested `AGENTS.md` files add directory-specific rules: read the one closest to the files you change; the more specific file wins where they conflict.

## Purpose

botdot gives each person a team of AI bots they run by chat: a Chief of Staff creates, changes and runs the bots, and the web page and the Android app are windows onto that person's account on a self-hosted botdot machine, which holds one or more accounts walled off from each other ([vision](docs/product/vision.md), [ADR 028](docs/adr/028-botdot-serves-several-accounts-on-one-machine-each-walled-off.md)). The desktop app, on Windows, Mac and Linux, shows that same web page in a window ([ADR 137](docs/adr/137-the-desktop-app-is-a-tauri-window-onto-the-front-door.md), [ADR 170](docs/adr/170-the-desktop-app-on-linux-runs-botdot-on-the-computer-itself.md)). The iOS app is native SwiftUI on the Android app's shared Kotlin data layer, being built ([ADR 242](docs/adr/242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md), [#1355](https://github.com/ladrok/bot-dot/issues/1355)). The native Mac app is removed ([ADR 142](docs/adr/142-the-mac-apps-code-is-removed.md)).

## Product scope

[Milestone 1](docs/product/milestone1.md): every bot is shown as a head in its colour with a hat, not a dot, on the web page and in the Android app; its face shows its state, and Claude picks or draws the hat when the bot is created.

[Milestone 2](docs/product/milestone2.md): a bot with a new reply shows dots in the list and a "New" line in its chat, a working bot says what it is about to do, the Chief writes each new bot as one job with what it never does, and notifications follow unread state, on the web page and in the Android app.

[Milestone 3](docs/product/milestone3.md): the Chief of Staff writes first, at most three times a day as scoped (since [ADR 175](docs/adr/175-botdot-notices-between-the-looks-and-starts-one-when-it-cannot-wait.md) the limit is 8 a day by default and 10 at most) and only when it has something tied to the owner (a follow-up, a tip, a fresh find, a joke), as a plain Chief message with 👍 and 👎 under it, on the web page and in the Android app.

[Milestone 4](docs/product/milestone4.md): the Chief of Staff gets a command-line tool installed on the botdot server for one bot, from a registry or a link, without root and only after the owner's OK on a card in Needs you, on the web page and in the Android app.

[Milestone 5](docs/product/milestone5.md): the quick wins of the interaction audit: a failed send keeps the message, the phone approves only what it shows, a failed Chief reply looks failed, a hand-off and a requested report always come back, and nine smaller fixes, on the web page and in the Android app.

[Milestone 6](docs/product/milestone6.md): an OK continues the work: after the owner's yes on a card a bot or the Chief carries on with what waited for it, and an action in a connected app waits for the answer inside its run, on the web page and in the Android app.

[Milestone 7](docs/product/milestone7.md): busy and stopped: the owner's message to a working bot or a replying Chief waits its turn and is shown as waiting, Stop ends what it started and the run says who ended it, a late result is a short turn of the Chief, and a failing job is said once and not at night, on the web page and in the Android app.

[Milestone 8](docs/product/milestone8.md): nothing approved unseen, no question lost: "Approve all" approves no script, Decline says that it removes, a bot's question shows as "Asks" in the list and is never a quiet run, a change to an approved job or tile waits beside it while the approved one keeps running, and a bot carries on after the owner's yes on its own proposal, on the web page and in the Android app.

[Milestone 9](docs/product/milestone9.md): memory the owner can trust: "forget" erases and its chats are read by no bot, every note says who said it and when and what the owner said is never unpinned, a note can be about a person and only the owner's word makes them matter ([ADR 307](docs/adr/307-a-note-can-be-about-a-person-and-a-mail-from-someone-who-matters-starts-a-look.md)), a passing state ends by itself, the prompt is off the command line and Claude Code's own memory is off, the right note arrives without a tool call, the Chief files a note with the bot it belongs to, and memory has no screen: it is managed by chat, on the web page and in the Android app.

[Milestone 10](docs/product/milestone10.md): a team in one chat: the owner puts two to six bots in a group, made from a bot's chat or by the Chief of Staff, writes once and every member reads it and answers or passes under its own name, the bots hand the work on by naming each other until it is done or twelve replies have passed, and one Stop ends them all, on the web page and in the Android app.

The native Mac app's code is removed since 3 November 2026 ([ADR 142](docs/adr/142-the-mac-apps-code-is-removed.md)). New work covers the web page and Android, and a change to an Android screen is noted on the iOS catch-up issue until the iOS app has them all (ADR 242): the desktop app ([ADR 137](docs/adr/137-the-desktop-app-is-a-tauri-window-onto-the-front-door.md)) shows the web page and gets it without being drawn again.

Implement only the scope of the selected ticket; proposals outside that scope remain follow-up work.

## Stack

Node.js 22.13 or newer with no dependencies (the botdot server and the web page, plain HTML, CSS and JavaScript); Kotlin with Jetpack Compose (Android); Rust with Tauri 2 (the desktop app, ADR 137); Swift with SwiftUI on Kotlin Multiplatform (the iOS app, ADR 242); Docker (hosting and the bots' computers); micromamba (in the image, to install the bots' tools from conda-forge, [ADR 007](docs/adr/007-installed-tools-are-pinned-lists-placed-by-a-tools-user.md)).

Introduce another technology only when the active task requires it, with an ADR.

## Architecture principle

One botdot server holds the truth, and each app is a native window onto its API.

- A feature is decided once on the server and drawn on the web page and Android together, and on iOS once it has caught up ([ADR 0001](docs/adr/0001-native-apps-per-platform.md), [ADR 142](docs/adr/142-the-mac-apps-code-is-removed.md), [ADR 242](docs/adr/242-the-ios-app-is-native-swiftui-on-the-android-apps-shared-kotlin-data-layer.md)). A phone's logic is written once, for Android and iOS. The desktop app is a window onto the web page, not a third drawing ([ADR 137](docs/adr/137-the-desktop-app-is-a-tauri-window-onto-the-front-door.md)). The admin page is the one exception: it belongs to the front door and is drawn on the web only ([ADR 028](docs/adr/028-botdot-serves-several-accounts-on-one-machine-each-walled-off.md)).
- What must look the same everywhere is data the server hands out, not code written once per app ([ADR 003](docs/adr/003-one-figure-definition-for-all-apps.md)).
- An app that is older or newer than its server keeps working: it ignores what it doesn't know and asks the server's `features` before using something new.

## Rules

1. **Architecture changes** require an ADR in `docs/adr/` (see [docs/adr/README.md](docs/adr/README.md)). Read the ADRs that cover the code you are about to change: they hold the reasons the code cannot show. A smaller choice a later reader would question (a library, a default, a rejected approach) gets a file of its own in [docs/decisions/](docs/decisions/README.md), in the change that made it (one file each, so two pull requests never conflict on it).
2. **Tests** accompany every piece of functionality; a change is done when its pull request's checks pass on GitHub, which run the whole suite on Linux ([.github/workflows/tests.yml](.github/workflows/tests.yml)). Locally, run only what covers your change: the test files of what you changed (`node --test test/<name>.test.js`) while you work, and `make lint` (quick, needs nothing running) before you commit. Don't run the whole `make test` locally as well: the pull request runs it, on the commit that is merged ([decision](docs/decisions/2026-12-17-the-whole-test-suite-runs-on-github-not-locally-too.md)). `make help` lists the slower suites (the real tool install, the real install, the image cleanup, the Android build, tests and lint, and on a Mac the iOS app's `make ios`); run one locally only when your change touches what it covers and no check of the pull request runs it. A change to what an install runs (`install.sh`, `compose*.yaml`, the `Dockerfile`, `.dockerignore`, the docker-helper, the updater, `.github/workflows/images.yml`) gets the installer's tests and the real install from its pull request (`tests.yml`, `install.yml`): wait for those checks. On macOS the tests of what runs only on Linux (install.sh, the bots' computers) skip, saying why ([test/linux.js](test/linux.js)): for those, the pull request's checks are the test.
3. **Stay on task.** Implement only the selected ticket. Unrelated follow-up work becomes a new issue in the tracker, not a part of the change.
4. **The API is the contract.** A change to what the server sends or accepts is written in `docs/api.md` in the same task, and announced in `features` when apps must check for it.
5. **Minimal UI.** No new control for something the Chief of Staff can do by chat; no costs, prices, budgets or usage limits anywhere in an account, the Boat PC on boat.dev included ([ADR 098](docs/adr/098-the-accounts-computer-is-in-one-place-for-all-its-bots.md)). Only the admin page shows each account's share of the machine and its load ([ADR 028](docs/adr/028-botdot-serves-several-accounts-on-one-machine-each-walled-off.md)).
6. **Nothing a bot or the Chief writes is trusted as markup.** Text and drawings from Claude are validated on the server and drawn by the apps' own code ([ADR 004](docs/adr/004-pieces-as-restricted-shape-lists.md)).
7. **Use the product's words.** `CONTEXT.md` defines them (bot, main assignment, Chief of Staff, Board) and names the words to avoid. They apply to UI text, documents, names in code and what you write to the owner.
8. **Say what's new.** A change a person would notice adds a note to `whats-new/` in the same pull request: a title and 2 to 4 plain points, written in English and, as its twins in `whats-new/<code>/`, in every language the interface offers (`pl` and each folder of `lib/i18n/`), translated for its context with that language's `lib/i18n/<code>/GLOSSARY.md` ([whats-new/README.md](whats-new/README.md), [ADR 280](docs/adr/280-a-language-is-a-folder-of-lib-i18n-and-the-registry-lists-every-one.md)). The apps show it once after an update. A change that touches only the iOS app needs no note until the iOS app ships in the App Store ([#1374](https://github.com/ladrok/bot-dot/issues/1374)): notes show only on the web page and in the Android app.
9. **Speak every offered language.** A string the apps or the server show is written in English through `tr()`/`trn()` and given its text in every language the interface offers (each folder of `lib/i18n/`), translated for where it stands, not word for word, with that language's `lib/i18n/<code>/GLOSSARY.md` ([lib/i18n/README.md](lib/i18n/README.md), [ADR 108](docs/adr/108-the-interface-speaks-english-or-polish-from-one-dictionary-the-server-hands-out.md), [ADR 280](docs/adr/280-a-language-is-a-folder-of-lib-i18n-and-the-registry-lists-every-one.md)). `node lib/i18n/keys.js missing <code> --where` lists what a language lacks, with where each string is drawn.

## Talking to the owner

- Lead with the answer, in plain words, and keep it short.
- Say what you verified and what you did not. A result you did not see is reported as not checked.
- If the owner's approach is wrong or a better one exists, say so and propose the alternative before doing what they asked.
- Be direct: state the problem as it is.
- If my request is ambiguous, ask one clarifying question before doing anything.

## How work enters

Work runs through the skills below. Route a request before acting on it:

| Situation | Skill | What it does |
| --- | --- | --- |
| An idea to build | `/grill-with-docs` | Sharpens it by interview and keeps what is decided in `CONTEXT.md` and the ADRs |
| It needs more than one session | `/to-spec`, then `/to-tickets` | Publishes the spec as a GitHub issue and splits it into tickets, each naming what blocks it |
| A ticket, or an idea small enough for one session | `/implement` | Builds it test-first (`/tdd`) and reviews the diff (`/code-review`) before committing |
| Something is broken | `/diagnosing-bugs` | Reproduces it with one failing command, then fixes it under a regression test |
| Issues nobody has sorted yet | `/triage` | Moves them through the triage labels until an agent or the owner can take them |
| An effort too large to see the end of | `/wayfinder` | Resolves its open decisions one at a time, then hands over to `/to-spec` |
| "What should we improve in the code?" | `/improve-codebase-architecture` | Findings and proposals, no code |
| Not sure which of these fits | `/ask-matt` | Names the skill or the path |

Keep the interview, the spec and the tickets in one session; start each `/implement` in a fresh one, from its ticket. Tickets `/to-tickets` wrote are ready as they are: `/triage` is for issues that arrive from outside.

## Agent workflow

- **One ticket, one branch.** Branch from `main`; never commit to `main`.
- **One pull request per ticket,** opened against `main`, with `Closes #N` for its ticket in the body (the word, not only the number, or the issue stays open). The owner merges it. A parent issue closes by itself when its last sub-issue does (`.github/workflows/close-parent.yml`).
- **Review locally before every commit.** Stage the change, review it with `/code-review` (fixed point `HEAD`, the staged diff; the reviewers run on Opus at medium effort), fix the valid findings, then run `node scripts/review-gate.js --approve` on the same staged change and commit. A Claude Code hook (`.claude/settings.json`, `scripts/review-gate.js`) blocks `git commit` until the staged change is approved, and an edit after the approval needs a new review. A commit takes its content from the index only: stage with `git add`, no `-a` and no paths. Claude no longer reviews pull requests on GitHub ([decision](docs/decisions/2026-12-11-claude-reviews-locally-before-every-commit.md)); `@claude` in a comment on a pull request still runs Claude there and lets it push to the branch (`.github/workflows/claude.yml`).
- **Inherit the parent model for implementation in T3 Code.** When delegating implementation, leave the model unset so the task uses the parent thread's model. Reviews follow the review settings above.
- **The issue is the plan.** A ticket's scope, its acceptance criteria and what blocks it live in its GitHub issue, not in a file of this repository.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for ladrok/bot-dot (gh CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Repository map

| Path | Contents |
| --- | --- |
| `docs/product/` | Vision, milestone scope, the owner's test lists and, under `improvements/`, improvement reports |
| `docs/adr/` | Architecture Decision Records |
| `docs/decisions/` | One file per small, non-obvious choice that is not architecture (`YYYY-MM-DD-short-name.md`, one dated line) |
| `docs/agents/` | What the skills read: the issue tracker (`issue-tracker.md`), the triage labels (`triage-labels.md`) and the domain documents (`domain.md`) |
| `docs/research/` | Findings of research tickets, one dated file each (`YYYY-MM-DD-topic.md`) with a go/no-go, and any scripts a trial needs in a folder beside it |
| `docs/archive/` | Past working notes, kept for history: reviews, audits, acceptance and memory reports, research notes, feature test lists and the Milestone 1 screenshots (`evidence/`) |
| `docs/screenshots/` | The README's screenshots, made by `scene.cjs` (demo data on a day `clock.cjs` sets, the real UI) and framed by `frame.cjs` |
| `scripts/` | `dev.js`, what `npm start` runs (the server behind the front door, on this machine), `check-code.js` and `typecheck.sh` (`make lint`'s code and type checks, `tsconfig.json`), `review-gate.js` (the local review gate, see Agent workflow), and the tests of the documentation link check |
| `tests/` | Cross-component checks |
| `server.js`, `lib/` | The botdot server: API, bots, jobs, memory, the Chief's MCP server; `server.js` starts it and tries the routes of `lib/routes/` (one module per feature) in order |
| `public/` | The web page |
| `android/` | The Android app, and in `android/shared` the data layer it shares with the iOS app (Kotlin Multiplatform, ADR 242) |
| `ios/` | The iOS app (ADR 242): SwiftUI, its Xcode project made by XcodeGen from `project.yml`, on `BotdotShared.xcframework` from `android/shared` |
| `desktop/` | The desktop app for Windows, Mac and Linux (ADR 137, ADR 170): the Tauri project in `src-tauri/`, and its one screen in `ui/` |
| `test/` | The server's and the web page's tests (`npm test`) |
| `deploy/`, `install.sh`, `compose*.yaml`, `Dockerfile` | Hosting, images and the installer |
| `chief-skills/` | Skills the Chief of Staff ships with |
| `bot-skills/` | Skills every bot and the Chief of Staff ship with, as the plugin `kit` (`kit:pages`); one with `disable-model-invocation` is always on, in the prompt (ADR 246) |
| `.claude/skills/` | The agent skills named in [How work enters](#how-work-enters), copied unchanged from their source ([README](.claude/skills/README.md)) |
| `CONTEXT.md` | The product's vocabulary |
