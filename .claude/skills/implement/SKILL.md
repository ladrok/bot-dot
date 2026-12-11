---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Before every commit, stage the change (`git add`) and call the Skill tool with "code-review" to review the staged change (fixed point: `HEAD`, diff `git diff --cached`). Fix the valid findings, review again until none is left, then run `node scripts/review-gate.js --approve` on the same staged change and commit your work to the current branch. A hook blocks the commit until that approval, and an edit after it needs a new review.
