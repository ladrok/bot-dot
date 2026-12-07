// A group's message record (ADR 018, ADR 019): the one place that knows what the fields of a message mean together.
//
// A message is kept once, in its group's own file (lib/groups.js messagesFile), one JSON object a message, and
// lib/group-chat.js loads and saves that file. The file is the contract: this module is plain functions over the
// plain object, so a message read from a file that an older botdot wrote is read as it stands, and nothing here keeps
// a field of its own. The fields stay as they are stored; the names are this module's. Its reads ask a message what
// stage it is at, who wrote it and who it was for; its moves are the writes that change several fields together, each
// keeping the rules that hold them consistent in one place.
//
// The fields (an optional one is absent until it holds something):
//   id, text, at   the message, the owner's words as sent, and when. `key`: the message's key (lib/message-keys.js).
//   attachments    the files the owner attached, kept once in the group's own folder (lib/groups.js filesDir):
//                  [{ name, file, size, readable }]. A member's run is handed its own copy as its turn starts (ADR 020).
//   to             the members that were to get a turn, in the group's order: all of them, or those mentioned, or those
//                  the router picked, or the lead
//   mentioned      the owner named them
//   together       it has "@all" (#124; anywhere in an owner's message since #2027, at the start of a Project Manager's):
//                  every member's turn is given at once, each answers on its own, and a reply hands on to nobody. `text`
//                  keeps "@all" as it was written; a turn is asked without it when it stood first, and as written otherwise.
//   line           the members whose turn has not come yet, in order: those of `to`, then those a reply handed the work on
//                  to. No member is in it twice. The member whose question to the owner was open as the message was sent,
//                  without a mention, is the first of it (ADR 020). A member whose earlier turn of this message works in
//                  the background keeps its place until that turn has ended (#2015).
//   handed         for a member of `line` that a reply named: who handed the work on, { [botId]: { id, name, emoji, color,
//                  run? } }, run being the reply's run: the chat a turn reads marks that reply (#2021). A member without an
//                  entry has its turn from the owner's message.
//   turns          the turns given, in the order given: [{ botId, runId, by?, read?, dropped?, background?, closing? }]. A
//                  turn is written here before its run exists, so a restart gives none twice. Its run has a record once it
//                  started; while it waits for a busy member it is an item of that member's queue (the kind 'turn') and has
//                  none. by: the member that handed it on. read: its reply was read for the members it names, so that it
//                  hands on once. dropped: it was taken out of the queue, and never starts. background: when its run was
//                  still at work TURN_MS after it started (#509): the line went on without it, and its reply comes when it
//                  ends. closing: it is the lead's last word (ADR 201). A turn's flags are not this module's (lib/group-chat.js).
//   limit          when the line stopped at the limit (LIMIT replies since the owner wrote or said "Go on"): no turn of it
//                  starts, and what waited is back in `line`, until the owner says "Go on" or "Stop all"
//   wentOn         the owner's last "Go on": { at, replies }, replies being how many the message had then. The count starts
//                  there again.
//   stopped        when "Stop all" ended its line
//   silent         the members that had nothing to add, kept when the line ended with no reply at all (end, ADR 019)
//   ownNoTurn      what the owner's own message named that got no turn, as it was sent (#2018): { paused?, outside? }, each
//                  [{ id, name }]: members it named that are paused, and bots of the account it named that are no member.
//                  Handed out as `noTurn` of the message; not `noTurn` below, which is by reply.
//   noTurn         for a reply whose hand-on gave no turn, as the reply was read: { [runId]: { paused?, outside?, left? } }
//                  (ADR 019). paused: [{ id, name }], members it named that are paused; outside: [{ id, name }], bots of the
//                  account it named that are no member; left: { writer, named }, the writer left the group while it worked
//                  and `named` are the members it named. Kept as read: a change of the group later changes none.
//   done           nothing of it is left: no turn to come, none waiting, none at work. A reply that hands on, of a run that
//                  carried on after the owner's OK, opens it again.
//   from           a member wrote it on its own (post, #459, ADR 077): its id. It holds no owner's words: its text is the
//                  reply of a run of that member (`posted` on the run), which the chat draws as any reply, and the message
//                  itself is shown nowhere, counts as no word of the owner's and cannot be taken back. Only the members it
//                  names have a turn, handed on by that member (`handed`); `to` is empty.
//   lead           a team's chat (#697): the message named nobody and went to the team's lead, this bot's id. The lead answers
//                  or hands the parts on; the router is not asked.
//   closeBy        the lead whose last word (ADR 201) is put on `line` and has not started
//   answer         the team's one answer (ADR 201): the id of the lead's reply that ended the line after other members spoke
//   routing        the router (lib/group-router.js, ADR 081) is being asked who the message is for: no turn of it starts yet.
//                  A restart in between is an answer the router could not give (`routed.fell` 'restart').
//   routed         what the router decided, kept for audit: { picked: [botId], ms, by } (only they are in `to` and the line)
//                  or { fell: why, ms, by }: 'everyone' (the router read it as for everyone: every member), or 'failed',
//                  'late', 'unsure', 'restart' (it could not place it): the member that spoke last has the turn alone, `last`
//                  being its id (#2023), or every member when there is none. by: 'haiku' or 'jev' (#513), the one that answered.
//   question       the open question this message answers with one of its buttons' words (a tapped answer): { runId, botId,
//                  botName, text }
//   pm             the Project Manager wrote it, not the owner (ADR 217): the Chief chat that wrote it, which its team's
//                  answer goes back to, once (`pmTold`: when it did). `as`: as the project's lead, the bot the owner picked
//                  (ADR 227). `web`: it is told the page it asked about is read from the web (#2015).
const { findAll } = require('../public/mentions.js');

