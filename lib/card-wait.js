// How long a tool waits for a card's questions (#1885), in one place so the server's wait and the tool's own timeout
// cannot drift: the add/change of the Chief and of a bot wait for the questions call (45 s, lib/project-board.js
// askCard) up to SETTLE_MS, and a tool's HTTP call to botdot must outlast that wait (CALL_MS), or the call is
// aborted though the card was made and a retry is refused as a duplicate.
const ASK_MS = 45_000; // the questions call's own limit
const SETTLE_MS = ASK_MS + 1_000;
const CALL_MS = SETTLE_MS + 15_000;
module.exports = { ASK_MS, SETTLE_MS, CALL_MS };
