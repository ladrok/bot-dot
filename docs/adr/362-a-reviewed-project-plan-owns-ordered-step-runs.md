# ADR-362: A reviewed project plan owns ordered step runs

- **Status:** Accepted
- **Owning task:** [#2284](https://github.com/ladrok/bot-dot/issues/2284)

## Context

The Project Manager's team chat can start work, but neither a bot's chat reply nor a checked Board to-do is a durable signal that the next dependent assignment should start.

## Decision

Store the exact ordered plan, resolved bots and approval revision in the project. Its manager stages it; only the owner approves or stops it. A team resolves to its current lead before review. A change to the project or bots that changes the reviewed scope invalidates execution. The ordinary scheduler receives a stable run ID for each ready step. The previous run's recorded result is data, not a new instruction or an approval. Existing action, tool and login approvals still apply; a refused, abandoned or unresolved approval does not let the next step start.

## Alternatives

Treat the weekly plan or Board to-do as a queue: both can change independently of any run. Ask the Project Manager to infer completion from chat: it cannot deduplicate a completion across a restart. Add an independent execution engine: it would duplicate bot permissions, queues and recovery.

## Consequences

The Board can show the run behind each completed step and the final result. An assigned manager can make its final report a reviewed step; for the Chief fallback the Board publishes the last reviewed bot run's result without a separate unreviewed Chief turn. Restart reconciliation uses the stored run IDs. This does not change manual team chat hand-offs.
