// The glue between a group and a bot's runs (ADR 018, ADR 019, ADR 324; #2058, the last step of #2029). A group's chat
// (lib/group-chat.js) decides who has a turn and writes the message; a turn is a run of its member's, and runs, queues
// and the run index are the bots' (lib/bots.js). What joins the two is here, as a factory that is handed what it uses
// of the bots' machinery as arguments and requires none of lib/bots.js:
//   - `runs`, the dependency the group's chat is made with: its read half, which is the world of lib/group-line.js
//     (the run index, the runs at work, the queues: ADR 324), and its act half (start a turn, drop it, stop it,
//     steer it, post a member's words),
//   - a turn in the queue, a kind of its own (`isTurn`), and steering a waiting turn into a run that is going (ADR 253),
//   - what a turn is told of its group (`told`), and of the bots outside it that a member may ask (ADR 219),
//   - the places where a run's life tells the group something (`started`, `read`, `ended`, `dropped`, `steered`,
//     `refresh`) and the two questions the queue asks of the line (`held`, `skips`),
//   - the group's files in a member's workspace (`files`, ADR 020), and a member's post (`postToGroup`, #459).
// The runs, the queues, the run index and `startRun` stay in lib/bots.js. The stand-ins of the tests are the second
// adapter of the world; this is the production one.
const path = require('path');
const chatHistory = require('./chat-history');
const choicesLib = require('./choices');
const groupChatLib = require('./group-chat');
const groupUpload = require('./group-upload');
const { oneLine } = require('./prompt-text');

const ASK_MAX = 3; // asks of one turn (ADR 219)

// A turn in a group that waits for a busy member (ADR 019), as a kind of its own: `groupId`, `groupMessageId`
// and the id its run will have. It is no part of the bot's own chat.
const isTurn = (item) => item.kind === 'turn';
// The group and the owner's message a waiting item belongs to, as its run will carry them.
const groupOf = (item) => (item.groupId ? { groupId: item.groupId, ...(item.groupMessageId ? { groupMessageId: item.groupMessageId } : {}), ...(item.handedBy ? { handedBy: item.handedBy } : {}) } : {});