// ---------- the text ----------

// "@all" (#124, #2027): a message of the owner's with it anywhere, written as a mention is (public/mentions.js findAll:
// not in code, a word or an address), is for every member at once. Returns the text it is asked with, or null: it is no
// such message. At the start "@all" is left out ('' when nothing follows, a comma or colon after it with it); further
// in the text stays as written. The Project Manager's message (`pm`, ADR 217) keeps the rule of #124: "@all" counts
// only at its very start, then a space, a line or its end; its prose is no mention of everyone wherever else it stands.
const ALL_AT_START = /^\s*@all(?:\s+|$)/i;
const togetherText = (text, { pm = false } = {}) => {
  if (typeof text !== 'string') return null;
  if (pm) return ALL_AT_START.test(text) ? text.replace(ALL_AT_START, '').trim() : null;
  const first = findAll(text, { all: true, allAnywhere: true })[0];
  if (!first) return null;
  return (text.slice(0, first.start).trim() ? text : text.slice(first.end).replace(/^[,:]/, '')).trim();
};
// What the message says to the bots: its text, without "@all" when it starts with it.
const said = (m) => (m.together ? togetherText(m.text, { pm: !!m.pm }) ?? m.text : m.text);
// Whether the turns of the message are told that the page it asked about is read from the web (#2015).
const afterWeb = (m) => !!m.web;

// ---------- who wrote it ----------

// A member's post (`from`), the Project Manager's message (`pm`) or the owner's: a message is one of the three.
const isPost = (m) => !!m.from;
const isPostOf = (m, botId) => m.from === botId;
const fromChief = (m) => !!m.pm;
const isOwners = (m) => !m.from && !m.pm;
// The Chief chat that wrote it as the Project Manager, or null.
const chiefChat = (m) => m.pm || null;
// The bot the owner picked as the project's lead, for a message of the Project Manager's; or null.
const speaksAs = (m) => (m.pm && m.as ? m.as : null);
// The owner's last message that answers a question with one of its buttons' words (a tapped answer).
const answersQuestion = (m) => !!m.question;

// ---------- what stage it is at ----------
// The stages overlap: a line that "Stop all" ended or that stopped at the limit is `done` later and keeps `stopped`
// or `limit` as it was, and what the apps are handed (shownFlags) is read from each field as it stands.

// Nothing of it is left: no turn to come, none waiting, none at work.
const isDone = (m) => !!m.done;
// The router is being asked who it is for: no turn of it starts yet (ADR 081).
const isSorting = (m) => !!m.routing;
// "Stop all" ended its line (the owner).
const isStopped = (m) => !!m.stopped;
// The line stopped at the limit, and has not been taken up since: also when it ended later.
const atLimit = (m) => !!m.limit;
// The line is stopped at the limit and waits for the owner: not over.
const heldAtLimit = (m) => !!m.limit && !m.done;
// The line goes on: not over, and not stopped at the limit.
const isGoing = (m) => !m.done && !m.limit;
// When it stopped at the limit.
const limitAt = (m) => m.limit;
// How many replies it has had since the owner wrote it or last said "Go on" (ADR 019), given how many it has had in all.
const repliesSinceOwner = (m, replies) => replies - (m.wentOn?.replies || 0);

// ---------- who it was for ----------

// It has "@all": every member's turn is given at once (#124).
const isTogether = (m) => !!m.together;
// A reply hands the work on to the members it names, except in a line that "Stop all" ended and in one given at once.
const canHandOn = (m) => !m.stopped && !m.together;
// The router read it as for everyone: every member has the turn (ADR 081).
const readAsEveryone = (m) => m.routed?.fell === 'everyone';
// The lead may have its last word (ADR 201) in the line of this message: not "@all", a member's post, a line "Stop all"
// ended or one at the limit. And the team's answer is kept for a line that is not "@all" and no post.
const leadMayClose = (m) => !m.together && !m.from && !m.stopped && !m.limit;
const leadMayAnswer = (m) => !m.together && !m.from;

