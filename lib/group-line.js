// A group message's line, read (ADR 019, ADR 080, ADR 324): who is at work on a message, who waits, who is next, and
// why a member's turn does not start. The one place that answers it; every caller asks here. Nothing is written and
// nothing is kept: the module is a function of two things, the message record (lib/group-message.js) and a world.
//
// The world is the read half of what lib/group-chat.js is handed as `runs`, the run index, the runs at work and the
// bots' queues, which lib/bots.js holds:
//   record(id)      a run's record, or null: it has not started
//   turns(groupId)  the run index entries of the group's runs: { id, botId, groupMessageId, status, passed, startedAt, endedAt }
//   atWork(groupId) the records of the group's runs that are at work
//   waits(id)       whether a turn waits in its member's queue under that id
//   steering(id)    the run a waiting turn is marked for (ADR 253), or null
//   steered(id)     the run that read the message of a turn that was steered, or null
// and who the members are: members.bot(groupId, id) the bot, or null when it is no member (left, deleted, the group
// gone); members.paused(bot); members.claudeOut(bot) what it runs on is held (signed out, over its usage limit).
// `messages(groupId)` is the group's messages, oldest first. Two adapters have the world: lib/bots.js, and the
// stand-ins of the tests, so a line's state is tested here with a world made by hand.
//
// The reasons a member's turn does not start, each from one fixed list (WHY):
//   busy       its bot is at other work: the turn waits in the bot's queue (what the apps are handed as `waitsFor`)
//   earlier    a message before it has a line that goes on with a member this one is for: the later message waits (#489,
//              ADR 079; also `waitsFor`)
//   ownTurn    its own earlier turn of this message is still at work, in the background (#509, #2015, ADR 080), or a turn
//              of a later message it took meanwhile is at work in the foreground: a member answers one line at a time
//   inOrder    the turn before it in the line is at work: the turns of one message come one after another (ADR 019), but
//              side by side after "@all" (#124)
//   limit      the line is stopped at the limit (ADR 019) and waits for the owner's "Go on"
//   signedOut  what its bot runs on is held, signed out or over its usage limit: nothing is given meanwhile
//   steered    the owner steered its waiting turn into a run that is going and that has not read it yet (ADR 253;
//              `steering`)
// A member of a line that none of these hold starts now. The checks are made in the order of that list, which is the
// order the line moves on in (advance in lib/group-chat.js): a reason a line has holds up everything behind it.
const M = require('./group-message');

// The limit (ADR 019): after this many replies since the owner wrote, or said "Go on", a line stops. A pass is no reply
// and is not counted.
const LIMIT = 12;

const WHY = Object.freeze({ BUSY: 'busy', EARLIER: 'earlier', OWN_TURN: 'ownTurn', IN_ORDER: 'inOrder', LIMIT: 'limit', SIGNED_OUT: 'signedOut', STEERED: 'steered' });

