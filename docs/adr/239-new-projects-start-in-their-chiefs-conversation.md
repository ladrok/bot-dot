# ADR-239: New projects start in their Chief's conversation

- **Status:** Accepted (2026-11-13, the owner approved the five-PR simplification and asked to implement PR 4)
- **Owning task:** [#1331](https://github.com/ladrok/bot-dot/issues/1331), spec [#1327](https://github.com/ladrok/bot-dot/issues/1327)
- **Amended:** 2026-12-10, [#1832](https://github.com/ladrok/bot-dot/issues/1832): the review's "Change the team…" box and the creation brief each see the other's side (see Decision).
- **Changes:** Mandatory setup screens of ADR 226 for new projects on apps with `project-conversation`. Retains the proposal review and grants of ADR 128, the project chat of ADR 217 and the primary conversation of ADR 235. Legacy setup remains supported.

## Context

The owner should describe an outcome and continue talking to the Chief, without completing a wizard of questions, stories, SWOT, Board design and team configuration. Replacing the review cards with a conversational yes would also remove the explicit boundary around access, logins and recurring work.

## Decision

- A negotiated creation request stores its description, optional sources and retry key on a project marked `conversation`, and opens its existing project Chief chat. A retry uses that same project and first message. The chat stores follow-up answers and files as ordinary messages, so reopening it continues the conversation.
- The Chief asks only what changes the next action and proposes one concrete first step with the smallest useful team. Its project brief explicitly removes mandatory wizard steps. This is model guidance, not a claim that every model response will follow it.
- While this project is in setup, calls from its Chief chat may read and stage a first-step proposal, but cannot create bots, run work, add schedules, share logins or change other account data. The existing `set_company_team` tool stages the proposal through the scoped teams route; it does not grant anything. Login and SSH needs are matched by the server by name, never accepted from model-supplied ids. Copy ids and already-created bot ids from a model proposal are discarded.
- Review first step opens the existing team cards, with the concrete first step shown above them. The cards show the main assignment, tools and server-generated schedule words/time zone as well as apps, computer and Vault needs. Editing is optional. Approve first step is the owner's approval of the shown team, access and recurring work, as Create was in ADR 128. It includes the server's review token; a changed proposal or rules refuse a stale approval. Pending edits disable approval. At approval only exact reviewed Vault ids can be shared, with no rematching to newly added entries; Undo restores a team and its matching first step together. Once approved, a partial start can be retried but its proposal cannot be changed underneath it.
- Approval creates the reviewed bots and schedules using the existing owner-only start path, then tells the same Chief chat to carry out only the reviewed first step. Existing external-action and login approvals still apply. This system turn is never presented as a typed owner message.
- The staged review has one source of truth, the project record, and both editors see it and the conversation (amendment, #1832). In a conversational project the review's "Change the team…" box stays a quick one-shot call that keeps the cards' keys and the owner's edits, but it is no longer blind: its question carries the description, the first step as staged and the last twelve lines of the creation chat (the owner's and the Chief's, each cut and quoted as a record, never an instruction), and its answer may carry a new `firstStep` when the change makes the old one wrong. That step is saved with the team in one change, so Undo restores both, and the review token follows it. The other way, the creation brief of every planning turn shows the review as staged now: the first step, each bot's name or existing id, main assignment, tools, apps, schedule, computer and login or SSH needs by name, and the last lines of the change box, as records, with one rule: when re-staging with `set_company_team`, start from the review as staged now and keep the owner's edits unless they asked to change them. `set_company_team` still replaces the whole proposal; merging it by key is left open until two editors prove confusing.
- Apps without the feature keep the wizard. Existing projects and unfinished legacy setup are neither migrated nor marked conversational. The web and Android use the same API and review boundary.

## Alternatives

- Merely hide wizard screens: leaves separate setup helpers responsible for a conversation they cannot remember.
- Create the team immediately from the description: grants access before the owner has seen the proposal.
- Add a second chat or a new execution engine for setup: duplicates history and approval handling already provided by the Chief.
- Send the review's "Change the team…" line to the creation chat (#1832): `set_company_team` replaces the whole proposal, which clears the keys, matches logins and SSH keys again from names and drops the owner's renames, Asks-first choices and picked Vault entries, and a full Chief turn is far slower than the one-shot call. The box stays one-shot and is given the conversation instead.

## Consequences

The description and settled answers live with the project and its Chief. Failed creation requests retain text and source selections in the apps; accepted requests remain resumable from the server. An upload that did not finish must be retried or removed, never silently omitted. The old wizard remains for compatibility. Consolidated project updates remain #1332.
