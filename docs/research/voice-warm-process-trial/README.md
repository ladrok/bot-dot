# The warm process trial

The scripts of the trial [#2087](https://github.com/ladrok/bot-dot/issues/2087); its findings are in [2026-12-07-a-bot-process-kept-alive-for-voice.md](../2026-12-07-a-bot-process-kept-alive-for-voice.md). Plain Node 22.13 or newer, no dependencies. They start `claude`, which spends the model turns of the sign-in that is on the machine: read [Spend](#spend) first.

| File | What it is |
| --- | --- |
| `trial.js` | The timing trial: a fresh `claude -p` per message, the same with `--resume`, and one process kept open with a message per turn on stdin (right after each other, after a pause, and as the first message of a conversation). Prints a table, writes the raw results as JSON |
| `checks.js` | The functional checks on a warm process: a `result` line per turn and the reply draft, the steer hooks, ending a turn while the process stays, a message written mid-turn, memory and life while idle. Prints the lines it saw, writes them as JSON |
| `lib.js` | What both share: the options, the stand-in for a bot's run (arguments, environment, MCP file, hooks), a process whose lines are read with a timestamp, the figures |
| `trial-mcp.js` | A small MCP server with one tool, `lookup_code`, that answers at once (or after `TRIAL_MCP_DELAY_MS`): the message "that needs one tool call" |
| `capture-bot-run.js` | Writes `fixtures/` from this checkout: starts a throwaway botdot server with the stand-in for Claude Code, sends a bot a message, and keeps what lib/bots.js built for the run (needs `test/helpers.js`, so only in a checkout) |
| `fixtures/` | What `capture-bot-run.js` kept: the system prompt of a real bot's run (44,286 characters), its arguments and the names of its MCP servers' variables |
| `results/` | The raw results of the run the findings report |

## Running it

```sh
node trial.js --plan                              # the cases and what they would spend, nothing started
node trial.js                                     # the ticket's matrix, about 115 model turns, about an hour
node trial.js --only warm:default:small,fresh:default:small
node trial.js --matrix full                       # every case for both models and both kinds
node checks.js                                    # results, hooks, interrupt, midturn, queued, cancel
node checks.js --only idle --idle-minutes 30      # memory and life while idle (not in the default run)
```

On a botdot machine, with the Linux account's own sign-in and Claude Code:

```sh
TRIAL_CLAUDE=/path/to/claude TRIAL_WORK=/var/tmp node trial.js --label omarchy
```

Every option is a flag (`--turns 10`) or an environment variable (`TRIAL_TURNS=10`). The ones that matter:

| Option | Default | |
| --- | --- | --- |
| `--claude` | `claude`, or `CLAUDE_BIN` | The Claude Code binary |
| `--models` | `default,claude-haiku-5-5` | The models to time. `default` passes no `--model`: what a bot runs on. The second is the helper model (`lib/helper-model.js`) |
| `--turns` | `10` | Measured turns per case. A warm process has one more, its first, which includes the start and is shown apart |
| `--pause-short`, `--pause-long`, `--long-turns` | `30`, `300`, `3` | The pauses in seconds, and how many turns follow the long one (5 minutes each) |
| `--only` | all | Case ids from `--plan`, comma separated |
| `--matrix` | `ticket` | `ticket`, `full` or `quick` (3 turns, two cases) |
| `--out`, `--label` | `results/`, none | Where the JSON goes, and a word in its name |
| `--work` | the system's temporary folder | Where the throwaway working directory (the bot's workspace, its files) is made |
| `--system-prompt-file` | `fixtures/bot-system-prompt.txt` | The system prompt, given as a bot's is, with `--append-system-prompt-file` |
| `--mcp-config` | made by the trial | An MCP file to use instead (on a botdot machine: one a real run wrote) |
| `--user-settings` | off | Keep the settings, plugins and hooks of the machine's user. Off passes `--setting-sources ""`, as a bot's own home has none |
| `--max-turns` | `150` | The most model turns this process will start |

A process is started as lib/bots.js starts a bot's run: the arguments of `fixtures/real-run-args.json` (`-p --output-format stream-json --verbose --include-partial-messages --name … --permission-mode acceptEdits --append-system-prompt-file … --mcp-config … --strict-mcp-config --settings … --allowedTools … --disallowedTools …`), `CLAUDECODE` removed from its environment, Claude Code's own memory and its non-essential traffic off, the plan tool on. A warm process adds `--input-format stream-json`. Its hooks are the steer hooks' shape (`PostToolUse`, `PostToolUseFailure`, `Stop`, `http`), posting to a small server of the trial that answers at once.

What is measured, in ms since the message was written (for a fresh process: since it was started, the prompt going on its stdin at once):

- `init`: the `system` line with `subtype: "init"`. (A warm process says it again at every message, a few ms after the message is read.)
- `firstToken`: the first `content_block_delta` of any kind (thinking, a tool call's input, text): `phases.firstToken` of lib/bots.js.
- `firstText`: the first `content_block_delta` whose delta is `text_delta`. Speech can start here.
- `firstSentence`: the text so far holds a sentence end (`.`, `!`, `?` and `…` followed by a space or a new line), or its text block has ended.
- `answerText`, `answerSentence`: the same for the text after a tool's result; for a turn without a tool call they are `firstText` and `firstSentence`.
- `result`: the `result` line.

The median of a case is the middle value (the mean of the two middle ones for an even count); the 90th percentile is the value at rank ceil(0.9 n) of the sorted values, the 9th of 10.

## Spend

`--plan` prints the model turns first. The ticket's matrix is 115 turns, `checks.js` about 25 more, with Haiku. `trial.js` stops at once when a turn is refused for the sign-in or a limit (`not logged in`, `rate limit`, `usage limit`, `credit balance`…), keeps what was measured, writes it, exits with 3, and tries no other credential. `checks.js` does not look for a refusal: it records the turn as it came and goes on to its next check, so stop it by hand when a turn is refused.