// The facts of the message that a turn is told (lib/group-turn.js TurnFacts): who it was for and who wrote it.
function briefOf(m) {
  return {
    mentioned: !!m?.mentioned,
    mentionedAlone: !!(m?.mentioned && m.to.length === 1),
    routed: !!(m?.routed?.picked || m?.routed?.last),
    lastSpoke: m?.routed?.last || null,
    toLead: !!m?.lead,
    together: !!m?.together,
    posted: !!m?.from,
    question: m?.question ? { runId: m.question.runId, botId: m.question.botId } : null,
    pm: !!m?.pm,
  };
}

// ---------- what the apps are handed ----------

// The silent members kept on a message whose line is over, or null: they are handed out only while it has no reply.
const keptSilent = (m) => (m.done && m.silent && !m.stopped && !m.from && !m.limit ? m.silent : null);
// What of a message the apps are handed beside what the line says (docs/api.md, Groups), in the order it is handed out:
// atLimit, stopped, silent (the members that had nothing to add: given, already read by keptSilent), noTurn (what the
// owner's own message named that got no turn), together, answer, question, by ('chief') and as.
const shownFlags = (m, silent = []) => ({
  ...(m.limit && !m.done ? { atLimit: true } : {}),
  ...(m.stopped ? { stopped: true } : {}),
  ...(silent.length ? { silent } : {}),
  ...(m.ownNoTurn && !m.from ? { noTurn: m.ownNoTurn } : {}),
  ...(m.together ? { together: true } : {}),
  ...(m.answer ? { answer: m.answer } : {}),
  ...(m.question ? { question: m.question } : {}),
  ...(m.pm ? { by: 'chief' } : {}), // the Project Manager wrote it, not the owner (ADR 217)
  ...(m.pm && m.as ? { as: m.as } : {}), // as the project's lead, the bot the owner picked (ADR 227)
});
// What a reply's hand-on gave no turn, over the whole message: [[runId, { paused?, outside?, left? }]].
const noTurnOfReplies = (m) => Object.entries(m.noTurn || {});
// The Project Manager's message tells its team's answer to the Chief chat that wrote it, once, also when the line ends
// again after a run that carried on (ADR 217): whether that is still to be done, and what it is told.
const owesChief = (m) => !!m.pm && !m.pmTold;
const toldChief = (m, at) => { m.pmTold = at; };
const forChief = (m) => ({ message: { id: m.id, text: m.text, at: m.at, chatId: m.pm, ...(m.stopped ? { stopped: true } : {}), ...(m.limit ? { atLimit: true } : {}) }, answer: m.answer || null });

// ---------- the records ----------

// The owner's message, as it is kept when it is sent: `to` the ids of the members it is for, `line` those that have a
// turn, in order.
function ownersMessage({ id, text, at, key = null, attachments = [], to, mentioned = false, together = false, lead = null, routing = false, question = null, pm = null, as = null, web = false, ownNoTurn = {}, line }) {
  return { id, text, at, ...(key ? { key } : {}), ...(attachments.length ? { attachments } : {}), to, ...(mentioned ? { mentioned: true } : {}), ...(together ? { together: true } : {}), ...(lead ? { lead } : {}), ...(routing ? { routing: true } : {}), ...(question ? { question } : {}), ...(pm ? { pm } : {}), ...(pm && typeof as === 'string' && as ? { as } : {}), ...(pm && web ? { web: true } : {}), ...(Object.keys(ownNoTurn).length ? { ownNoTurn } : {}), line, turns: [] };
}
// A member's post: `named` the ids of the members it names, in the order they have it, each handed the work on by `by`
// ({ id, name, emoji, color }). One that names nobody is over at once.
function membersPost({ id, text, at, from, named, by }) {
  return { id, text, at, from, to: [], line: [...named], ...(named.length ? { handed: Object.fromEntries(named.map((b) => [b, by])) } : { done: true }), turns: [] };
}

// ---------- the moves ----------
// Each changes the fields that change together, and the caller saves.

