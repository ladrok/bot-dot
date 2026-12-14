# ADR-366: Optional services wait for the admin to sign in

- **Status:** Accepted, 2026-12-14
- **Owning task:** [#2306](https://github.com/ladrok/bot-dot/issues/2306)
- **Amends** the interactive questions in [ADR 160](160-the-installer-gives-the-admins-account-its-composio-key.md) and [ADR 259](259-feedback-goes-to-botdots-developers-through-a-relay-when-the-machine-says-yes.md).

This replaces the installer prompts recorded in the decisions about [service keys](../decisions/2026-11-04-a-first-install-asks-for-jevs-openrouter-key.md) and [Feedback](../decisions/2026-11-22-the-installer-asks-feedback-to-the-developers-once-and-says-no-alone.md).

## Context

A Linux install stopped for three optional keys and a decision about sharing Feedback. None is needed to start botdot. All four settings already have admin controls.

## Decision

The installer asks only for installation prerequisites, access and account details. Feedback to the developers starts off. Automation can still supply keys, including on managed machines. Updates preserve existing choices.

The front door marks the session that creates the self-hosted admin account. During initial web Setup, that session gets links to Composio, boat.dev, the decision model and Feedback. Each opens the existing admin control in a new tab so the model form stays intact. The front door checks admin access on every request.

## Alternatives

A separate wizard would add a step for everyone who skips the services. Asking on every new device would repeat the questions.

## Consequences

Finishing Setup or signing in again leaves the controls in Admin. Old sessions lack the flag and keep their current behaviour. Managed accounts keep their individual Feedback choice. Local installs still have no admin page.
