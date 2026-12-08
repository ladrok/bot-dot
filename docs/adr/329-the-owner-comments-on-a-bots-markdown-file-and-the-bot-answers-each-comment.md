# ADR-329: The owner comments on a bot's Markdown file and the bot answers each comment

- **Status:** Accepted
- **Owning task:** [#2109](https://github.com/ladrok/bot-dot/issues/2109)

## Context

A bot makes a Markdown file (a plan, a report, a draft) and the owner reads it in the file viewer (`public/viewer.js`, `DocumentViewer.kt`). To change a sentence the owner has to describe it in the chat ("in the second paragraph, where it says…"), and the bot has to find it. The owner wants to select the passage, write what is wrong with it, and have the bot change the file and say what it did, as comments work in a document editor.

Two things have to be decided: where a comment lives, and how the bot's reply is tied to the comment it answers.

## Decision

- **A comment is botdot's own data, not a line of the file.** `lib/file-comments.js` keeps `data/file-comments/<botId>.json`: `{ seq, comments }`, each comment `{ id: "c12", file, quote, before, after, text, state, at, sentAt?, reply?, changed?, repliedAt? }`. `file` is the path as the bot knows it, the `path` of the viewer's `/bots/<id>/path?path=…` address. `quote` is the selected passage (up to 500 characters) and `before` and `after` the words around it (up to 60), as the viewer showed them, so a passage can be found again after a reload and two like passages told apart. Keeping them out of the bot's folder means the bot's workspace holds nothing the owner did not ask for, a comment survives the bot rewriting the file, and nothing a bot can write reaches a comment's text.
- **Only a Markdown file of a bot's own folder** (`.md`, `.markdown`, through the path route, shown rendered) takes comments. A page, an HTML file, a file on the account's computer and Source view have none. A server with the feature lists `file-comments` in `features`; the apps offer nothing without it. Comments on the lines of source code are not in this change.
- **A comment is a draft until the owner sends it.** The owner selects a passage, chooses Comment (a small button by the selection on the web page, an item of the selection menu on Android, in place of the chat's Quote), writes the words and saves: a draft, shown under its paragraph (on the web page in a rail beside the text), which can be changed or deleted. A bar above the file counts the drafts: Discard deletes them all, Send sends them all.
- **Send is one message to the bot.** `POST /api/bots/<id>/file-comments/send` composes the message on the server from the file's drafts, oldest first (`message()`): the file's name, then each passage quoted with its comment and its id (`> the passage` and `[c12] the comment`), and an instruction to edit the file where a comment asks for a change and to answer every comment with `answer_file_comment`. A passage of 30 characters or less comes with the words around it, the passage in bold, as the same few words may stand in the file more than once. The message goes through `askBot` as the owner's own chat message: a busy bot has it wait its turn, and it is stopped and kept as any message is. One message, not one per comment, so the bot reads the file once and a comment on a passage another comment moved is not answered against a stale file.
- **The reply is tied to a comment by its id, through a tool.** The bot answers with `answer_file_comment` (`lib/self-mcp.js`, `/api/self/session/file-comment`): `{ id, reply, changed }`. The id is the `[cN]` of the message, which only the bot that was sent the comment can name: a comment of another bot, a draft, or one already answered is refused with a sentence the bot can act on. `reply` is plain text up to 2,000 characters and `changed` says whether the file changed for it (default yes). A reply is never read from the bot's chat text, which is free prose with no structure to match against. The bot edits the file with its own file tools: no approval step.
- **What the apps draw is text.** A comment, a quote and a reply are cleaned of control characters, cut, stored and drawn as text with `textContent`/`Text`, never as Markdown or HTML ([ADR 004](004-pieces-as-restricted-shape-lists.md), AGENTS.md rule 6); in the owner's message to the bot, the quoted passage and the file's name (both the bot's text) have a "<" that opens a tag turned into "‹", so they cannot pose as a tag; not the entity `&lt;` of `inert()`, because the same string is the owner's chat message and an entity would show there as written. The owner's own words stand as they wrote them.
- **The viewer follows the feed.** botdot emits `file_comments` (`{ botId, file }`) when a comment is added, changed, deleted, sent or answered. A viewer that has the file open reads its comments again; when the bot answered a comment since, it reads the file too, and the subtitle says "Edited after your comments".
- **Placing a comment after the file changed.** A comment stays on the paragraph that holds its whole passage, else on the first that holds its first 40 characters; one the file no longer has is listed under "These passages aren't in this version of the file" at the end, with the passage it was made on. On the web page the passage is found in the rendered text; on Android the file is cut into its paragraphs (blank-line separated blocks, a code fence kept whole), each its own selection, so a passage never runs across two (`FileComments.chunks`, `placeOf`, shared with the iPhone).
- **Limits.** 100 comments on a file and 500 per bot; a draft is the owner's alone to add, change, send or delete (`by` must be the owner); only drafts can be changed, any comment can be deleted. Deleting a bot deletes its comments.

## Alternatives

- **Comments as a sidecar file in the bot's folder** (`plan.md.comments.json`). Rejected: the bot's workspace is the bot's, a file the owner did not ask for appears in its file list and in what it reads, the bot could rewrite or delete the owner's words, and a comment would be copied with the folder.
- **Comments written into the Markdown itself** (HTML comments, footnotes). Rejected: it changes the file the owner reads and exports, and the bot would have to remove them.
- **One message per comment.** Rejected: the bot would edit the file once per comment, the later comments would quote text the earlier ones moved, and a long review would be a long queue of runs.
- **Reading the bot's reply from its chat message** ("c12: done"). Rejected: free prose is not a contract; the tool call is validated, once per comment, and names the comment it answers.
- **An approval step before the bot's edit.** Rejected by the owner: the file is the bot's own, and the owner reads the result and comments again.
- **Comments on the lines of source code, and on an HTML page.** Out of scope: they need a different anchor than a quoted passage.

## Consequences

- A comment is a conversation with a Markdown file: the owner sees their words, the bot's answer and whether the file changed, under the passage.
- A bot that never answers leaves its comments "Sent"; the owner can delete them, and a new send of other drafts is not blocked by them.
- The passage may be found in a paragraph other than the one it was made in when the same words repeat; `before` and `after` tell them apart on the web page, and Android places by paragraph.
- An older server (no `file-comments` in `features`) shows the viewer as before.
- The Android layout was not tried on a device in this change; its shared layer (`FileComments`, the desk, the routes) is tested, and the iPhone follows in [#1375](https://github.com/ladrok/bot-dot/issues/1375).
