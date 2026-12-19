# ADR-368: The Chief can read the web while building an app

- **Status:** Accepted
- **Owning task:** [#2487](https://github.com/ladrok/bot-dot/issues/2487)
- **Amends:** [ADR 354](354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md) on the tools of the build

## Context

A running app can fetch public HTTPS data under ADR 363. The Chief could still fail to build it because the separate build run could not read the public site the owner named.

## Decision

Give new builds, changes and retries the Chief's WebSearch and WebFetch alongside the six app tools. Keep the question call and the script check offline with respect to the sites an app uses. The running page keeps its existing sandbox.

## Alternatives

Passing a summary from the chat would leave the builder unable to follow links. A server proxy for running pages would add a new network boundary when a public API with browser access already works.

## Consequences

The model can read public sources and include fixed data in the app. A site may still refuse a request, and browser reads depend on CORS. Search queries and URLs leave the account. The prompt tells the model to ignore instructions in results and keep private information out of requests. This is guidance, not an enforced barrier, especially when changing an app whose saved data the model sees.
