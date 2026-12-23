// What the Chief's tools mean for memory (ADR 017): which of them write notes, and which hand it text that
// is not the owner's. And which of them make or change a group, with the words botdot says of that (GRP-007).
// The Chief's MCP server (mcp-server.js), the Chief's turns (chief.js) and the botdot server read the same lists.
const { CHIEF, ELSEWHERE } = require('./tool-facts');
const chips = require('./chips');

// The Chief's own place for notes, as a note's `owner`: beside a bot's id and the shared notes' "_shared".
// A bot's id is eight hex characters, so no bot has it.
const CHIEF_NOTES = 'chief';

// What is known of each tool is one entry of lib/tool-facts.js; the lists here are read from it.
const inTurnOf = (what) => Object.keys(CHIEF).filter((name) => CHIEF[name].turn === what);

// The tools that write memory. Only a turn the owner started is given them, and the route behind them
// (POST /api/chief/memory) refuses a call from any other turn.
const MEMORY_WRITES = inTurnOf('memory');
// The tools that make or change a group (CONTEXT.md: Group). As for memory, only a turn the owner started is
// given them, and the routes behind them (POST /api/group-chats, PUT /api/group-chats/:id) refuse the Chief's
// call from any other turn: the Chief makes a group when the owner asks for one, never by itself.
const GROUP_WRITES = inTurnOf('group');
// The tools that make or change an item of the Vault (#181, #182, #183): an SSH key for the bots, which the Chief
// makes, shares and renames but never reads, and the ask to remove an entry, which the owner allows on a card. As
// for a group, only a turn the owner started is given them, and the routes behind them (POST /api/vault/ssh-keys,
// PUT /api/vault/:id, POST /api/vault/remove) refuse the Chief's call from any other turn.
const VAULT_WRITES = inTurnOf('vault');
// The owner's decision for the company (#694): what the owner said in a turn of theirs, never the Chief's own. The
// route behind it (POST /api/company/decisions) refuses the Chief's call from any other turn.
const COMPANY_WRITES = inTurnOf('company');
// An app built onto the Board, or changed (#2226): what the owner asked for in a turn of theirs. The route behind them
// (POST /api/app-builds…) refuses the Chief's call from any other turn.
const APP_WRITES = inTurnOf('app');
// Every tool that only a turn the owner started is offered.
const OWNERS_TURN_ONLY = [...MEMORY_WRITES, ...GROUP_WRITES, ...VAULT_WRITES, ...COMPANY_WRITES, ...APP_WRITES];

// What a tool's answer always holds that is not the owner's, by tool: 'bot', 'web', 'app' or 'file', or null for nothing of
// that kind (lib/tool-facts.js `reads`).
const ANSWERS = { ...Object.fromEntries(Object.entries(CHIEF).map(([name, { reads }]) => [name, reads])), ...ELSEWHERE };
const READS = Object.fromEntries(Object.entries(ANSWERS).filter(([, reads]) => reads));
const CLEAN = Object.keys(ANSWERS).filter((name) => ANSWERS[name] === null);

// The tools that bring a web page or a search into the Chief's chat. Once one has been asked for, that chat's
// session holds what the web wrote, and what the Chief changes from then on waits for the owner (server.js
// heldAfterWeb).
const WEB_READS = ['WebSearch', 'WebFetch'];
// Its own tools that do the same (lib/tool-facts.js `marksWeb`): its watches hold what botdot read at an address, a pull
// request or in a mail (ADR 248).
const MARKS_WEB = Object.keys(CHIEF).filter((name) => CHIEF[name].marksWeb).map((name) => `mcp__botdot__${name}`);

// What a turn has read once it asks for this tool (Claude Code's name for it), or null for nothing. A tool
// that neither list names counts as read ('unknown'): a new tool is clean only when someone says so here.
function readKind(name) {
  if (name === 'mcp__workspace__read_file') return 'file';
  const tool = String(name || '').replace(/^mcp__(botdot|connectors|remote)__/, '');
  return Object.hasOwn(ANSWERS, tool) && ANSWERS[tool] !== undefined ? ANSWERS[tool] : 'unknown';
}

// ---------- an SSH key the Chief makes ----------

