# ADR-361: App data saves check the version the owner edited

- **Status:** Accepted
- **Owning task:** [#2254](https://github.com/ladrok/bot-dot/issues/2254)
- **Builds on:** [ADR 353](353-an-interactive-page-can-be-an-app-on-the-board-that-saves-its-own-data.md)

## Context

Two devices can replace the same shopping list. The last save can silently erase the first edit or restore data after Reset.

## Decision

The account server keeps an opaque version alongside the JSON and issues a new one on every write. Reset keeps only an empty record with a fresh version. A save from an app that knows the version must match it. The check and the file replacement run together on the account server. The web page and the shared phone code keep the conflicting edit in memory and warn the owner to copy it before reloading.

## Alternatives

The existing content hash is useful for caching. It repeats after a reset to an empty list. A generic merge cannot decide how an arbitrary JSON value represents a deletion or a move.

## Consequences

The frame protocol stays the same. Older apps still save without a version and can overwrite an edit. New apps use the version returned with the data on supporting servers. A reload discards any unsaved copy.
