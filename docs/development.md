# Development

Running botdot from the source, the tests and the code layout.

## Running it

**For development:** no dependencies, just Node 22.13 or newer (for its built-in SQLite, used by the memory).

```bash
npm start            # → http://localhost:4747, with the link to make your passkey
npm run dev          # the same, the server restarted when you change its files
```

botdot is only reached through its front door (ADR 028), so `npm start` runs both (`scripts/dev.js`): the front door on http://localhost:4747 with one account, `owner`, and the botdot server of that account behind it. That account is the only one, and Settings shows no updates: a checkout is updated with git. The first time, it prints a sign-up link: open it in the browser on this machine, make your passkey (they work on `localhost`), and the web app opens with the Chief's chat. After that, it prints the address to sign in at. Then sign in to Claude on the setup page, or log the Claude CLI in (below). The front door's data and the setup key are in `.dev-data/`; delete it to start over with a new passkey.

`node server.js` alone starts only the server, which nobody can reach as its owner without a front door.

## Setup notes

- **Claude CLI.** Found automatically: first `CLAUDE_BIN`, then `claude` on your PATH, then the copy inside the Claude desktop app. The CLI must be logged in. If a run says "Not logged in", run the CLI once in a terminal and type `/login`. It must also be new enough to take its prompt from a file (`--append-system-prompt-file`; the one in the Docker image is): with an older one botdot says so when it starts and in Setup, and runs no bot until Claude Code is updated and botdot restarted.
- **OpenAI on Codex.** The server image includes Codex 0.174.0. From a checkout, set `CODEX_BIN` to the path to that executable. An account owner can add an OpenAI project key in Setup or Settings and pick its models in the app. Existing `codex:<model>` selections still use the installation operator's `codex-api-key` file beside `vault.key` (`/config/codex-api-key` in the image), readable by the server, with mode `0600`. Run `BOT_DOT_NATIVE_CODEX=/path/to/codex node --test test/openai-project-key.test.js test/codex-bot-runs.test.js` to exercise the pinned binary with a deterministic local provider. [ADR 340](adr/340-the-openai-project-key-is-an-account-connection.md), [ADR 342](adr/342-codex-uses-botdots-run-scoped-tools.md).
- **Custom model connections.** In Setup or Settings, give a connection a name, its base URL (such as `https://models.example.org/team/v1`), its API type, its model ID and its key if required. botdot appends `/responses` or `/chat/completions` for inference and optionally `/models` for discovery. Use literal path segments without URL credentials, queries or fragments. A Responses service must accept streamed stateless text turns with `store: false`, namespaced functions and inline `function_call_output`. A Chat Completions service must accept streamed text messages, function tools and tool result messages. botdot checks a completed stream, the tool call and a text reply to its result before saving. The service receives the selected turns and their permitted tool results. See [the API](api.md) for the capabilities.
  - Hosted accepts public HTTPS only. A self-hosted operator can add exact private HTTP or HTTPS base URLs, one per line, to `custom-responses-private-urls` beside `vault.key` (`/config/custom-responses-private-urls` in the account image), in a file readable only by the server and its operator. On a directly run server, `BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS` takes a comma-separated list. Leave both unset on Hosted. An approved private base may resolve only to loopback, private, tailnet-range or IPv6 unique-local addresses reachable from the account server. A private DNS change blocks traffic until the owner verifies again and re-enters the key if one is needed. A private HTTP connection sends data and its key in cleartext on that network.
  - All answers from DNS are checked and the connection uses a checked address. HTTPS uses normal certificate verification. Redirects and link-local addresses are refused in both deployment modes. Use a model service you trust with that bot's input and permitted tool results.
  - Local integration check: `BOT_DOT_NATIVE_CODEX=/path/to/codex node --test test/custom-responses.test.js test/chat-completions.test.js` runs the pinned Codex binary against deterministic loopback providers.