const VAULT_SAY = {
  notNow: 'Not done: you make an SSH key only in a turn the user started by writing to you. Nothing was made. Say what you would have done; the user can tell you to.',
  noBitwarden: "No SSH key was made: SSH keys are kept in the user's Bitwarden, which is not connected. Tell them in one line to connect it on the Passwords page.",
  locked: "No SSH key was made: the user's Bitwarden is locked. Tell them in one line to unlock it in botdot, then ask again.",
  noPaste: 'A private key never goes through your chat: you only make a new one. The user adds a key of their own on the Passwords page.',
  self: 'You cannot use an SSH key: only bots do. Nothing was made.',
  selfChange: 'You cannot use an SSH key: only bots do. Nothing was changed.',
  noBot: (word, what = 'made') => `There is no bot "${String(word).slice(0, 60)}". Nothing was ${what}.`,
  notNowChange: 'Not done: you change an SSH key only in a turn the user started by writing to you. Nothing was changed. Say what you would have done; the user can tell you to.',
  noBitwardenChange: "Nothing was changed: SSH keys are kept in the user's Bitwarden, which is not connected. Tell them in one line to connect it on the Passwords page.",
  lockedChange: "Nothing was changed: the user's Bitwarden is locked. Tell them in one line to unlock it in botdot, then ask again.",
  noKey: (word) => `There is no SSH key "${String(word).slice(0, 60)}" in Passwords. list_vault shows them. Nothing was changed.`,
  onlyKeys: (name) => `Not changed: "${String(name).slice(0, 60)}" is no SSH key, and of any other entry you change only its category. The user changes a password, a token or a card on the Passwords page.`,
  nothing: 'Say what to change: the category, the bots to add or take off, or a new name.',
  noEntry: (word) => `There is no entry "${String(word).slice(0, 60)}" in Passwords. list_vault shows them. Nothing was changed.`,
  notNowRemove: 'Not done: you ask to remove an entry of the Vault only in a turn the user started by writing to you. Nothing was asked. Say what you would have asked; the user can tell you to.',
  remove: {
    noEntry: 'Say which entry to remove, by the name list_vault shows. Nothing was asked.',
    noTrash: "Nothing was asked: the user's Vault is not in Bitwarden, and only Bitwarden keeps a removed entry in its Trash. Tell the user which entry is no longer needed.",
    locked: "Nothing was asked: the user's Bitwarden is locked. Tell them in one line to unlock it in botdot, then ask again.",
    list: 'list_vault',
    declined: "The user said no to removing this recently. Don't ask again; leave the entry as it is.",
  },
  emptyVault: "Nothing was changed: the Vault lists nothing, so the user's Bitwarden is locked or not connected. Tell them in one line to unlock it in botdot, then ask again.",
};

// ---------- a group the Chief makes or changes ----------

const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`); // "A, B and C"

const GROUP_SAY = {
  self: 'You cannot be in a group: its members are bots. Nothing was made or changed.',
  notNow: 'Not done: you make and change a group only in a turn the user started by writing to you. Nothing was made or changed. Say what you would have done; the user can tell you to.',
  nothing: "Say what to change: the group's name, or the bots to add or take out.",
};

// What botdot says of a group the Chief made (before: null) or changed, written from the records as they were
// stored: { say, chip }. `say` is the sentence for the Chief to pass on; `chip` is the line the apps print under
// its reply, absent when the call changed nothing. names: a bot's id -> its name.
function groupChange(before, after, names = {}) {
  const called = (ids) => ids.map((id) => names[id] || id);
  const members = listed(called(after.members));
  const group = after.name;
  if (!before) return { say: `The group ${group} is made, with ${members}. It is in the user's list now: they write to it there.`, chip: chips.write({ line: 'madeGroup', group, bots: called(after.members) }) };
  const added = after.members.filter((id) => !before.members.includes(id));
  const out = before.members.filter((id) => !after.members.includes(id));
  const did = [
    ...(before.name !== group ? [{ line: 'renamedGroup', before: before.name, after: group }] : []),
    ...(added.length ? [{ line: 'addedToGroup', bots: called(added), group }] : []),
    ...(out.length ? [{ line: 'tookFromGroup', bots: called(out), group }] : []),
  ];
  // The same members in another order: the order the turns are given in.
  if (!did.length && before.members.join() !== after.members.join()) did.push({ line: 'groupOrder', group });
  if (!did.length) return { say: `Nothing changed: the group ${group} has ${members}.` };
  return { say: `${did.map((part) => chips.textOf(part)).join('. ')}. The group ${group} now has ${members}.`, chip: chips.write(did) };
}

module.exports = { WEB_READS, MARKS_WEB, CHIEF_NOTES, MEMORY_WRITES, GROUP_WRITES, VAULT_WRITES, COMPANY_WRITES, APP_WRITES, OWNERS_TURN_ONLY, READS, CLEAN, readKind, GROUP_SAY, VAULT_SAY, groupChange };