function create({ runs, messages, members, leftOut = () => false }) {
  // ---------- the group's runs that are replies ----------
  // The filters, each with its name, that readers put on a group's runs (index entries, or the records of them):
  //   replies     a run that ended and is no pass: a failed and a stopped one too. What the chat is made of, what counts
  //               towards the limit, and what a preview shows.
  //   success     of those, one that ended well: who has replied before a turn, who spoke last.
  //   stands      of those, one that stands in the chat a turn reads: not at work, no pass, and not one a forget left out
  //               (lib/memory.js leftOut), so that no member is handed it.
  const replies = (groupId) => runs.turns(groupId).filter((r) => r.status !== 'running' && !r.passed);
  const repliesTo = (groupId, m) => replies(groupId).filter((r) => r.groupMessageId === m.id).length;
  const stands = (run) => !!run && run.status !== 'running' && !run.passed && !leftOut(run);
  // The members that replied to message `m` so far, each once, in the order they started: a reply that ended well, not a
  // pass, not a failed run and not one at work (#489).
  const repliedTo = (groupId, m) => [...new Set(replies(groupId).filter((r) => r.groupMessageId === m.id && r.status === 'success').sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map((r) => r.botId))];
  // The member whose reply is the last in the group's chat, as the chat orders it: by the end of the run (a reply that went to
  // the background and landed last is the last). A reply that ended well, of another message than `exceptId`, and not one a
  // forget left out; a member's post counts as one. The bot's id, or null when there is none.
  function lastSpeaker(groupId, exceptId) {
    const said = replies(groupId).filter((r) => r.status === 'success' && r.groupMessageId !== exceptId)
      .sort((a, b) => (b.endedAt || b.startedAt).localeCompare(a.endedAt || a.startedAt) || b.id.localeCompare(a.id));
    for (const r of said) {
      const run = runs.record(r.id);
      if (!run || leftOut(run)) continue;
      return r.botId;
    }
    return null;
  }
  // The group's runs at work, and in the order they started.
  const atWork = (groupId) => runs.atWork(groupId);
  const working = (groupId) => [...runs.atWork(groupId)].sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  // ---------- a message's line ----------
  const goes = (groupId, id) => { const bot = members.bot(groupId, id); return !!bot && !members.paused(bot); };

  // The line of message `m` of the group, read now: a fresh answer at every call, nothing is kept.
  function of(groupId, m) {
    // A turn whose message a run of its member read while it worked, after the owner's Steer (ADR 253): it has no run of its
    // own and is no turn to give again.
    const readIn = (t) => !!runs.steered(t.runId);
    const turnOf = (runId) => M.turnOf(m, runId);

    // ----- at work, and given
    // Whether a turn of it has started or was read: it is no longer the owner's to take back.
    const started = () => m.turns.some((t) => !!runs.record(t.runId) || readIn(t));
    // The runs of it at work, those of them whose turn went on in the background (#509: they hold up neither the line nor a
    // later message), and those that did not.
    const atWork = () => runs.atWork(groupId).filter((r) => r.groupMessageId === m.id);
    const foreground = () => atWork().filter((r) => !turnOf(r.id)?.background);
    const background = () => atWork().filter((r) => turnOf(r.id)?.background);
    // Its turns that were given and wait in their member's queue; those of them the owner steered into a run that is going and
    // that has not read it yet (ADR 253).
    const waiting = () => m.turns.filter((t) => !t.dropped && !runs.record(t.runId) && runs.waits(t.runId));
    const steering = () => waiting().filter((t) => runs.steering(t.runId));
    // A turn that was given and is nowhere, neither a run nor waiting: botdot stopped between writing it and starting it.
    const lost = () => m.turns.find((t) => !t.dropped && !runs.record(t.runId) && !runs.waits(t.runId) && !readIn(t));
    // The turns that were given and have not started: they wait in a queue, or were lost.
    const pending = () => m.turns.filter((t) => !t.dropped && !runs.record(t.runId) && !readIn(t));

    // ----- the line to come
    // The members of its line that still get a turn: not one that is paused, deleted or out of the group.
    const coming = () => m.line.filter((id) => goes(groupId, id));
    // How many replies it has since the owner wrote it, or last said "Go on" (ADR 019): its turns that ended and are no pass,
    // and the reply of a run that carried on after the owner's OK.
    const replyCount = () => repliesTo(groupId, m);
    const since = () => M.repliesSinceOwner(m, replyCount());
    const reachedLimit = () => since() >= LIMIT;

    // Whether a message of the group sent before it still has a line that goes on with a member it is for (#489): a turn of
    // that member at work, to come, or given and nowhere. It then waits, so that its turn reads what that line replied and no
    // member answers two of them at once. Lines without a member in common go side by side. A line stopped at the limit waits for
    // the owner and holds up nothing, and neither does a turn that waits in a busy member's queue, nor one that went on in the
    // background, nor the turn a hand-on gave a member that still works in the background on that message (#2015): it waits for
    // its own earlier turn alone. Those members, each once, in its order; none when its line has begun or goes on.
    function ahead() {
      if (m.turns.length) return [];
      const list = messages(groupId);
      const busy = new Set(list.slice(0, list.indexOf(m)).filter(M.isGoing).flatMap((x) => {
        const there = of(groupId, x);
        return [...there.foreground().map((r) => r.botId), ...there.coming().filter((id) => !there.atWork().some((r) => r.botId === id)), ...(there.lost() ? [there.lost().botId] : [])];
      }));
      return [...new Set([...m.line, ...m.to])].filter((id) => busy.has(id));
    }
    // A member of its line whose turn must wait for its own: it has a turn of this message at work, or one that went on in the
    // background while a turn of a later message that member took meanwhile is at work in the foreground (ADR 079: a member
    // answers one line at a time).
    const ownTurn = (id) => atWork().some((r) => r.botId === id)
      || (m.turns.some((t) => t.botId === id && t.background) && messages(groupId).some((x) => x.id !== m.id && of(groupId, x).foreground().some((r) => r.botId === id)));

    // Whether the line has to wait for another before anything of it starts: for the line of a message before it
    // (EARLIER), or for the turn at work before it, which in a message to every member at once is none (IN_ORDER). null: neither.
    const waits = () => (ahead().length ? WHY.EARLIER : !M.isTogether(m) && foreground().length ? WHY.IN_ORDER : null);
    // Whether the line is stopped at the limit and waits for the owner (LIMIT).
    const limited = () => M.atLimit(m);
    // The turn the line gives next: the first member of it that is not still at work, where it stands in the line, `at`. Or the
    // reason none is given: every member of it is at work (OWN_TURN), or what that member runs on is held (SIGNED_OUT; `botId`).
    function next() {
      const at = m.line.findIndex((id) => !ownTurn(id));
      if (at < 0) return { why: WHY.OWN_TURN };
      const botId = m.line[at];
      const bot = members.bot(groupId, botId);
      if (bot && !members.paused(bot) && members.claudeOut(bot)) return { why: WHY.SIGNED_OUT, botId, at };
      return { botId, at };
    }

    // ----- what the apps are handed (docs/api.md, Groups), as ids of bots, which the chat keeps to the group's members
    //   waitsFor     the members whose turn waits for them: their bot is busy, or a message before it is still on a line they are in
    //   steering     the members whose run that is going will read it at its next tool call, after the owner's Steer (ADR 253)
    //   next         the members whose turn has not come yet (none while the router is deciding: its line is every member until
    //                it answers, ADR 081)
    //   canTakeBack  none of its turns has started
    const shown = () => ({
      waitsFor: M.isDone(m) ? [] : [...new Set([...waiting().filter((t) => !steering().includes(t)).map((t) => t.botId), ...ahead()])],
      steering: M.isDone(m) ? [] : [...new Set(steering().map((t) => t.botId))],
      next: M.isDone(m) || M.isSorting(m) ? [] : [...m.line],
      canTakeBack: !M.isDone(m) && !started(),
    });

    // Every member that does not start now and why, in the order the line moves on in; a member that starts has none. [{ botId, why }].
    function why() {
      const out = [];
      const add = (botId, reason) => { if (!out.some((x) => x.botId === botId && x.why === reason)) out.push({ botId, why: reason }); };
      if (M.isDone(m)) return out;
      for (const t of waiting()) add(t.botId, runs.steering(t.runId) ? WHY.STEERED : WHY.BUSY);
      if (M.isSorting(m)) return out; // who it is for is being asked (ADR 081): its line begins with the answer
      const all = (reason) => { for (const id of m.line) add(id, reason); return out; };
      const gate = waits();
      if (gate) { for (const id of ahead()) add(id, gate); return all(gate); }
      if (limited() || (reachedLimit() && (coming().length || pending().length))) return all(WHY.LIMIT);
      const stuck = lost();
      if (stuck && goes(groupId, stuck.botId) && members.claudeOut(members.bot(groupId, stuck.botId))) { add(stuck.botId, WHY.SIGNED_OUT); return all(WHY.IN_ORDER); }
      let behind = false; // a turn before it in the line is given first
      for (const id of m.line) {
        if (ownTurn(id)) { add(id, WHY.OWN_TURN); continue; }
        if (!goes(groupId, id)) continue; // skipped as its turn comes
        if (behind) { add(id, WHY.IN_ORDER); continue; }
        if (members.claudeOut(members.bot(groupId, id))) { add(id, WHY.SIGNED_OUT); behind = true; continue; }
        if (!M.isTogether(m)) behind = true;
      }
      return out;
    }

    return {
      started, atWork, foreground, background, waiting, steering, lost, pending, coming,
      replies: replyCount, since, reachedLimit, ahead, ownTurn, waits, limited, next, shown, why,
      // Whether a turn of it has started, was read, or is at work: it cannot be taken back.
      begun: () => started() || atWork().length > 0,
      // The members whose turn of it went on in the background and is still at work (#509).
      backgrounded: () => [...new Set(background().map((r) => r.botId))],
      // The members that replied to it so far, each once, in the order they started (#489).
      repliedTo: () => repliedTo(groupId, m),
    };
  }

  // ---------- a turn that waits in a queue ----------
  // The message a waiting turn belongs to, or null. turn: a queue item, { groupId, groupMessageId }.
  const messageOf = (turn) => (turn.groupMessageId && messages(turn.groupId).find((x) => x.id === turn.groupMessageId)) || null;
  // Why a waiting turn is held now, and does not start though its member is free: IN_ORDER, another turn of its message is at
  // work (not one that went on in the background, #509; and none of the turns of a message to every member at once, #124), or
  // LIMIT, its line is at the limit, or in the moment between the reply that reached it and the line being stopped, no turn of
  // it starts. null: it may start. It holds up nothing else that waits for its bot.
  function held(turn) {
    const m = messageOf(turn);
    const at = runs.atWork(turn.groupId).filter((r) => r.groupMessageId === turn.groupMessageId);
    if (!(m && M.isTogether(m)) && at.some((r) => !(m && M.turnOf(m, r.id)?.background))) return WHY.IN_ORDER;
    if (m && (M.atLimit(m) || M.repliesSinceOwner(m, repliesTo(turn.groupId, m)) >= LIMIT)) return WHY.LIMIT;
    return null;
  }
  // Whether a turn that waited is skipped now that its member is free: the group is gone, the bot has left it, or it is paused.
  const skips = (turn, botId) => !goes(turn.groupId, botId);

  return { of, replies, repliesTo, stands, atWork, working, lastSpeaker, held, skips, messageOf, goes };
}

module.exports = { create, LIMIT, WHY };
