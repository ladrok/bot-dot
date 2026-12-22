# Development

## Running it

Use Node.js 22.13 or newer. No npm dependencies are required.

```bash
npm start       # http://localhost:4747
npm run dev     # Restart automatically on source changes
```

Choose one command. Open the printed sign-up link on this computer, make a passkey and [connect one model](install-linux.md#connect-one-model). Later starts print the sign-in address.

[`scripts/dev.js`](../scripts/dev.js) starts both the front door and the server for one account, `owner`. Use Git for updates. Running `node server.js` alone leaves no way for the owner to sign in.

| Setting | Default and purpose |
| --- | --- |
| `PORT` | Front door on localhost port 4747. The account server uses a separate loopback port. |
| `BOT_DOT_DEV_DIR` | `.dev-data/` holds sign-in data and the setup key. Use a fresh directory to reset the passkey. |
| `BOT_DOT_DATA` | `data/` contains bots, runs and other account data. |
| `BOT_DOT_MCP` | Tools use [HTTP](adr/270-a-runs-tools-are-served-by-botdot-itself-over-mcps-streamable-http.md) at `/api/mcp/<server>`. Set `stdio` for older clients. |
| `BOT_DOT_MCP_KEEPALIVE_MS` | Interval between keepalives on long requests, 20000 ms. |

Docker is needed for the account's computer. Without it, bots can still run. Keep development servers on loopback. Use the [Linux installer](install-linux.md) for a shared machine.

## Setup notes

- **Claude** looks for `CLAUDE_BIN`, then `claude` on PATH, then the desktop app's copy. Sign in through Setup or run `/login` in the CLI. If the CLI lacks `--append-system-prompt-file`, upgrade it and restart botdot.
- **OpenAI** uses Codex 0.177.3 in the image. Set `CODEX_BIN` in a checkout. Add an [OpenAI project key](adr/340-the-openai-project-key-is-an-account-connection.md) in Setup or Settings. Existing `codex:<model>` choices still read the operator's `codex-api-key` beside `vault.key`, mode `0600`.

### Custom model connections

In Setup or Settings, enter a name, base URL, API type, model ID and optional key. Use literal path segments without embedded credentials, queries or fragments. botdot adds `/models` for discovery and one of these paths for inference.

| Path | Provider requirements |
| --- | --- |
| `/responses` | Streamed stateless text, `store: false`, namespaced functions and inline `function_call_output` |
| `/chat/completions` | Streamed messages, function tools and tool result messages |

Before saving, botdot checks the stream, a tool call and a text reply to its result. The service receives selected turns and allowed tool results. [API details](api.md)

Hosted machines require public HTTPS. Self-hosted operators can allow exact private base URLs, one per line in `custom-responses-private-urls` beside `vault.key`. Limit file access to the operator and server. For local development, use a comma-separated `BOT_DOT_CUSTOM_RESPONSES_PRIVATE_URLS`. Leave both unset on hosted machines.

All resolved addresses are checked. Private entries must resolve to loopback, private, tailnet or IPv6 unique-local addresses reachable from the account server. A DNS change requires verification and key entry again. Redirects and link-local addresses are refused. HTTPS verifies certificates. **Private HTTP exposes the key and data in transit.**

These checks run the pinned Codex binary against local provider fixtures.

```sh
BOT_DOT_NATIVE_CODEX=/path/to/codex node --test test/openai-project-key.test.js test/codex-bot-runs.test.js
BOT_DOT_NATIVE_CODEX=/path/to/codex node --test test/custom-responses.test.js test/chat-completions.test.js
```

## Mistral connection

The development launcher finds a separate copy of the pinned Vibe app. Install it once as your normal user.

```sh
uv venv --python 3.12 ~/.local/share/botdot-vibe
uv pip install --python ~/.local/share/botdot-vibe/bin/python mistral-vibe==3.2.2
npm start
```

Open **Setup** or **Settings → Models → Mistral Vibe** and choose **Sign in with Mistral**. An explicit `VIBE_APP_SERVER_BIN` overrides the development path. Set `BOT_DOT_VIBE_ENABLED=1` to offer the separate Mistral API key connection too. See the [operator instructions](install-linux.md#connect-mistral) for a Linux installation and its authorized use.

The following runs model discovery, streaming, Stop, approvals and role tests against a local provider fixture. The long test waits over one minute. The Install workflow repeats these tests with the packaged runtime and the Linux privilege broker on amd64 and arm64.

```sh
BOT_DOT_NATIVE_VIBE_APP_SERVER=/path/to/vibe-app-server BOT_DOT_NATIVE_VIBE_LONG=1 \
  node --test --test-concurrency=1 test/vibe-runtime.test.js test/mistral-api-key.test.js \
  test/vibe-tools.test.js test/vibe-roles.test.js
```

## Antigravity pilot (operator switch)

For normal use, [sign in with Google](#google-sign-in-for-an-account). The [operator pilot](adr/352-one-installed-bot-can-reply-through-the-antigravity-cli.md) routes one bot's owner messages through `agy` on self-hosted machines.

1. In `.env` beside `compose.yaml`, set `BOT_DOT_AGY_PILOT_BOT` to the bot ID and `BOT_DOT_AGY_MODEL` to a model available to the Google account. Run `docker compose up -d`.
2. The supervisor downloads and verifies the [pinned CLI](../lib/agy-runtime.js). Adjust the version in the command if it changes. Run this as the server user inside the container.

```sh
docker compose exec -u 60000:60000 -e HOME=/tmp -e AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 bot-dot \
  sh -c 'umask 077 && mkdir -p /config/agy-signin && exec /opt/botdot-runtime/agy/1.5.29/antigravity acp --login --gemini-dir=/config/agy-signin'
```

3. Open the printed Google link and paste the code if prompted. Set `BOT_DOT_AGY_SIGNIN_DIR=/config/agy-signin` in `.env` and run `docker compose up -d` again.
4. To stop the pilot, unset the bot and model variables and restart.

The runtime and sign-in use separate volumes. Only credential files are copied into each run. If sign-in fails, check that UID 60000 can read `/config/agy-signin/antigravity-cli`.

### Google sign-in for an account

[Every account can sign in](adr/359-google-sign-in-is-on-for-every-account.md) in Setup or **Settings → Models**. Open Google's link and paste the code back. Verification makes one real model call. Signing out removes the token from `<config>/agy-google/`, outside account backups.

The supervisor retries failed downloads every 30 minutes. Google sign-in is unavailable while the CLI is missing or the server runs as root. Without a supervisor, set `AGY_BIN` to an `antigravity` executable.

These tests use the real binary with a simulated login and model server. Set `BOT_DOT_AGY_FETCH=1` for the pinned download or `BOT_DOT_AGY_LONG_MS=600000` for the ten-minute tool call.

```sh
BOT_DOT_NATIVE_AGY=/path/to/antigravity node --test --test-concurrency=1 test/agy-google.test.js
BOT_DOT_NATIVE_AGY=/path/to/antigravity node --test --test-concurrency=1 test/agy-install.test.js test/agy-pilot.test.js test/agy-tools.test.js test/agy-schemas.test.js
```

## Tests

| Command | What it checks |
| --- | --- |
| `make lint` | Documentation links, JavaScript syntax, CSS tokens and types for files marked `// @ts-check` in `tsconfig.json`. Pinned TypeScript is cached in `~/.cache/botdot-tsc`. |
| `make test` | Server and web tests with scratch data, temporary ports and simulated providers. Linux-only checks skip elsewhere. |
| `make installer-test` | Installer tests on a simulated Linux machine. Run on Linux. |
| `BOT_DOT_INSTALLER_TESTS=1 npm test` | Both test sets together. |
| `make install-real` | Install, upgrade, backup and recovery in nested Docker. Requires Docker and network access. |
| `make help` | All checks, including Android, iOS and desktop builds. |

Run both installer commands when changing what an install runs. The [Tests workflow](../.github/workflows/tests.yml) also runs checks for separate users and exposed secrets. See [Contributing](../CONTRIBUTING.md) before opening a pull request.

## Layout

| Area | Start here |
| --- | --- |
| Sign-in, accounts and Admin | `front-door.js`, `lib/front-door/` |
| Server and [API](api.md) | `server.js`, `lib/routes/`, `lib/events.js` |
| Chief of Staff and bots | `lib/chief.js`, `lib/bots.js`, `lib/mcp-server.js`, `lib/self-mcp.js` |
| Cards in Needs you | `lib/asks.js`, `lib/cards/` |
| Schedules, memory and skills | `lib/jobs.js`, `lib/cron.js`, `lib/memory.js`, `lib/skills.js` |
| Apps and secrets | `lib/connectors.js`, `lib/vault.js`, `lib/bitwarden.js` |
| Computer and live screen | `lib/computers.js`, `lib/computer-mcp.js`, `screen/`, `deploy/desktop/` |
| Web, desktop and mobile | `public/`, `desktop/`, `android/`, `android/shared/`, `ios/` |
| Install and release | `get.sh`, `install.sh`, `Dockerfile`, `compose*.yaml`, `deploy/`, `.github/workflows/` |
| Tests | `test/`, `tests/integration/`, `scripts/check-docs.test.mjs` |