- **Port.** `PORT=5000 npm start` puts the front door on 5000. The server itself takes a free port of 127.0.0.1, which only the Chief's and the bots' tools use.
- **Docker.** The account's computer, where the bots' desktops are, needs Docker. Without it, a bot runs without a computer.
- **Data.** Bots are stored in `data/bots.json` and run logs in `data/runs/`. Override the folder with `BOT_DOT_DATA`.
- **Tool servers.** A bot's run, a Chief turn and a Chief look reach their tools at `/api/mcp/<server>`, which botdot answers itself, so no Node process starts for them ([ADR 270](adr/270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md)). `BOT_DOT_MCP=stdio` starts the processes again (`lib/self-mcp.js` and the others), as a way back if a version of Claude Code does not take an HTTP MCP server; `BOT_DOT_MCP_KEEPALIVE_MS` (default 20000) is how often a call that takes long sends a comment. The tests start their servers with `BOT_DOT_MCP=stdio`, and the tests of the route (`test/mcp-http.test.js`) set it to `http`.
- **Security.** By default the server listens on 127.0.0.1 only. It rejects unknown Host headers and write requests that lack its custom header, so other websites can't trigger bots.

## Mistral connection

For development, install the pinned package with `uv tool install --python 3.12 mistral-vibe==3.2.2`. Set `VIBE_APP_SERVER_BIN` to the absolute path to `vibe-app-server` and `BOT_DOT_VIBE_ENABLED=1`, then start the server without root. Setup and Models offer the account connection. See the [operator instructions](install-linux.md#connect-mistral) for a Linux installation and its authorized use.

The following runs model discovery, streaming, Stop, approvals and role tests against a local provider fixture. The long test waits over one minute. The Install workflow repeats these tests with the packaged runtime and the Linux privilege broker on amd64 and arm64.

```sh
BOT_DOT_NATIVE_VIBE_APP_SERVER=/path/to/vibe-app-server BOT_DOT_NATIVE_VIBE_LONG=1 \
  node --test --test-concurrency=1 test/vibe-runtime.test.js test/mistral-api-key.test.js \
  test/vibe-tools.test.js test/vibe-roles.test.js
```

## Antigravity pilot (operator switch)

An operator can run one bot's chat on Google's Antigravity CLI, `agy` ([ADR 352](adr/352-one-installed-bot-can-reply-through-the-antigravity-cli.md)). It is not a connection a person chooses and nothing in the apps shows it. Set `BOT_DOT_AGY_PILOT_BOT` to the bot's id and `BOT_DOT_AGY_MODEL` to a model the signed-in Google account offers, in `.env` next to `compose.yaml`; botdot does the rest on start. The pinned release (1.5.29) is downloaded into the `bot-dot-runtime` volume and checked against its SHA-256; the image never holds it, because Google's licence does not allow that. Only the owner's text messages to that bot go through `agy`, with the tools its permissions grant and its Needs you cards and Steer ([ADR 355](adr/355-agy-uses-the-tools-granted-to-its-run.md)). Unset the two variables to stop.

Until the account connection exists, the operator signs `agy` in by hand, inside the server's container, as the server's own user (uid 60000), because the executable exists only in the `bot-dot-runtime` volume and the server reads the sign-in as that user. The folder is `/config/agy-signin`, in the `bot-dot-config` volume that holds the vault's key: apart from the data folder and its backups, and closed to the bots. From the folder with `compose.yaml`, once the two variables are set and `docker compose up -d` has run (the download comes with the start; the executable is `/opt/botdot-runtime/agy/1.5.29/antigravity`):

```sh
docker compose exec -u 60000:60000 -e HOME=/tmp -e AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 bot-dot \
  sh -c 'umask 077 && mkdir -p /config/agy-signin && exec /opt/botdot-runtime/agy/1.5.29/antigravity acp --login --gemini-dir=/config/agy-signin'
```

It prints a Google link; open it in any browser, sign in as the account whose models `BOT_DOT_AGY_MODEL` names, and paste the authorization code back if it asks. Then add `BOT_DOT_AGY_SIGNIN_DIR=/config/agy-signin` to `.env` (the path inside the container, not on the host) and run `docker compose up -d` again. Each run starts from a copy of the credential files in that folder (`antigravity-cli/antigravity-oauth-token`, `antigravity-cli/installation_id` and the sign-in method in `cache/acp-auth-state.json`) and of nothing else in it, so an instruction file, rule, skill or setting left there never reaches a run. A new pinned release has a new path: use its version in the command. If a turn fails with the usual "Something went wrong", `docker compose exec -u 60000:60000 bot-dot ls -l /config/agy-signin/antigravity-cli` shows whether the token is there and the server's user can read it.

### Google sign-in for an account

Every account can sign in with Google in Setup or Settings → Models, with nothing to switch on ([ADR 356](adr/356-an-account-signs-in-with-google-to-run-bots-on-antigravity.md), [ADR 359](adr/359-google-sign-in-is-on-for-every-account.md)): botdot shows Google's link, the owner pastes the code back, and botdot checks the sign-in with one real turn. The supervisor downloads the pinned `agy` in the background at each start, and every 30 minutes while it fails; until it is in place, and on a server that runs as root, the Google card says why instead of offering the sign-in. The token is `<config>/agy-google/` (`/config/agy-google/` in the container, the `bot-dot-config` volume), apart from the data folder and its backups. Sign out in the same place removes it. A development server without the supervisor downloads nothing: set `AGY_BIN` to an `antigravity` executable. A test's supervisor downloads nothing either, unless `BOT_DOT_AGY_FETCH=1`.

The tests need `BOT_DOT_NATIVE_AGY=<antigravity>` too; a real Google login cannot be completed in them, so `test/fixtures/fake-agy-login.js` stands in for it and the fake Gemini server answers the turns:

```sh
BOT_DOT_NATIVE_AGY=/path/to/antigravity node --test --test-concurrency=1 test/agy-google.test.js
```

For development, `AGY_BIN` names an `antigravity` executable instead of the download. The tests run the real binary against a fake model server, in a few seconds; they say why they skip when there is none. `BOT_DOT_AGY_LONG_MS=600000` also runs a tool call of 10 minutes.

```sh
BOT_DOT_NATIVE_AGY=/path/to/antigravity node --test --test-concurrency=1 test/agy-install.test.js test/agy-pilot.test.js test/agy-tools.test.js test/agy-schemas.test.js
# or let the test download the pinned release: BOT_DOT_AGY_FETCH=1 node --test ...
```

## Tests

`npm test` runs them, except the installer's (`test/installer*.test.js`: install.sh on a stand-in machine, two thirds of all the test time, Linux only), and says so: `make installer-test` runs those alone, `BOT_DOT_INSTALLER_TESTS=1 npm test` runs everything, as CI does when a pull request changes what the installer reads and on every run that is not a pull request. It takes about 2 minutes (two tests wait out a real one-minute schedule). Each test file starts real botdot servers on free ports with scratch data folders and their own vault keys, and a stand-in for Claude (`test/fixtures/fake-claude.js`), so they never touch your data or cost anything. When they are done, `npm test` checks that no stand-in Claude of this checkout was left running, and fails if one was (`test/run.js`). They cover bots and runs, bots messaging each other, the Chief's suggestions and answer buttons, the quiet phone, backups and restoring, memory, attached files, jobs, quiet scheduled runs, the bots' computers, the vault, who may use botdot, and the apps' updates (phone and Mac).

On GitHub, the **Tests** workflow runs them and builds the Android app, on every pull request and before the **Images** and **Android** workflows publish. When a test fails, nothing is published, and the VM and phones keep the last good version. Every workflow runs on GitHub's own throwaway machines, and `test/workflows.test.js` fails when one names any other runner. It also runs the separate-users test as root (`test/users.test.js`) and scans the history for secrets (gitleaks).

`npm test` runs `test/*.test.js` but the installer's files and `tests/theme-parity.test.js`; `tests/integration/` holds the checks the Makefile and the workflows call by path (the link check and the real installs, see `make help`), and `scripts/check-docs.test.mjs` the link check's own tests.

`make lint` checks the documentation's links, that every JavaScript file parses (`scripts/check-code.js`), and the types of the files `tsconfig.json` includes (`scripts/typecheck.sh`). Those are marked `// @ts-check` and typed with JSDoc. botdot has no npm dependencies, so the type check fetches a pinned TypeScript with npm into `~/.cache/botdot-tsc`, never into the checkout. Mark a file and add it to `tsconfig.json` to have it checked.

## Layout

```
server.js            startup, the gate, static files, the live feed and the order the routes are tried in
lib/routes/          the API's routes by feature (bots, chief, jobs, memory, vault, setup, computers, board…):
                     each create(ctx) returns a handler that answers NEXT when none of its routes is asked for;
                     shared.js and http.js hold what several of them use
scripts/dev.js       npm start: the server behind the front door, with one account, on this machine
lib/bots.js          bot store, headless runner, scheduler
lib/chief.js         Chief of Staff chat (multi-turn, via --resume)
lib/mcp-server.js    MCP tools the Chief uses to manage bots
lib/computers.js     the account's computer (one Docker desktop, a screen per bot): start, update, reset
lib/computer-mcp.js  mouse/keyboard/screen/shell tools a bot uses on its desktop
lib/skills.js        skill library, GitHub import, per-run skill plugin
lib/settings.js      default model and reasoning level (Settings page)
lib/learning.js      the history of bots' main assignment, rules and skill changes (memory notes are in memory.js)
lib/memory.js        memory.db: notes and their history, the past-run index, reviews, meaning search
lib/prompt-text.js   text quoted into a prompt made inert (no note or chat message is markup), and the prompt's date line
chief-skills/        the Chief's own skills (e.g. memory-setup), loaded with --plugin-dir
lib/embed.js         meaning search: runs llama.cpp's llama-server with bge-m3, or uses EMBED_URL, or EMBED_SOCKET (the machine's shared server)
lib/embed-share.js   the machine's one shared embedding server (ADR 275): llama-server and a Unix socket per account, the `embed` service of compose.front-door.yaml
install.sh           installs or updates botdot on Linux: the front door and each account
test/                the tests (npm test), with a stand-in Claude in test/fixtures
docs/api.md          the API for clients (the Android app): version, the live feed, bots, runs, the Chief, uploads
android/             the Android app (Kotlin, Jetpack Compose): see android/README.md
lib/events.js        the live feed (/api/events): runs, the Chief's replies, login requests, approvals
lib/updates.js       Settings → Updates: checks the registry, and updates botdot through a helper container
lib/registry.js      the image registry: signing in with a read-only token when it asks for one, and which image a tag points to
lib/identity.js      separate users for the Chief and each bot (Docker installs), and who's on the other end of a connection
lib/uploads.js       files attached to messages, and readable copies of Office and OpenDocument files
lib/messages.js      bots messaging bots: the inbox and the limits
lib/backup.js        nightly encrypted backups, and restoring one
lib/choices.js       quick-answer buttons ([[choices: …]]) and the card of questions ([[ask: …]]) under a reply, and a bot's question in one line
lib/setup.js         the setup page's data: first-run state, time zone, Claude sign-in from the browser, and whether this Claude Code takes its prompt from a file
Dockerfile, compose.yaml   the all-in-one image (on the official llama.cpp server image) and how to run it
.github/workflows/images.yml   builds and publishes the images (Intel + ARM)
.github/workflows/build-all.yml   one click releases all: Android, then the images, and the desktop app beside them (deploy/build-all.sh)
lib/self-mcp.js      a bot's tools for itself: its jobs, and learning (remember, create_skill…)
lib/jobs.js          scheduled jobs: AI or script, approval, running scripts
lib/connectors.js    Composio: API key, marketplace, connections, running actions
lib/connectors-mcp.js  the two connector tools bots get
lib/bitwarden.js     Bitwarden as the vault (bw CLI): unlock, bot-dot folder, cards, identities
deploy/desktop/      desktop image: cua Ubuntu + Camoufox
lib/cron.js          tiny 5-field cron parser
lib/dashboard.js     the Board: tiles, their values (a saved login, a script or their bot), taps, approvals
lib/vault.js         the built-in Vault: encrypted logins and their key
lib/vault-mcp.js     the login tools every bot gets (type_login, api_request, asking for a login)
lib/vault-http.js    api_request: calls made with a saved login, secrets filled in by botdot
lib/login-requests.js  the pop-ups for a missing login and for paying with a card
lib/asks.js          a permission, a skill or a tool a bot or the Chief asked for, waiting in Needs you
lib/tools.js         installed tools: the registry, the ask, tools.json, the install and the check at every start
lib/tools-link.js    a tool from a link: the download over https, what the file is, and the unpacking with its path checks
lib/tools-worker.js  the installer itself, run as the tools user: micromamba with a pinned list, or the one file behind a link
lib/problems.js      a failed run, said in plain words (web and phone)
public/              the UI (vanilla HTML/CSS/JS)
vendor/novnc/        noVNC's RFB client (core/), unchanged, which the live-screen viewer draws on
screen/              botdot's own live-screen viewer (ADR 279): its page and scripts
```