// The line ends (ADR 019): nothing is left. `silent`: the members whose turn ended as a pass, in the order of their turns, as
// members; `replied`: the message has had a reply. Those that had nothing to add are kept when the owner's own message got
// no reply at all: not for a post, a line "Stop all" ended or one at the limit.
function end(m, silent, replied) {
  m.done = true;
  if (silent.length && !m.stopped && !m.from && !m.limit && !replied) m.silent = silent; else delete m.silent;
}
// A hand-on names a member (ADR 019): it has its turn at the end of the line, handed on by `by`. The line opens again when it had
// ended: the reply of a run that carried on after the owner's OK (reopen).
function handTo(m, botId, by) {
  m.line.push(botId);
  m.handed = { ...m.handed, [botId]: by };
}
function reopen(m) {
  delete m.done;
  delete m.silent;
}
// What a reply's hand-on gave no turn, kept under the reply's run (ADR 019, #2017).
function keepNoTurn(m, runId, what) {
  m.noTurn = { ...m.noTurn, [runId]: what };
}
// The limit (ADR 019): turns that waited or were lost leave where they were and are first in the line again, so that everything that
// waits is in one place and nothing of it starts by itself. `back`: those turns, in the order they were given.
function putBack(m, back) {
  for (const t of [...back].reverse()) {
    if (!m.line.includes(t.botId)) m.line.unshift(t.botId);
    if (t.by) m.handed = { ...m.handed, [t.botId]: t.by };
  }
}
function stopAtLimit(m, at) {
  m.limit = at;
}
// The line stopped at the limit has none of its members left in the group: it is no longer stopped.
function liftLimit(m) {
  delete m.limit;
}
// "Go on" (ADR 019): the line counts from `replies` again.
function goOn(m, at, replies) {
  m.wentOn = { at, replies };
  delete m.limit;
}
// "Stop all": the line is ended by the owner. No member is in it, none is handed the work on to, and a line that stopped at
// the limit is one that waits: its turns are dropped like any (the caller drops the turns that waited).
function endByOwner(m, at) {
  m.line = [];
  delete m.handed;
  delete m.limit;
  m.stopped = at;
}
// The next turn of the line is given (advance): the member at place `at` leaves it, with who handed the work on to it, if any.
function takeFromLine(m, at) {
  const [botId] = m.line.splice(at, 1);
  const by = m.handed?.[botId];
  if (by) { const { [botId]: _, ...rest } = m.handed; if (Object.keys(rest).length) m.handed = rest; else delete m.handed; }
  return { botId, by };
}
// The lead's last word (ADR 201): the lead is put on the line, and its turn, when it is given, is the closing one (takeClosing:
// whether `botId` is it).
function closeWith(m, leadId) {
  m.line.push(leadId);
  m.closeBy = leadId;
}
function takeClosing(m, botId) {
  const closing = m.closeBy === botId;
  if (closing) delete m.closeBy;
  return closing;
}
function keepAnswer(m, runId) {
  m.answer = runId;
}
// The router answered (ADR 081): the members it picked, best first, after `asker`, the member whose question is open,
// which keeps its first turn (ADR 020); and what it decided is kept. `ms`, `by`: as the router gave them.
function routedTo(m, picked, asker, { ms, by = {} }) {
  delete m.routing;
  m.line = asker ? [asker, ...picked.filter((id) => id !== asker)] : [...picked]; // the line is used up as turns are given
  m.to = m.to.filter((id) => m.line.includes(id));
  m.routed = { picked, ms, ...by };
}
// The router did not give it to anyone: every member's line stays, and `fell` says why. `unplaced` moves may follow.
function routedNobody(m, fell, { ms, by = {} }) {
  delete m.routing;
  m.routed = { fell, ms, ...by };
}
// A message the router did not place goes to one member after the asker: the team's lead (#759), or the member that spoke
// last (#2023, kept as `routed.last`). Both are members of `to`.
const aloneAfter = (m, first, asker) => {
  m.line = asker && asker !== first && m.to.includes(asker) ? [asker, first] : [first];
  m.to = m.to.filter((id) => m.line.includes(id));
};
function toLead(m, leadId, asker) {
  aloneAfter(m, leadId, asker);
  m.lead = leadId;
}
function toLastSpeaker(m, lastId, asker) {
  aloneAfter(m, lastId, asker);
  m.routed.last = lastId;
}

module.exports = {
  togetherText, said, afterWeb,
  isPost, isPostOf, fromChief, isOwners, chiefChat, speaksAs, answersQuestion,
  isDone, isSorting, isStopped, atLimit, heldAtLimit, isGoing, limitAt, repliesSinceOwner,
  isTogether, canHandOn, readAsEveryone, leadMayClose, leadMayAnswer, briefOf,
  keptSilent, shownFlags, noTurnOfReplies, owesChief, toldChief, forChief,
  ownersMessage, membersPost,
  end, handTo, reopen, keepNoTurn, putBack, stopAtLimit, liftLimit, goOn, endByOwner, takeFromLine, closeWith, takeClosing, keepAnswer,
  routedTo, routedNobody, toLead, toLastSpeaker,
};