// deps (all of them the bots'):
//   chat(), notes()   the group's chat and its notes, which are made with what this returns: asked when used
//   groups, bots      the groups (lib/groups.js) and the bots' store
//   queues, active, runsIndexed, steeredInto
//                     the world: the bots' queues (botId -> [item]), the runs at work (runId -> { meta, groupSteerable }),
//                     the run index (a function: the Map of runs by id) and what each run read of what was steered into it
//   readMeta, writeMeta, indexRun, announceFinished, workspaces
//                     a run's record, its memory, its announcement, and the folder of the bots' workspaces
//   enqueue, pull, saveQueue, drainQueue, hasOwnersPlace, ownerMax(), tooMany
//                     the queue's own functions, the places of the owner's messages in it, and the refusal for a full one
//   askBot, didNotStart, stopTurn, newRunId, askedElsewhere, openingLine, workingLine, heldWords
//                     starting or queueing a run, the run that never started, ending a turn, a new run's id, whether the
//                     bot asked someone elsewhere, what a run said when it began and as it works, and why a bot that is
//                     not at work is not (signed out, over its usage limit), as a sentence or ''
//   mayMessage, reach the bots a member may message, and what a bot can reach (ADR 219)
function create(d) {
  const { groups, bots, queues, active, steeredInto } = d;
  const log = (where, e) => console.error(`[groups] ${where}: ${e.message}`);

  // ---------- what the group's chat reads of the runs: the world of lib/group-line.js ----------

  // The run that is going in this group and may take a steered message (ADR 253), or null. Only a run in the same
  // chat takes it: the member's reply stands where the owner wrote.
  const groupRunOf = (botId, groupId) => [...active.values()].find((a) => a.meta.botId === botId && a.meta.groupId === groupId && a.meta.status === 'running' && a.groupSteerable) || null;
  // The mark of a waiting turn: the run it is steered into, or null.
  const steeringTurn = (id) => { for (const q of queues.values()) { const x = q.find((y) => isTurn(y) && y.runId === id); if (x) return x.steering || null; } return null; };
  const read = {
    question: (run) => choicesLib.line(run),
    askedElsewhere: (botId, run, groupId) => d.askedElsewhere(botId, run, groupId),
    record: (id) => d.readMeta(id),
    waits: (id) => [...queues.values()].some((q) => q.some((x) => isTurn(x) && x.runId === id)),
    steering: (id) => steeringTurn(id),
    steerDelivery: d.steerDeliveryOf,
    steered: (id) => { d.runsIndexed(); return steeredInto.get(id) || null; }, // the index holds what each run read, also after a restart
    atWork: (groupId) => [...active.values()].filter((a) => a.meta.groupId === groupId).map((a) => a.meta),
    turns: (groupId) => [...d.runsIndexed().values()].filter((r) => r.groupId === groupId),
    openingLine: (id) => d.openingLine(id),
    workingLine: (id) => d.workingLine(id),
  };

  // ---------- what the group's chat does with them ----------

  function cantSteerInGroup(bot, groupId) {
    const mine = [...active.values()].filter((a) => a.meta.botId === bot.id && a.meta.status === 'running');
    if (mine.some((a) => a.meta.groupId === groupId)) return `${bot.name} can't read messages in what it is doing now. This starts when it is free.`;
    if (mine.length) return `${bot.name} is working in another chat. This starts when it is free.`;
    return d.heldWords(bot) || `${bot.name} is not working now. This starts by itself.`;
  }
  // The owner presses Steer on a message of a group that waits for a busy member (ADR 253): the member's turn of it is
  // marked for the run of the member's that is going in that group, which reads it at its next tool call (takeSteered).
  // turn: what lib/group-chat.js asks a turn with ({ id, prompt, groupId, groupMessageId, sentAt }); a turn that waits is
  // marked, one that was not given yet (its message waits for the lines before it) is queued marked. Throws with 409
  // when no run can take it.
  function steerTurn(bot, turn) {
    const run = groupRunOf(bot.id, turn.groupId);
    if (!run) throw Object.assign(new Error(cantSteerInGroup(bot, turn.groupId)), { status: 409 });
    const q = queues.get(bot.id) || [];
    const item = q.find((x) => isTurn(x) && x.runId === turn.id);
    if (item) {
      if (item.steering) return;
      item.steering = run.meta.id;
      try { d.saveQueue(); } catch (e) { delete item.steering; throw e; }
      run.codexControl?.steer();
      return;
    }
    const status = d.enqueue(bot.id, { key: `turn:${turn.id}`, kind: 'turn', runId: turn.id, prompt: turn.prompt, ...groupOf(turn), ...(turn.sentAt ? { sentAt: turn.sentAt } : {}), ...(turn.afterWeb ? { afterWeb: true } : {}), steering: run.meta.id });
    if (status === 'full') throw d.tooMany(bot);
    run.codexControl?.steer();
  }

  // A member's post in a group (#459, ADR 077): a run of it that ended as it was written, its reply the post. It is
  // a reply in the group like any (a new one there, the newest for the list's preview), one of the bot's past runs in
  // memory, and it rings: the owner wrote nothing, so nothing else tells them (`notify` in announceFinished). It used
  // no tool and cost nothing. postedFrom: the run that posted it.
  function postedRun(bot, { id, text, groupId, groupMessageId, at, from }) {
    const meta = {
      id, notificationAudience: 'owner', botId: bot.id, botName: bot.name, botEmoji: bot.emoji, botColor: bot.color, groupId, groupMessageId, posted: true, ...(from ? { postedFrom: from } : {}),
      project: path.join(d.workspaces, bot.id), prompt: '', customPrompt: true, trigger: 'manual', jobId: null, jobName: null, status: 'success', sentAt: at, startedAt: at, endedAt: at,
      costUsd: null, durationMs: null, numTurns: null, sessionId: null, result: text, error: null, computer: false,
    };
    d.writeMeta(meta);
    try { d.indexRun(meta, []); } catch (e) { console.error(`[memory] couldn't index run ${id}: ${e.message}`); }
    d.announceFinished(meta, { title: bot.name });
  }
  const act = {
    newId: () => d.newRunId(),
    ask: (bot, turn) => (d.askBot(bot, turn).run ? 'started' : 'queued'),
    failed: (bot, turn, e) => d.didNotStart(bot.id, { kind: 'turn', runId: turn.id, prompt: turn.prompt, queuedAt: turn.sentAt, groupId: turn.groupId, groupMessageId: turn.groupMessageId, ...(turn.handedBy ? { handedBy: turn.handedBy } : {}) }, e),
    drop: (id) => !!d.pull((x) => isTurn(x) && x.runId === id),
    drain: (botId) => d.drainQueue(botId),
    stop: (id) => d.stopTurn(id, 'owner'),
    steer: (bot, turn) => steerTurn(bot, turn),
    full: (bot) => ((queues.get(bot.id) || []).filter(d.hasOwnersPlace).length >= d.ownerMax() ? d.tooMany(bot) : null),
    posted: (bot, p) => postedRun(bot, p),
  };
  // post_to_group (lib/self-mcp.js): the bot of a run writes in one of its groups, named by its name or its id. Not
  // from a turn in a group: there its reply is what it says, and a post would start a second line beside it.
  function postToGroup(session, { group, text } = {}) {
    const bot = bots.get(session.botId);
    if (!bot) throw Object.assign(new Error('This run may not post.'), { status: 403 });
    if (active.get(session.runId)?.meta.groupId) throw Object.assign(new Error('This run is a turn in a group: your reply is your message there. post_to_group is for your other runs.'), { status: 400 });
    const mine = groups.list().filter((g) => g.members.includes(bot.id));
    const w = String(group ?? '').replace(/\s+/g, ' ').trim();
    const byId = mine.filter((g) => g.id === w);
    const found = byId.length ? byId : mine.filter((g) => g.name.replace(/\s+/g, ' ').trim().toLowerCase() === w.toLowerCase());
    if (found.length !== 1) {
      const yours = mine.length ? ` Your groups: ${mine.map((g) => `"${g.name}"`).join(', ')}.` : ' You are in no group.';
      throw Object.assign(new Error(found.length ? `${found.length} of your groups are called "${w}": name it by its id (${found.map((g) => g.id).join(', ')}).` : `You are in no group "${w.slice(0, 60)}".${yours}`), { status: found.length ? 400 : 404 });
    }
    return d.chat().post(found[0].id, bot, { text, from: session.runId });
  }

  // ---------- what a turn is told ----------

  // A group's chat as the owner saw it, for a turn of this bot in it (lib/chat-history.js groupChat, ADR 020): the
  // owner's messages and every member's replies, without a pass and without what a forget left out. current: the
  // owner's message the turn answers.
  const conversation = (bot, groupId, current, also, handing = null) => {
    const open = d.chat().asksOf(groupId)?.runId || null; // the group's one open question: every other card is closed
    return chatHistory.groupChat(d.chat().newestFirst(groupId), { reader: bot.id, current, also, handing, cardOpen: (id) => id === open });
  };
  // The bots a member may ask from this group's turn (ADR 219): those it may message that are not members of the group.
  function outsiders(bot, groupId) {
    const members = groups.get(groupId)?.members || [];
    return d.mayMessage(bot).filter((id) => !members.includes(id)).map((id) => bots.get(id)).filter(Boolean);
  }
  // What a group's turn is told of them. Nothing when there is none.
  function askNote(bot, groupId) {
    const list = outsiders(bot, groupId);
    if (!list.length) return '';
    // Names and descriptions are somebody's text (AGENTS.md, rule 6): on one line, cut.
    const lines = list.map((b) => { const reach = d.reach(b); return `- ${oneLine(b.emoji, 16)} ${oneLine(b.name, 80)} (id ${b.id})${b.description ? `: ${oneLine(b.description, 160)}` : ''}${reach.length ? `${b.description ? '.' : ':'} Reaches: ${reach.join(', ')}.` : ''}`; });
    return `Bots of the owner's team outside this group, which you may ask with ask_bot:\n${lines.join('\n')}\n\n`
      + 'When your part needs something you don\'t know or can\'t reach and one of them can (its description or reach covers it), ask it with ask_bot before telling the group it isn\'t there or isn\'t known; '
      + `not for a trifle, and never for a member of this group (name a member with "@" instead). ask_bot waits for its answer: then answer the group with it, saying in a few words that it came from that bot. At most ${ASK_MAX} asks in one turn.`;
  }
  // A turn in a group (ADR 019): what it is told about the group, in place of "the owner has sent you a message". It is
  // handed the group's chat, and nothing of the bot's own chat with the owner (ADR 020). A run that carries on there
  // after the owner's OK is told the same, as a turn that has a reply to give. The group's chat and what the turn is
  // told about its group have one mark, made for this prompt (ADR 020): it is in none of the chat's texts and in none
  // of the names and descriptions the note prints. The reply that handed the work on to this turn is an entry of that
  // chat, marked as such (#2021). The facts are put together in one place (lib/group-chat.js turnFacts, told what only
  // this run knows) and turned into words in another (lib/group-turn.js turnNote).
  // → null when the group is gone, else { turn (the facts), note (the turn's note), notes (the group's notes, ADR 139), chat (the group's chat, or ''), said }
  function told(bot, { groupId, groupMessageId, runId, carried, carriesOn, handedBy }) {
    let history = null;
    const turn = d.chat().turnFacts(groupId, groupMessageId, {
      runId, carried, carriesOn, handedBy,
      conversation: (texts, handingRun) => (history = conversation(bot, groupId, groupMessageId, texts, handingRun)),
    });
    if (!turn) return null; // the group is gone: the run goes on as a message of its own, told nothing of it
    return {
      turn,
      note: groupChatLib.turnNote(bot, turn),
      notes: d.notes().promptBlock(groupId, (b) => bots.get(b)?.name),
      said: history?.said || [], // what the chat holds of the group's own words
      chat: history?.block ? `The chat of the group as the owner saw it, oldest first. ${chatHistory.groupIntro(history.mark)}\n<group-chat>\n${history.block}\n</group-chat>\n${chatHistory.groupNote(history.mark)}` : '',
    };
  }

  // ---------- the group's files, in a member's workspace ----------

  const files = {
    // The owner's files of a message: kept with the group.
    of: (groupId, groupMessageId) => d.chat().filesOf(groupId, groupMessageId),
    // Give each member its own copy of the group's files before it reads the message (ADR 020).
    async copy(bot, sources, signal) {
      const cwd = path.join(d.workspaces, bot.id);
      const copies = [];
      try {
        for (const source of sources) {
          try { copies.push(await groupUpload.copy(cwd, source, signal)); }
          catch (error) { throw new Error(`Couldn't copy ${source.name}: ${error.message}`, { cause: error }); }
        }
        signal.throwIfAborted();
        return copies;
      } catch (error) {
        groupUpload.discard(cwd, copies);
        throw error;
      }
    },
    discard: (cwd, copies) => groupUpload.discard(cwd, copies),
  };

  // ---------- what a run's life tells its group ----------

  // The group is told in a place that must not fail what the bots do: a group that cannot be told is logged.
  const tell = (where, fn) => { try { fn(); } catch (e) { log(where, e); } };
  return {
    runs: { ...read, ...act },
    postToGroup,
    files,
    told,
    outsiders,
    askNote,
    ASK_MAX,
    // A waiting turn is held while its line says so (lib/group-line.js held): another turn of its message is at work, and
    // while its line is at the limit. It holds up nothing else that waits for its bot.
    held: (item) => isTurn(item) && !!d.chat().lines.held(item),
    // A turn in a group whose member was paused, or left the group, while it waited is skipped: it leaves nothing (ADR 019).
    skips: (item, botId) => isTurn(item) && d.chat().lines.skips(item, botId),
    // A turn started: its message waits for one member less.
    started: (meta) => { if (meta.groupId) tell(meta.id, () => d.chat().turnStarted(meta)); },
    // A run of a group ended: its reply is read for the members it names (lib/group-chat.js).
    read: (meta) => { if (meta.groupId) tell(meta.groupId, () => d.chat().turnRead(meta)); },
    // A run of a group ended, or never started: the line of its message goes on (lib/group-chat.js).
    ended: (meta) => { if (meta.groupId) tell(meta.groupId, () => d.chat().turnEnded(meta)); },
    // A waiting turn never starts: its message is told, and its line goes on.
    dropped: (item, runId) => tell(item.groupId, () => d.chat().turnDropped(item, runId)),
    // A waiting message that a run read is no turn of its line any more: the line goes on.
    steered: (item) => tell(item.groupId, () => d.chat().turnSteered(item)),
    // A steered turn waits as any turn again: its message says so.
    refresh: (item) => tell(item.groupId, () => d.chat().refresh(item)),
  };
}

module.exports = { create, isTurn, groupOf, ASK_MAX };
