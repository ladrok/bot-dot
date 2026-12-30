// The Linux users botdot runs as in its container, where separate users are on: one list for the privilege broker, which makes
// them and starts processes as them, and for the server, which tells by them whose a connection is (lib/identity.js).
const SERVER_UID = 60000; // the HTTP server
const TOOLS_UID = 60400; // downloads and unpacks the bots' installed tools (ADR 007)
const CHIEF_UID = 60500;
const TRY_UID = 60600; // starts a Board app's scripts once, to see whether they start (ADR 379); it owns nothing
const CHIEF_AGY_UID = 60700;
const FIRST_BOT_UID = 61000;
const LAST_BOT_UID = 61999;

// Google's `agy` for each of them: a user of its own beside the bot's or the Chief's, so that the copy of the account's sign-in a run
// works on is closed to that bot's commands (ADR 380).
const AGY = 'agy:'; // its name to the broker and in the file calls: `agy:<bot>` or `agy:chief`
const AGY_OFFSET = 1000;
const agyUid = (uid) => (uid === CHIEF_UID ? CHIEF_AGY_UID : uid + AGY_OFFSET);

const isBot = (uid) => uid >= FIRST_BOT_UID && uid <= LAST_BOT_UID;
const isAgy = (uid) => uid === CHIEF_AGY_UID || isBot(uid - AGY_OFFSET);
// Every number botdot keeps for users of its own: one of them that is not known by name is a stranger, never the owner.
const isOwn = (uid) => uid >= 60000 && uid <= 62999;

module.exports = { SERVER_UID, TOOLS_UID, CHIEF_UID, TRY_UID, FIRST_BOT_UID, LAST_BOT_UID, AGY, agyUid, isBot, isAgy, isOwn };
