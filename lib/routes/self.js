// A bot's own tools in a run (/api/self/session): identified by the run's key, never by the owner's session.
const { NEXT, send, readBody, drained, hookInput } = require('./http');
const B = require('../bots');
const path = require('path');
const chief = require('../chief');
const uploads = require('../uploads');
const ownerQuote = require('../owner-quote'); // a note is the owner's only when it holds the owner's own words (ADR 278)
const learningWords = require('../learning'); // what a chip, a memory card and a memory tool's answer say
const { tr } = require('../i18n');
const projectBoard = require('../project-board');
const chatHistory = require('../chat-history');
const { fit, oneLine } = require('../prompt-text');
const { relOf } = require('../workspace-files');
const { stepRefuses, STEP_REFUSED } = require('../pursuits');

// Of the projects a bot is on a team of (#689), the one its tool names by `project` (its name or id), or its only
// one. Throws, in words the bot can act on, when it is on none or the name fits none of them.
// `leads`: of the projects it leads a team of. `todos`: also of the projects it is the Project Manager of, the bot
// the owner picked to run it (ADR 230), which is no member of a team by being it: only the project's to-do reaches
// it there (#1820).
function projectOfBot(bot, body, leads = false, todos = false) {
  const all = require('./company').store;
  const manages = (x) => x.lead === bot.id && !x.archived;
  const mine = all.list().filter((x) => (leads ? x.teams.some((t) => t.lead === bot.id) : require('../company').membersOf(x).includes(bot.id) || (todos && manages(x))));
  if (!mine.length) throw new Error(leads ? 'You lead no team of a project.' : todos ? 'You are in no team of a project and run none as its Project Manager.' : 'You are in no team of a project.');
  const asked = String(body.project ?? '').trim().toLowerCase();
  const c = asked ? mine.find((x) => x.id.toLowerCase() === asked || (x.name || '').toLowerCase() === asked) : mine.length === 1 ? mine[0] : null;
  const yours = mine.map((x) => `"${x.name || x.start}"`).join(', ');
  if (!c) throw new Error(asked ? `${todos ? 'You work on no project' : 'You are in no team of a project'} called "${body.project}". Yours: ${yours}.` : `${todos ? 'You work on several projects' : 'You are on teams of several projects'} (${yours}): say which with project.`);
  return c;
}

function create(ctx) {
  const { tools, connectedApps, asks, readyForSecrets, store, askSkill, jobView, changeJob, auditMemory, chiefHas,
    writeSkill, roomRuns, withdrawCards, watches, pursuits, proxyAsk } = ctx;
  const dashboard = ctx.board; // the owner's Board (lib/dashboard.js)
  const recently = "The owner said no to this recently. Don't ask again; do what you can without it.";
  return async function routes(req, res, url, { parts, m }) {
    // A bot learning during its run (its own memory and instructions only), identified by the run token.
    if (parts[0] === 'self' && parts[1] === 'session' && m === 'POST') {
      const session = B.runSession(req.headers['x-run-token']);
      if (!session) return send(res, 403, { ok: false, error: 'This run may not change its bot.' });
      const bot = B.bots.get(session.botId);
      if (!bot) return send(res, 403, { ok: false, error: 'This run may not change its bot.' });
      // After each tool call, or each failed one, Claude Code's hook asks for what the owner steered into this run (ADR 040)
      // and the runs of its bot that started beside it (ADR 105), and is answered in its hook output. What it sends (the
      // call, with the tool's output) is not read but for its first bytes, as it can be large, and drained to its end
      // before the message is taken: an answer cut off mid-upload must not lose it. A call a subagent made gets
      // nothing and leaves everything waiting: only the run itself is told, at its own next call. Except the call that
      // reports on a wait that ended for a steered message (request_login, type_card: ADR 228): a subagent made it, was told
      // "their message follows", and blocks the run until it has it, so that call takes the message, and only that.
      if (parts[2] === 'steer') {
        const request = new AbortController();
        res.once('close', () => request.abort());
        const { subagent, event, tool } = await hookInput(req);
        const taken = subagent ? await B.afterWait(session.runId, tool, request.signal) : await B.afterTool(session.runId, request.signal);
        if (!taken) return send(res, 200, {});
        if (!res.destroyed) return send(res, 200, B.steerAnswer(taken, event));
        return;
      }
      // The run's main agent is about to end with its final answer (its Stop hook, ADR 040): what was steered into the run
      // since its last tool call is read now, and the run goes on with it. Answered like the hook above, and as little read.
      if (parts[2] === 'steer-stop') {
        const request = new AbortController();
        res.once('close', () => request.abort());
        await drained(req, Infinity);
        const taken = await B.beforeStop(session.runId, request.signal);
        if (!res.destroyed) return send(res, 200, B.stopAnswer(taken));
        return;
      }
      const body = await readBody(req);
      try {
        // A step in the background (ADR 381) has only what pursuits.js names.
        if (session.pursuit && stepRefuses(parts[2], body.action)) return send(res, 403, { ok: false, error: STEP_REFUSED });
        // A tool call of a run its owner's mention in a shared room started (ADR 067): the hook waits here for the
        // owner's answer on its card, a slice at a time (lib/room-tool-hook.js). An error blocks the call.
        if (parts[2] === 'room-tool') return send(res, 200, await roomRuns.tool(session, { tool: body.tool, input: body.input, id: body.id }));
        // A message for a shared room (post_to_room): it waits for the owner's OK on a card (ADR 067).
        if (parts[2] === 'room-post') return send(res, 200, roomRuns.postFromTool(session, { room: String(body.room ?? ''), text: body.text }));
        // A message in one of its groups (post_to_group, #459): shown there at once, without a card (ADR 077).
        if (parts[2] === 'group-post') return send(res, 200, { ok: true, ...B.postToGroup(session, { group: body.group, text: body.text }) });
        // The notes of the group whose turn this run is (group_note, ADR 139): a member adds one, or removes one that
        // is done; one the owner wrote only in a turn the owner's own message gave.
        if (parts[2] === 'group-note') {
          if (!session.groupId) return send(res, 400, { ok: false, error: 'group_note is for a turn in a group.' });
          if (body.action === 'remove') { B.groupNotes.remove(session.groupId, String(body.id ?? ''), { owner: !!session.ownersTurn }); return send(res, 200, { ok: true }); }
          return send(res, 201, { ok: true, note: B.groupNotes.add(session.groupId, { kind: body.kind, text: body.text, by: 'bot', bot: bot.id }) });
        }
        // A teammate's reply of this group's chat, whole (read_teammate_reply, #2025, ADR 020): the text the owner saw
        // and nothing else of its run, in parts as read_run has them, and only a reply that stands in this group's chat.
        if (parts[2] === 'group-reply') {
          if (!session.groupId) return send(res, 400, { ok: false, error: 'read_teammate_reply is for a turn in a group.' });
          const run = B.groupChat.replyOf(session.groupId, String(body.run ?? ''));
          if (!run) return send(res, 200, { ok: false, error: "There is no reply in this group's chat with that number: use the run number of a cut line in the chat." });
          if (run.botId === bot.id) return send(res, 200, { ok: false, error: 'That reply is your own: read_run gives it whole, your steps included.' });
          const text = String(run.status === 'success' || run.posted ? run.result || '' : '').trim();
          if (!text) return send(res, 200, { ok: false, error: 'That run wrote no reply.' });
          const from = Math.min(text.length, Math.max(0, Math.floor(Number(body.from)) || 0));
          const part = fit(text.slice(from), chatHistory.WHOLE); // "<" in it is made inert as it is printed, so the part is the longest that prints within the cap
          return send(res, 200, { ok: true, run: { run: run.id, at: run.endedAt || run.startedAt, bot: oneLine(`${run.botEmoji || ''} ${run.botName || 'A member'}`.trim(), 80), reply: part.text, ...(part.rest ? { more: part.rest, next: from + part.used } : {}) } });
        }
        // What it keeps after for the owner (ADR 381): kept or changed in a run of the owner's asking, and logged by its own step.
        if (parts[2] === 'pursuits') {
          if (body.action === 'step') return send(res, 200, { ok: true, ...pursuits.step(session.pursuit, session.runId, body) });
          if (!['owner', 'chief'].includes(B.runStanding(session.runId)?.startedBy)) return send(res, 403, { ok: false, error: 'You keep something after only in a run the owner started, or the Chief of Staff for them.' });
          const p = body.id ? pursuits.update(body.id, bot.id, body, { run: session.runId }) : pursuits.add(bot.id, body, { run: session.runId });
          return send(res, 201, { ok: true, pursuit: p });
        }
        if (parts[2] === 'notify' && session.pursuit && !pursuits.mayReport(session.pursuit, session.runId)) return send(res, 409, { ok: false, error: 'Not sent: log what you found first (log_step with result "found", its source and how you checked it). With nothing found, end without a word to the owner.' });
        if (parts[2] === 'notify') return send(res, 200, B.notifyOwner(session.runId, body));
        // A card of its own, or of a teammate its prompt lists, that is no longer needed (withdraw_card, ADR 228).
        if (parts[2] === 'withdraw-card') return send(res, 200, withdrawCards.withdraw([bot.id, ...B.cardMates(bot, { groupId: session.groupId, fromBot: session.fromBotId ? { id: session.fromBotId } : null })], body.id));
        // A team's lead in the owner's project (#696): its report rhythm, as the owner answered it, and its report.
        if (parts[2] === 'report-rhythm') { require('./company').store.of(projectOfBot(bot, body, true).id).setReport(bot.id, body.every, body.team); return send(res, 200, { ok: true }); }
        if (parts[2] === 'team-report') { const pid = projectOfBot(bot, body, true).id; require('./company').store.of(pid).postReport(bot.id, body.text, body.team, session.runId); require('./company').goalsFromReport(pid, bot.id, body.text, body.team); return send(res, 200, { ok: true }); }
        // A project's Project Manager, the bot the owner picked (team_chat, ADR 230): writes in a team's chat, or reads it.
        if (parts[2] === 'project-plan') {
          if (session.groupId) return send(res, 403, { ok: false, error: 'Propose a plan in the Project Manager’s own chat.' });
          try {
            const c = require('../project-manager').projectOfManager(bot.id, body);
            const projects = require('./company');
            await projects.refreshDispatchCapabilities();
            const staged = projects.proposeDispatch(c.id, body.steps, bot.id);
            return send(res, 201, { ok: true, review: staged.dispatch.id });
          } catch (e) { return send(res, e.status || 400, { ok: false, error: e.message }); }
        }
        if (parts[2] === 'team-chat') {
          const pm = require('../project-manager');
          try {
            if (session.groupId) return send(res, 403, { ok: false, error: "team_chat is for your own runs, not a turn in a team's chat." });
            const c = pm.projectOfManager(bot.id, body);
            if (body.text === undefined || body.text === null || body.text === '') return send(res, 200, { ok: true, ...pm.lines(c, body.team) });
            return send(res, 201, { ok: true, ...pm.message({ c, team: body.team, text: body.text, botId: bot.id, owner: !!session.ownersAsk }) });
          } catch (e) { return send(res, e.status || 400, { ok: false, error: e.message }); }
        }
        // What the other runs of its bot that go on now are doing (other_runs, ADR 105): read from memory, no file.
        if (parts[2] === 'other-runs') return send(res, 200, { ok: true, text: B.otherRunsOf(session.runId) });
        // Its own watches (ADR 248): what it waits for, read by botdot; their end starts it. It sees and stops only its own.
        if (parts[2] === 'watches') {
          if (body.action === 'list') return send(res, 200, { ok: true, watches: watches.list(bot.id) });
          if (body.action === 'stop') return send(res, 200, { ok: true, watch: watches.stop(String(body.id || ''), bot.id) });
          return send(res, 201, { ok: true, ...(await watches.add(body, { botId: bot.id, runId: session.runId })) });
        }
        // Its own reminders (#343): a ⏰ message in its chat at a time, with no run and no card, as the Chief's are.
        // It sees and cancels only its own.
        if (parts[2] === 'reminders') {
          const view = ({ id, text, at }) => ({ id, text, at });
          if (body.action === 'list') return send(res, 200, { ok: true, reminders: chief.remindersOf(bot.id).map(view) });
          if (body.action === 'cancel') return send(res, 200, { ok: chief.cancelReminder(String(body.id || ''), bot.id) });
          return send(res, 201, { ok: true, reminder: view(chief.addReminder({ text: body.text, at: body.at }, bot.id)) });
        }
        // What it hands the Chief to raise (hand_to_chief, ADR 296): one thing it noticed that the owner did not ask about, up to 200 characters, and
        // for how many days it matters. The Chief decides in a look whether to say it. Its own only; the run's outside reading goes with it.
        if (parts[2] === 'hands') {
          const view = ({ id, text, until }) => ({ id, text, until });
          try {
            if (body.action === 'list') return send(res, 200, { ok: true, items: chief.handed.list(bot.id).map(view) });
            if (body.action === 'take-back') return send(res, 200, { ok: chief.handed.takeBack(bot.id, String(body.id ?? '')) });
            // What its run had read that neither the owner nor the bot wrote (bots.js outsideKind): its words may repeat it, and the look is told so.
            const standing = B.runStanding(session.runId);
            const kinds = (standing?.outside || []).filter((k) => k !== 'file');
            const outside = kinds.length ? kinds : standing?.waits ? ['unknown'] : [];
            const r = chief.handed.add(bot.id, { text: body.text, days: body.days }, { outside, run: session.runId });
            return send(res, r.duplicate ? 200 : 201, { ok: true, item: view(r.item), ...(r.duplicate ? { duplicate: true } : {}) });
          } catch (e) { return send(res, e.status || 400, { ok: false, error: e.message }); }
        }
        // The owner's decisions for the company (#694): a bot in one of its teams reads them; its lead logs one the
        // owner told it, in a run that answers the owner (the run's key says so). The project's Project Manager (ADR
        // 230) reads and logs them for each project it runs, in the owner's own message to it alone (#1831).
        if (parts[2] === 'decisions') {
          let c;
          try { c = projectOfBot(bot, body, false, !!session.logsAsPm); } catch (e) { return send(res, 403, { ok: false, error: e.message }); }
          const company = require('./company').store.of(c.id);
          const manages = !!session.logsAsPm && c.lead === bot.id && !c.archived;
          if (body.action === 'add' && !manages && !c.teams.some((t) => t.lead === bot.id)) return send(res, 403, { ok: false, error: "Not logged: only a team's lead or the project's Project Manager logs a decision." });
          if (body.action === 'add') {
            if (!manages && !session.logsDecisions) return send(res, 403, { ok: false, error: "Not logged: only a team's lead or the project's Project Manager logs a decision, and only one the owner told it in this run." });
            const { decision } = company.addDecision({ text: body.text, why: body.why, by: 'bot', bot: bot.id });
            return send(res, 201, { ok: true, decision });
          }
          const n = Math.max(1, Math.min(100, Math.round(Number(body.limit)) || 20));
          return send(res, 200, { ok: true, decisions: c.decisions.slice(-n).reverse() });
        }
        // The project's folder (#702, ADR 122), for a bot of its teams that doesn't work on the account's computer:
        // on that computer, from botdot's own seat there (lib/project-folder.js), never from the bot's machine.
        if (parts[2] === 'project-files') {
          const projects = require('../projects');
          let p;
          let file = body.path;
          if (body.project && (body.action === 'read' || body.action === 'write')) {
            const folder = projects.ofProject(body.project);
            if (folder && projects.managerOf(folder) === bot.id) {
              const rel = relOf(file);
              if (B.reviewsFile(session.runId, bot.id, { root: 'project', project: folder.name, file: rel })) {
                p = folder;
                file = rel;
              }
            }
          }
          if (!p) {
            const c = projectOfBot(bot, body);
            p = projects.forProject(c.id, c.name || c.start);
          }
          const ws = path.join(B.WORKSPACES_DIR, bot.id);
          const f = B.projectFolder;
          if (body.action === 'list') return send(res, 200, { ok: true, text: require('../project-folder').listText(await f.list(p, body.path ?? '')) });
          if (body.action === 'read') {
            const r = await f.read(p, file);
            return send(res, 200, { ok: true, text: r.cut ? `${r.text}\n\n[cut: the file has ${r.size} bytes]` : r.text });
          }
          if (body.action === 'write') return send(res, 200, { ok: true, text: `Wrote ${await f.write(p, file, body.content)}.` });
          if (body.action === 'copy-in') return send(res, 200, { ok: true, text: `Copied to ${await f.copyIn(p, ws, body.from, body.into)} in the project's folder.` });
          if (body.action === 'copy-out') return send(res, 200, { ok: true, text: `Copied to ${await f.copyOut(p, ws, body.path, body.into)} in your workspace.` });
          if (body.action === 'remove') return send(res, 200, { ok: true, text: `Deleted ${await f.remove(p, body.path)}.` });
          throw new Error('action is list, read, write, copy-in, copy-out or remove.');
        }
        // The sources the owner added to the project (#1083): the list, or one file's text. The files are the Chief's
        // uploads (lib/company-chief.js fileText); a link the bot opens with its own web tools.
        if (parts[2] === 'project-sources') {
          const c = projectOfBot(bot, body);
          const all = c.sources || [];
          const said = (x) => (x.kind === 'link' ? `- "${x.name}": a link, ${x.url}` : `- "${x.name}": a file`);
          const asked = String(body.source ?? '').trim().toLowerCase();
          if (!asked) return send(res, 200, { ok: true, text: all.length ? all.map(said).join('\n') : 'The project has no sources.' });
          const x = all.find((y) => y.id.toLowerCase() === asked || y.name.toLowerCase() === asked);
          if (!x) return send(res, 404, { ok: false, error: `No source is called "${body.source}". The sources:\n${all.map(said).join('\n') || '(none)'}` });
          if (x.kind === 'link') return send(res, 200, { ok: true, text: `"${x.name}" is a link: open ${x.url} with your web tools.` });
          const t = require('../company-chief').fileText(require('../chief').WORKDIR, x.upload, require('../project-folder').TEXT_MAX);
          return send(res, 200, { ok: true, text: t || `"${x.name}" can't be read as text. Ask the owner what it holds if you need it.` });
        }
        // The project's to-do (#692): a bot of one of its teams lists, adds, assigns and ticks items, never deletes
        // one. Items are assigned to the owner ("you"), to the bot itself ("me") or to a bot of the project. The
        // project's Project Manager has them too, for every project it runs (#1820), and may assign to itself.
        if (parts[2] === 'todos') {
          const c = projectOfBot(bot, body, false, true);
          const projects = require('./company').store.of(c.id);
          const members = [...new Set([...require('../company').membersOf(c), ...(c.lead && B.bots.get(c.lead) ? [c.lead] : [])])];
          const inProject = (id) => members.includes(id);
          const name = (id) => B.bots.get(id)?.name || id;
          const who = (v) => {
            if (v === undefined) return undefined;
            const s = String(v ?? '').trim();
            if (!s || /^(you|owner|the owner)$/i.test(s)) return null;
            if (/^me$/i.test(s)) return bot.id;
            const b = B.findBot(s);
            if (!b || !inProject(b.id)) throw new Error(`No bot of the project is called "${s}". Its bots: ${members.map(name).join(', ')}.`);
            return b.id;
          };
          const shown = (t) => projects.todoLine(t, name);
          if (body.action === 'list') {
            const which = ['mine', 'handed', 'done', 'all'].includes(body.filter) ? body.filter : 'open';
            const items = projects.todoList(which, { botId: bot.id }); // by due day, the late first; the first fifty (#1883)
            // The Chief's plan that waits for the owner's OK is no to-do yet (ADR 326): open and all show it, as plan items.
            const waiting = which === 'open' || which === 'all' ? projects.planLines() : [];
            const plan = waiting.length ? `The Chief of Staff's plan for this week waits for the owner's OK; these are plan items, not to-dos yet, and only the Chief or the owner (Change on the "This week" card) changes them:\n${waiting.join('\n')}` : '';
            return send(res, 200, { ok: true, text: [items.length ? items.map(shown).join('\n') : '', plan].filter(Boolean).join('\n\n') || 'Nothing there.' });
          }
          if (body.action === 'add') {
            const { todo } = projects.addTodo({ text: body.text, bot: who(body.assignee), due: body.due, repeat: body.repeat, doing: body.doing, note: body.note, result: body.result }, inProject, bot.id, require('./company').proofFor(c, bot.id));
            return send(res, 201, { ok: true, text: `Added: ${shown(todo)}` });
          }
          if (body.action === 'set') {
            const { todo } = projects.setTodo(String(body.id || ''), { done: body.done, text: body.text, bot: who(body.assignee), due: body.due, repeat: body.repeat, doing: body.doing, note: body.note, result: body.result }, inProject, bot.id, require('./company').proofFor(c, bot.id));
            const next = todo?.next && projects.read()?.todos.find((t) => t.id === todo.next);
            return send(res, 200, { ok: true, text: `Now: ${shown(todo)}${next ? `\nIt comes back as ${shown(next)}` : ''}` });
          }
          throw new Error('action is list, add or set.');
        }
        // Removing a card or a goal of the project's board is the owner's word alone: only in a run their own message
        // started, before it read anything from outside (a page or a mail could ask for it otherwise).
        const ownersRemove = () => {
          const run = B.runStanding(session.runId);
          if (run?.startedBy !== 'owner') return 'Not removed: you remove it only in a run the owner started by asking you to. The owner can remove it on the board.';
          if (run.outside.length) return 'Not removed: this run has read something from outside, so it removes nothing from the board. The owner can remove it on the board.';
          return null;
        };
        // The cards on the project's board (#907): a bot of one of its teams reads them, adds one and changes one
        // for the owner, by its id or title; the change keeps what the card was asked from. It removes one when the owner asks.
        if (parts[2] === 'cards') {
          const c = projectOfBot(bot, body);
          const board = projectBoard.board() || require('./company').board; // the one the company's route made (lib/project-board.js)
          const { cardLine, askedNote } = require('../project-cards');
          if (body.action === 'list') { const all = board.cards.list(c.id); return send(res, 200, { ok: true, text: all.length ? all.map(cardLine).join('\n') : 'The board has no cards.' }); }
          // A card's build reaches outside the account with the project's logins on every refresh (ADR 247): after
          // this run read something from outside, a page or a mail may have asked for it, so it waits for the owner's
          // go on the board, its first question (#1874). In a clean run it is built as before.
          const run = B.runStanding(session.runId);
          const held = !run || run.outside.length > 0;
          const language = B.settings.get().language;
          const hold = held ? { q: tr(language, '{name} asked for this after reading outside content. Build it?', { name: bot.name.slice(0, 30) }), a: tr(language, 'Build it') } : null;
          const waits = 'It waits on the board for the owner: this run read something from outside, so the owner starts its build with a tap there. Say so in a line.';
          if (body.action === 'add') {
            if (!String(body.ask || '').trim()) throw new Error('Say in ask what the card should show.');
            const card = board.add(c.id, body.ask, true, { by: bot.id, hold });
            // Its questions are waited for, bounded (#1885): a clean run names them, so the reply asks the owner. A held card waits for their go.
            const note = held ? waits : `${askedNote(await board.settled(c.id, card.id))}`;
            return send(res, 200, { ok: true, text: `Added ${cardLine(card)} to the board. ${note}` });
          }
          // The card read again now, after work that changes what it counts (#1886): the Chief's run, at most once an hour
          // and never while it asks or builds. A build reaches outside with the project's logins, so a run that read
          // something from outside refreshes nothing: a page or a mail may have asked for it.
          if (body.action === 'refresh') {
            if (held) throw new Error('Not refreshed: this run has read something from outside, so it refreshes no card (a page or a mail may have asked for it). The owner can refresh it on the board.');
            return send(res, 200, { ok: true, text: `Refreshing ${cardLine(board.refreshBy(c.id, String(body.card ?? '')))}. It waits for its turn among the card builds and shows the new value within a few minutes. A card is refreshed this way at most once an hour: don't ask again.` });
          }
          // Its text size or how often it updates alone is free: no new questions, no build.
          if (body.action === 'change' && (body.textSize !== undefined || body.every !== undefined) && body.change === undefined) {
            const { TEXT_SIZES, EVERY } = require('../project-cards');
            if (body.textSize !== undefined && !TEXT_SIZES.includes(body.textSize)) throw new Error(`textSize is one of ${TEXT_SIZES.join(', ')}.`);
            if (body.every !== undefined && !EVERY.includes(body.every)) throw new Error(`every is one of ${EVERY.join(', ')}.`);
            const card = board.cards.find(c.id, String(body.card ?? ''));
            if (body.textSize !== undefined) board.textSize(c.id, card.id, body.textSize);
            if (body.every !== undefined) board.every(c.id, card.id, body.every);
            return send(res, 200, { ok: true, text: `Now ${cardLine(board.cards.get(c.id, card.id))}. Say so in a line.` });
          }
          if (body.action === 'change') {
            if (!String(body.change || '').trim()) throw new Error('Say in change what to change on the card, in the owner\'s words.');
            const { TEXT_SIZES, EVERY } = require('../project-cards');
            if (body.textSize !== undefined && !TEXT_SIZES.includes(body.textSize)) throw new Error(`textSize is one of ${TEXT_SIZES.join(', ')}.`);
            if (body.every !== undefined && !EVERY.includes(body.every)) throw new Error(`every is one of ${EVERY.join(', ')}.`);
            const card = board.change(c.id, String(body.card ?? ''), body.change, { by: bot.id, hold });
            if (body.textSize !== undefined) board.textSize(c.id, card.id, body.textSize);
            if (body.every !== undefined) board.every(c.id, card.id, body.every);
            const note = held ? waits : `${askedNote(await board.settled(c.id, card.id))}`;
            return send(res, 200, { ok: true, text: `Changing ${cardLine(card)}. ${note}` });
          }
          if (body.action === 'remove') {
            const no = ownersRemove();
            if (no) return send(res, 403, { ok: false, error: no });
            const card = board.cards.find(c.id, String(body.card ?? ''));
            board.remove(c.id, card.id); // and the run that builds it: its slot is free at once (#1869)
            return send(res, 200, { ok: true, text: `Removed ${cardLine(card)} from the board. Say so in a line.` });
          }
          throw new Error('action is list, add, change, refresh or remove.');
        }
        // The project's goals (its objectives), the tiles at the top of its board: a bot of one of its teams removes
        // one when the owner asks, by its id or name. Their numbers stay the Chief's and the reports'.
        if (parts[2] === 'goals') {
          const c = projectOfBot(bot, body);
          if (body.action !== 'remove') throw new Error('action is remove.');
          const no = ownersRemove();
          if (no) return send(res, 403, { ok: false, error: no });
          const projects = require('./company').store.of(c.id);
          const o = projects.findObjective(String(body.goal ?? ''));
          projects.removeObjective(o.id);
          return send(res, 200, { ok: true, text: `Removed the goal ${o.id} "${o.name}" from the board. Say so in a line.` });
        }
        // The project's board (ADR 245): a bot of one of its teams shows or hides a piece, or places one tile, as the
        // Chief's arrange_project_board does.
        if (parts[2] === 'board') {
          const c = projectOfBot(bot, body);
          // Taking a piece off (Needs you among them) is the owner's word alone, as removing a card is.
          if (body.hide !== undefined && body.show !== undefined) return send(res, 400, { ok: false, error: 'Send hide or show, not both.' });
          const no = body.hide !== undefined ? ownersRemove() : null;
          if (no) return send(res, 403, { ok: false, error: 'Not taken off: you take a piece off the board only in a run the owner started by asking you to, before it read anything from outside. The owner can ask for it in chat.' });
          const keep = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
          const got = require('./company').store.of(c.id).setLayout(body.hide !== undefined || body.show !== undefined ? keep({ hide: body.hide, show: body.show }) : keep({ tile: body.tile, x: body.x, y: body.y, w: body.w, h: body.h }));
          return send(res, 200, { ok: true, text: `The board shows ${(got.board || []).join(', ') || 'every piece'}${body.tile ? `; ${body.tile} stands at ${JSON.stringify(got.layout?.[body.tile] || null)}` : ''}. Say what changed in a line.` });
        }
        // The project's calendar (#695): a bot of one of its teams reads it by day and adds events; it moves, renames
        // and deletes only the events it added.
        if (parts[2] === 'calendar') {
          const c = projectOfBot(bot, body);
          const projects = require('./company').store.of(c.id);
          const calendar = require('../project-calendar');
          const name = (id) => B.bots.get(id)?.name || id;
          const own = (e) => e.by === bot.id;
          const shown = (e) => calendar.itemLine({ kind: 'event', ...e }, name);
          if (body.action === 'list') {
            const range = calendar.rangeOf({ from: body.from, to: body.to });
            const items = calendar.items(c, { ...range, bots: (id) => B.bots.get(id) || null });
            return send(res, 200, { ok: true, text: `${range.from} to ${range.to}:\n${items.length ? items.map((x) => calendar.itemLine(x, name)).join('\n') : 'Nothing there.'}` });
          }
          if (body.action === 'add') return send(res, 201, { ok: true, text: `Added: ${shown(projects.addEvent(body, bot.id).event)}` });
          if (body.action === 'set') return send(res, 200, { ok: true, text: `Now: ${shown(projects.setEvent(String(body.id || ''), { title: body.title, day: body.day, time: body.time }, own).event)}` });
          if (body.action === 'remove') { projects.removeEvent(String(body.id || ''), own); return send(res, 200, { ok: true, text: 'Removed.' }); }
          throw new Error('action is list, add, set or remove.');
        }
        // Messaging teammates: who it may message, and sending (checked in bots.js).
        if (parts[2] === 'teammates') return send(res, 200, { ok: true, teammates: B.teammatesOf(session) });
        // A suggestion for the Chief: it waits in a new Chief chat until the owner answers it.
        if (parts[2] === 'chief') {
          const chat = chief.suggest(bot, { title: body.title, text: body.text });
          return send(res, 200, { ok: true, chatId: chat.id });
        }
        // A tool it lacks: it asks the Chief, who asks the owner. A bot never puts that card in Needs you itself.
        if (parts[2] === 'tool') return send(res, 200, { ok: true, ...(await tools.request({ bot, session, name: body.name, reason: body.reason })) });
        // A connected app it wasn't given: its card, for the owner to connect it or give it (lib/connected-apps.js, ADR 168).
        if (parts[2] === 'app') return send(res, 200, { ok: true, ...(await connectedApps.request({ bot, session, app: body.app, reason: body.reason })) });
        // Its proxy doesn't answer: a card asks the owner to let it go on without one (ADR 367). Only their yes sets it to none.
        if (parts[2] === 'no-proxy') return send(res, 200, { ok: true, card: proxyAsk.request({ bot, runId: session.runId, reason: body.reason }).id });
        // Asking the owner for what it can't give itself: a permission, or a skill from a link. It waits in Needs you.
        if (parts[2] === 'ask') {
          // Every bot has the web, files, commands, helpers, messaging and a computer (ADR 192, ADR 268): there is no permission left to ask for.
          if (body.kind === 'permission') throw new Error('You already have the web, changing files, commands and helpers: just do it. Nothing is left to ask for here.');
          if (body.kind === 'skill') {
            const a = await askSkill({ url: body.url, botId: bot.id, forBots: [bot.id], reason: body.reason, runId: session.runId });
            return send(res, 200, { ok: true, skill: a.skill.name });
          }
          // One of its own rules, lifted for one action (ask_override, #253): only the owner's yes on the card does it.
          if (body.kind === 'override') {
            // One line each, and never markup: they are printed into its runs' prompts (grantWords, overridesNote).
            const line = (s) => String(s || '').replace(/\s+/g, ' ').replace(/[<>]/g, (c) => (c === '<' ? '‹' : '›')).trim();
            const rule = line(body.rule);
            const action = line(body.action);
            if (!rule || !action) throw new Error('Say which rule (rule) and exactly what you would do (action).');
            if (rule.length > B.OVERRIDE_RULE_MAX || action.length > B.OVERRIDE_ACTION_MAX) throw new Error(`Keep the rule to ${B.OVERRIDE_RULE_MAX} characters and the action to ${B.OVERRIDE_ACTION_MAX}.`);
            if ((bot.overrides || []).some((o) => o.rule === rule && o.action === action)) throw new Error('The owner lifted this rule for this action already: go ahead.');
            if (asks.overrideDeclined(bot.id, rule, action)) throw new Error(recently);
            const ifDeclined = line(body.ifDeclined);
            if (ifDeclined.length > B.OVERRIDE_DECLINE_MAX) throw new Error(`Keep what a no costs (ifDeclined) to ${B.OVERRIDE_DECLINE_MAX} characters.`);
            asks.add({ kind: 'override', botId: bot.id, rule, action, reason: body.reason, ...(ifDeclined ? { ifDeclined } : {}) }, { runId: session.runId });
            return send(res, 200, { ok: true });
          }
          throw new Error('Ask for a skill or an override.');
        }
        // Suggesting a tile for the owner's Board: it waits there, and in this bot's chat, for Add.
        if (parts[2] === 'suggest') {
          const tile = body.tile && typeof body.tile === 'object' ? body.tile : {};
          for (const src of [tile.read, tile.do, tile.turnOn, tile.turnOff]) {
            if (src?.type !== 'http') continue;
            await readyForSecrets(bot.id);
            const creds = store().credentials(bot.id, String(src.login || '')); // throws when it may not use that login
            creds.password = null;
          }
          const x = dashboard.suggest(bot.id, tile, body.reason, { runId: session.runId });
          return send(res, 200, { ok: true, id: x.id });
        }
        // Changing one of its own tiles on the Board, when the owner asked in this run: at once, as the Chief's
        // update_tile does; a new or changed script waits for the owner's OK beside the tile (ADR 013).
        if (parts[2] === 'change-tile') {
          const mine = dashboard.list({ detail: true }).tiles.filter((x) => x.bot === bot.id && x.kind !== 'page');
          const ref = String(body.tile || '').trim();
          const t = mine.find((x) => x.id === ref) || mine.find((x) => x.title.toLowerCase() === ref.toLowerCase());
          if (!t) throw new Error(mine.length ? `No tile of yours called "${ref.slice(0, 60)}". Yours: ${mine.map((x) => `"${x.title}" (${x.id})`).join(', ')}.` : 'You have no tiles on the Board. Suggest one with suggest_tile.');
          if (B.runStanding(session.runId)?.startedBy !== 'owner') throw new Error('Not changed: you change a tile only in a run the owner started by asking you to. The owner can ask you in a message.');
          const { tile: _, bot: __, page: ___, value: ____, ...changes } = body.changes && typeof body.changes === 'object' ? body.changes : {};
          if (!Object.keys(changes).length) throw new Error('Say what changes, e.g. { "confirm": "off" }.');
          for (const src of [changes.read, changes.do, changes.turnOn, changes.turnOff, ...Object.values(changes.reads || {}), ...Object.values(changes.actions || {})]) {
            if (src?.type !== 'http') continue;
            await readyForSecrets(bot.id);
            const creds = store().credentials(bot.id, String(src.login || '')); // throws when it may not use that login
            creds.password = null;
          }
          const after = dashboard.update(t.id, changes, { by: 'bot' });
          return send(res, 200, { ok: true, id: t.id, waits: !!after.change });
        }
        // Filling its own tiles on the Board (those that don't read their value themselves).
        if (parts[2] === 'tile') {
          const mine = dashboard.pushable(bot.id);
          const t = mine.find((x) => x.id === body.id || x.title.toLowerCase() === String(body.id || body.title || '').toLowerCase());
          if (!t) throw new Error(mine.length ? `Your tiles: ${mine.map((x) => `"${x.title}" (${x.id}, ${x.kind})`).join(', ')}.` : 'You have no tiles to fill on the Board.');
          dashboard.setValue(t.id, body.value, { botId: bot.id });
          return send(res, 200, { ok: true });
        }
        // A file for the owner, from its workspace or its computer (#545): shown under its reply.
        if (parts[2] === 'file') {
          const got = await B.fromComputer(session.runId, body.path);
          const file = got ? B.attachFile(session.runId, got.name, got.data) : B.attachFile(session.runId, body.path);
          return send(res, 200, { ok: true, file, ...(B.replyPrivate(session.runId) ? { replyPrivate: true } : {}) });
        }
        // Its answer to one comment the owner made on its file (ADR 329): validated text, never markup, once.
        if (parts[2] === 'file-comment') {
          const c = B.fileComments.answer(bot.id, body.id, { reply: body.reply, changed: body.changed });
          require('../events').emit('file_comments', { botId: bot.id, ...B.fileComments.where(c) });
          return send(res, 200, { ok: true, comment: c });
        }
        // Keeping one of its files in mind, or its summary of one (#235). Only its own uploads/.
        if (parts[2] === 'pin-file') return send(res, 200, { ok: true, file: B.botFiles.pin(bot.id, path.join(B.WORKSPACES_DIR, bot.id), body.path, { pinned: body.pinned !== false, summary: body.summary, byBot: true }) });
        // A page for the owner (#346): its Markdown in pages/<slug>.md of its workspace, listed on this run.
        if (parts[2] === 'page') {
          const { page, created, problems } = B.pages.save(bot.id, path.join(B.WORKSPACES_DIR, bot.id), { title: body.title, markdown: body.markdown, page: body.page, sources: body.sources });
          B.notePage(session.runId, { ...page, botId: bot.id });
          return send(res, 200, { ok: true, page, created, problems });
        }
        if (parts[2] === 'message') {
          // A file on its computer is brought out first (#545), one at a time: the computer reads one file at once.
          const files = [];
          for (const f of Array.isArray(body.files) ? body.files.slice(0, uploads.MAX_FILES + 1) : []) files.push((await B.fromComputer(session.runId, f)) || f);
          // To a bot at work, the sorting says first whether it is more for a run that is going (#1278, ADR 224).
          const into = await B.sortBotMessage(session, { to: body.to, text: body.message, files });
          return send(res, 200, { ok: true, ...B.sendBotMessage(session, { to: body.to, text: body.message, priority: body.priority === true, files, into, ownerAnswer: body.owner_answer }) });
        }
        // A turn in a group asks a bot outside the group, and waits for its answer (ADR 219).
        if (parts[2] === 'ask-bot') {
          const files = [];
          for (const f of Array.isArray(body.files) ? body.files.slice(0, uploads.MAX_FILES + 1) : []) files.push((await B.fromComputer(session.runId, f)) || f);
          return send(res, 200, { ok: true, ...B.askFromGroup(session, { to: body.to, text: body.question, files }) });
        }
        if (parts[2] === 'ask-bot-answer') return send(res, 200, { ok: true, ...(await B.askedAnswer(session, String(body.runId || ''), Number(body.waitMs) || 25_000)) });
        // Looking things up: its own notes, the shared memory and its own past runs (never other bots' runs).
        if (parts[2] === 'recall') {
          const where = body.in === 'notes' ? ['notes'] : body.in === 'runs' ? ['runs'] : ['notes', 'runs'];
          // Removed notes, for bringing one back: only a run the owner started is handed them (ADR 016).
          // A page of it: `limit` results (8, at most 25) from `offset`, with `total`, how many there are in all.
          const limit = Math.min(Math.max(1, Math.floor(Number(body.limit)) || 8), 25);
          const offset = Math.max(0, Math.floor(Number(body.offset)) || 0);
          if (body.removed === true) {
            if (B.runStanding(session.runId)?.startedBy !== 'owner') return send(res, 200, { ok: true, results: [], total: 0, offset, limit, say: 'Removed notes are listed only in a run the owner started. The owner can ask you for them in a message.' });
            const owners = [bot.id, B.SHARED_MEMORY];
            return send(res, 200, { ok: true, results: B.memory.removedOf(owners, { query: body.query, limit, offset }).map((v) => ({ kind: 'removed', ...v })), total: B.memory.countRemoved(owners, { query: body.query }), offset, limit });
          }
          // Without a query: every note of its own and every shared one, then its past runs, in a fixed order (memory.js page).
          const listing = !String(body.query || '').trim();
          const found = await B.memory.page({ query: body.query, notesOf: [bot.id, B.SHARED_MEMORY], runsOf: [bot.id], kinds: where, days: Number(body.days) || 0, limit, offset, history: body.history === true });
          if (!listing) B.memory.touch(found.results.filter((r) => r.kind === 'note').map((r) => r.id)); // a note that was looked for was used; one that was listed was not
          return send(res, 200, { ok: true, results: found.results.filter((r) => r.kind !== 'run' || r.runId !== session.runId), total: found.total, offset, limit }); // not the run that's asking
        }
        if (parts[2] === 'run') {
          const r = B.memory.getRun(String(body.run || ''));
          if (!r || r.bot_id !== bot.id || B.leftOut(r)) return send(res, 200, { ok: false, error: 'No past run of yours with that number.' });
          // In full, from the run's own file; a very long reply comes in parts.
          const full = B.fullRun(r.run_id);
          const from = Math.max(0, Math.floor(Number(body.from)) || 0);
          const PART = 20_000;
          const more = Math.max(0, full.reply.length - from - PART);
          return send(res, 200, { ok: true, run: { run: r.run_id, at: r.at, trigger: r.trigger, job: r.job, status: r.status, asked: full.asked, reply: full.reply.slice(from, from + PART), steps: r.steps, learned: r.learned, ...(from ? { from } : {}), ...(more ? { more, next: from + PART } : {}) } });
        }
        // Its own scheduled jobs. Anything it adds or changes waits for the owner's approval, but for a check it
        // offered in a run the owner started (jobs.js offeredCheck, ADR 064) and a plain AI job it adds or changes in a
        // run the owner started that read nothing outside (ADR 178, ADR 345).
        if (parts[2] === 'jobs') {
          if (body.action === 'list') return send(res, 200, { ok: true, jobs: (bot.jobs || []).map((j) => jobView(j, 'en')) });
          // A call on one of its own jobs (#37, ADR 026): it proposes one, and the owner's yes on the card turns it on
          // and makes the key, as for the Chief's; it reads the address and where the key is, never the key; it turns
          // one off at once. A new key is the owner's or the Chief's alone. `mode` "signed" proposes a signed call
          // (#37, section 2): its secret is made by the yes the same way, and never handed to the bot either. A notify
          // address (#37, section 1) the same way: proposed with the call or alone, turned on by the owner's yes, which
          // makes its secret in the Vault for no bot, and off at once; a new secret is the owner's or the Chief's alone.
          if (['propose-call', 'call', 'call-off', 'propose-notify', 'notify-off'].includes(body.action)) {
            const jobId = String(body.jobId || body.id || '');
            const own = (bot.jobs || []).find((j) => j.id === jobId);
            if (!own) return send(res, 200, { ok: false, error: `No job with id ${jobId}. Use list_jobs to see the ids.` });
            if (body.action === 'call-off') {
              B.bots.callOff(bot.id, jobId);
              if (own.call || own.change?.job?.call) B.noteLearned(session.runId, { kind: 'job', text: `Turned off calls to job ${own.name}` });
            } else if (body.action === 'notify-off') {
              B.bots.notifyOff(bot.id, jobId);
              if (own.notifyUrl || own.change?.job?.notifyUrl) B.noteLearned(session.runId, { kind: 'job', text: `Turned off the notify address of job ${own.name}` });
            } else if (body.action !== 'call') { // a proposal: of a call, with a notify address or without, or of the address alone
              const summary = String(body.summary || '').trim();
              const notifyUrl = String(body.notifyUrl || '').trim();
              const call = body.action === 'propose-call';
              const mode = body.mode ?? (B.jobsLib.callModeOf(own) || 'bearer'); // without one, the mode it has
              if (!summary) return send(res, 200, { ok: false, error: `Say in "summary" what the ${call ? 'call' : 'notify address'} is for, in one short plain sentence for the owner.` });
              if (call && !B.jobsLib.CALL_MODES.includes(mode)) return send(res, 200, { ok: false, error: 'mode is "bearer" (a key in the Authorization header) or "signed" (an HMAC-SHA256 signature of the body).' });
              if (call && B.jobsLib.callModeOf(own) === mode && !notifyUrl) return send(res, 200, { ok: false, error: `The job "${own.name}" takes ${mode === 'signed' ? 'signed calls' : 'calls'} already. Use job_call for its address.` });
              if (!call && !notifyUrl) return send(res, 200, { ok: false, error: 'Give the https address to tell in "notifyUrl".' });
              const { job } = changeJob(bot, 'update', { id: jobId, ...(call ? { call: true, callMode: mode } : {}), ...(notifyUrl ? { notifyUrl } : {}), summary }, { by: 'bot', runId: session.runId });
              const callNew = call && B.jobsLib.callModeOf(own) !== mode;
              B.noteLearned(session.runId, { kind: 'job', text: `Proposed ${[callNew ? (mode === 'signed' ? 'signed calls to' : 'calls to') : '', notifyUrl ? 'a notify address for' : ''].filter(Boolean).join(' and ')} job ${job.name}, ${learningWords.WAITS}` });
              return send(res, 200, { ok: true, job, needsApproval: true, call: ctx.jobRoutes.callSetup(bot.id, jobId) });
            }
            return send(res, 200, { ok: true, call: ctx.jobRoutes.callSetup(bot.id, jobId) });
          }
          if (!['add', 'update', 'remove'].includes(body.action)) return send(res, 400, { ok: false, error: 'Unknown action' });
          const before = (bot.jobs || []).find((j) => j.id === body.id);
          const { call: _, notifyUrl: __, ...edit } = body; // a call and a notify address only through the proposals above
          // The project it serves (#1512): the one it names, of the bot's; a new job added in a team's chat, that team's.
          if (body.action !== 'remove') {
            const named = typeof body.project === 'string' && body.project.trim();
            if (named) { try { edit.project = projectOfBot(bot, body).id; } catch (e) { return send(res, 200, { ok: false, error: e.message }); } }
            else if (body.project !== undefined) edit.project = null;
            else if (body.action === 'add') edit.project = B.projectOfGroup(session.groupId) || undefined;
          }
          const { job } = changeJob(bot, body.action, edit, { by: 'bot', runId: session.runId });
          const j = job || before;
          const verb = { add: 'Added', update: 'Changed', remove: 'Removed' }[body.action];
          const waits = !!job && (!job.approved || !!job.change);
          B.noteLearned(session.runId, { kind: 'job', text: `${verb} job ${j?.name || ''}${job && (job.change || job).kind === 'script' ? ' (a script, no AI)' : ''}${waits ? `, ${learningWords.WAITS}` : ''}` });
          return send(res, 200, { ok: true, job, needsApproval: waits });
        }
        if (parts[2] === 'memory') {
          const SH = B.SHARED_MEMORY;
          const M = B.memory;
          const { SAY } = learningWords;
          // A note it may touch: one of its own, or a shared one.
          const noteOf = (id) => { const n = M.getNote(String(id ?? '')); return n && (n.owner === bot.id || n.owner === SH) ? n : null; };
          const none = () => send(res, 200, { ok: false, error: `No note with id ${body.id}` });
          const who = (target) => (target === SH ? `bot:${bot.id}` : 'bot');
          // Where this run stands (bots.js runStanding, ADR 015): who started it and what it has read so far. The
          // server alone decides it: nothing in the request does. A run it cannot place counts as having read anything.
          const run = B.runStanding(session.runId) || { startedBy: null, outside: ['unknown'], fromOthers: true, waits: true };
          // Who says what this call saves: the owner, in a run they started that has read nothing outside; otherwise
          // the bot, or the bot after outside content.
          const clean = run.startedBy === 'owner' && !run.outside.length;
          // And only when `quote`, the owner's words the note rests on, is found in what the owner wrote that this run
          // was handed (ADR 278): a bot that concludes a fact from a task would otherwise put it in the owner's mouth. A
          // note that fails this is the bot's, and the answer says so. The quote is checked here and kept nowhere.
          const quoted = clean && ownerQuote.found(body.quote, run.said);
          const source = run.outside.length ? 'outside' : quoted ? 'owner' : 'bot';
          const unquoted = clean && !quoted ? `\n${ownerQuote.NOT_QUOTED}` : '';
          // What the owner said changes only when the owner asks: at once in such a run, never from a job's run or the
          // review, and from any other run on a card (a guarded change).
          const guard = (n) => (n.source !== 'owner' || clean ? 'free' : ['job', 'review'].includes(run.startedBy) ? 'refused' : 'guarded');
          const refused = (n) => send(res, 200, { ok: true, result: 'refused', say: SAY.refused(n), note: n });
          // What the run learned is kept as a kind and a note's id, never a text (ADR 016): the chip is put together
          // when the run is read (asRun).
          const learned = (item) => B.noteLearned(session.runId, item);
          const idsOf = (list) => list.map((n) => n.id);
          // The change waits for the owner: a forget, which erases for good. An addition, a change and a removal never
          // wait (ADR 059, ADR 178): each is saved at once with its source and its history, and a row under the reply says it.
          const waits = (action, target, extra, guarded) => {
            const p = M.propose({ action, owner: target, by: who(target), runId: session.runId, botId: bot.id, source, guarded, ...extra });
            learned({ kind: 'memory-pending', pending: p.id, action, ...(p.guarded ? { guarded: true } : {}), ...(p.noteId ? { id: p.noteId } : {}) });
            return send(res, 200, { ok: true, result: 'waits', say: action === 'erase' ? SAY.forgetWaits(p) : SAY.waits(p), id: p.id });
          };
          if (body.action === 'add') {
            const target = body.scope === 'shared' ? SH : bot.id;
            const wanted = body.pin !== false;
            // Saved in a team's chat, a bot's own note is of that chat's project (shared ones are about the owner).
            const r = M.addNote(target, body.text, { by: who(target), runId: session.runId, topic: body.topic, pinned: wanted, source, similarIn: [bot.id, SH], until: body.until, site: body.site, on: body.on, ahead: body.ahead, yearly: body.yearly, person: body.person, addresses: body.addresses, matters: body.matters, project: B.projectOfGroup(session.groupId) });
            if (r.duplicate) return send(res, 200, { ok: true, result: 'already', say: SAY.already(r.note), note: r.note }); // no second note, no chip
            // What once waited on a card is told under the reply instead (ADR 059): a shared note after outside content.
            if (source === 'owner') B.ownerNoteSaved(session.runId, r.note.text); // its other runs that go on now hear it
            learned({ kind: target === SH ? 'memory-shared' : 'memory', id: r.note.id, what: 'add', unpinned: idsOf(r.unpinned), ...(wanted ? {} : { wanted: false }), ...(target === SH && run.waits ? { told: true } : {}) });
            return send(res, 200, { ok: true, result: 'saved', say: SAY.saved(r.note, { unpinned: r.unpinned, wanted, similar: r.similar }) + unquoted, note: r.note, unpinned: r.unpinned, similar: r.similar });
          }
          // Forget (ADR 016): erase the notes named, with their history, and leave out the runs named, the runs that
          // wrote those notes and this run, which holds the request. At once only in a run the owner started that
          // has read nothing outside; anywhere else nothing is erased and it waits for the owner on a card.
          if (body.action === 'forget') {
            const list = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 50);
            // A note it may name: one of its own or a shared one, a removed one too. A run: one of its own.
            const mine = (id) => { const n = M.getNote(id) || M.removedNote(id); return !!n && (n.owner === bot.id || n.owner === SH); };
            const ownRun = (id) => (B.readMeta(id)?.botId || M.getRun(id)?.bot_id) === bot.id;
            const notes = list(body.notes).filter(mine);
            const runs = list(body.runs).filter((id) => id !== session.runId && ownRun(id));
            const unknown = [...list(body.notes).filter((id) => !notes.includes(id)), ...list(body.runs).filter((id) => !runs.includes(id) && id !== session.runId)];
            if (!notes.length && !runs.length) return send(res, 200, { ok: false, error: `Nothing to forget: name the notes by their [id] and your past runs by their number, from recall.${unknown.length ? ` Not yours, or not found: ${unknown.join(', ')}.` : ''}` });
            if (!clean) return waits('erase', bot.id, { notes, runs, reason: body.reason }, true);
            // What still matches is searched by the bot's words, or by the words of the notes it had erased.
            const about = String(body.about || '').trim() || notes.map((id) => (M.getNote(id) || M.removedNote(id))?.text || '').join(' ');
            const done = B.forget({ notes, runs: [...runs, session.runId] });
            auditMemory('memory.forgotten', bot.id, { notes: done.erased, runs: done.leftOut.length, bot: bot.id });
            const still = M.stillMatching({ about, owners: [bot.id, SH], runsOf: [bot.id], not: [session.runId], waitingBy: bot.id }); // another bot's waiting change is named without its text
            learned({ kind: 'forgot', count: done.erased.length, runs: done.leftOut.length });
            return send(res, 200, { ok: true, result: 'forgotten', say: `${SAY.forgot({ ...done, still })}${unknown.length ? `\nNot yours, or not found, and left as they are: ${unknown.join(', ')}.` : ''}`, erased: done.erased.length, leftOut: done.leftOut, still });
          }
          // A removed note comes back, in a run the owner started (ADR 016).
          if (body.action === 'restore') {
            const was = M.removedNote(String(body.id ?? ''));
            if (run.startedBy !== 'owner') return send(res, 200, { ok: true, result: 'refused', say: 'Not done: a removed note is brought back only in a run the owner started. The owner can ask you for it in a message.' });
            if (!was || (was.owner !== bot.id && was.owner !== SH)) return send(res, 200, { ok: false, error: `No removed note with id ${body.id}. recall with "removed": true lists those that can be brought back.` });
            const { note, unpinned } = M.restoreNote(was.vid, { by: who(was.owner) });
            // The same sentence was saved again meanwhile: that note stands, and nothing was brought back.
            if (note.id !== was.noteId) return send(res, 200, { ok: true, result: 'already', say: `Nothing to bring back: the same note is already there as [${note.id}].`, note });
            // A pinned note that comes back into a full pinned set unpins another: the answer and the chip name it (ADR 015).
            learned({ kind: 'memory-restored', id: note.id, unpinned: idsOf(unpinned) });
            return send(res, 200, { ok: true, result: 'saved', say: SAY.restored(note, { unpinned }), note, unpinned });
          }
          if (body.action === 'edit') {
            const n = noteOf(body.id);
            if (!n) return none();
            const g = guard(n);
            if (g === 'refused') return refused(n);
            // Saved at once also when it changes what the owner said (ADR 059): the note is then no longer the owner's
            // word, and its earlier version stays in its history.
            const r = M.changeNote(n.owner, n.id, body.text, { by: who(n.owner), topic: body.topic, runId: session.runId, reason: body.reason, source: source === 'bot' && M.keepsText(n.id, body.text) ? undefined : source, until: body.until, site: body.site, on: body.on, ahead: body.ahead, yearly: body.yearly, person: body.person, addresses: body.addresses, matters: body.matters });
            if (r.unchanged) return send(res, 200, { ok: true, result: 'already', say: `Note [${n.id}] already says that; nothing changed.`, note: r.note });
            // Told under the reply (ADR 059): a change to what the owner said, or to a shared note after outside content.
            const told = g === 'guarded' || (n.owner === SH && run.waits);
            learned({ kind: n.owner === SH ? 'memory-shared' : 'memory', id: r.note.id, what: 'edit', unpinned: idsOf(r.unpinned.filter((x) => x.id !== r.note.id)), ...(r.unpinned.some((x) => x.id === r.note.id) ? { left: true } : {}), ...(told ? { told: true } : {}), ...(g === 'guarded' ? { said: true } : {}) });
            // A note that kept its words kept who said it: its answer says nothing of a quote.
            return send(res, 200, { ok: true, result: 'saved', say: SAY.updated(r.note, { unpinned: r.unpinned }) + (r.note.source === 'bot' ? unquoted : ''), note: r.note, unpinned: r.unpinned });
          }
          if (body.action === 'remove') {
            const n = noteOf(body.id);
            if (!n) return none();
            const g = guard(n);
            if (g === 'refused') return refused(n);
            // Removed at once in every run that may touch it (ADR 178): a removed note comes back for 30 days, and what once
            // waited on a card (what the owner said, a shared note after outside content) is told under the reply.
            const told = g === 'guarded' || (n.owner === SH && run.waits);
            // The weekly review removes at most a quarter of the bot's notes, and at least 3 (#1714, REVIEW_CAP): the
            // rest is refused, and the answer says so. No other run is limited.
            const limit = B.reviewLimitReached(session.runId);
            if (limit) return send(res, 200, { ok: true, result: 'refused', say: SAY.reviewLimit(limit), note: n });
            const gone = M.removeNote(n.owner, n.id, { by: who(n.owner), reason: body.reason });
            B.countReviewRemoval(session.runId);
            learned({ kind: 'memory-removed', id: gone.id, ...(told ? { told: true } : {}), ...(g === 'guarded' ? { said: true } : {}) });
            return send(res, 200, { ok: true, result: 'saved', say: SAY.removed(gone) });
          }
          if (body.action === 'pin') {
            const n = noteOf(body.id);
            if (n?.owner === SH) return send(res, 200, { ok: false, error: 'Only the owner pins or unpins shared notes.' });
            if (!n) return none();
            if (n.pinLocked && !body.pin) return send(res, 200, { ok: false, error: 'The owner pinned this note; leave it pinned.' });
            // What the owner said is never unpinned by itself: a bot unpins it only when the owner asks, as for a change.
            if (!body.pin && n.pinned && guard(n) !== 'free') return send(res, 200, { ok: true, result: 'refused', say: `Not done: note [${n.id}] is what the owner said, so it stays pinned. Only the owner has it unpinned, by telling you in chat.`, note: n });
            const r = M.pinNote(n.id, !!body.pin, { byBot: true });
            if (r.unpinned.length) learned({ kind: 'memory-pin', id: r.note.id, unpinned: idsOf(r.unpinned) });
            return send(res, 200, { ok: true, result: 'saved', say: body.pin ? SAY.pinned(r.note, { unpinned: r.unpinned }) : SAY.unpinned(r.note), note: r.note, unpinned: r.unpinned });
          }
        }
        // Skills it writes for itself (instructions only). It may improve only its own, and only while it still has them.
        if (parts[2] === 'skill') {
          if (bot.useSkills === false) return send(res, 403, { ok: false, error: 'Skills are switched off for this bot.' });
          const S = B.skills;
          const name = String(body.name || '').trim().toLowerCase();
          const mine = `bot:${bot.id}`;
          const existing = S.NAME_RE.test(name) ? S.read(name) : null;
          if (existing && existing.createdBy !== mine) return send(res, 200, { ok: false, error: `A skill called "${name}" already exists and isn't yours. Pick another name.` });
          if (body.action === 'create' && existing) return send(res, 200, { ok: false, error: `You already wrote a skill called "${name}". Use update_skill to improve it.` });
          if (body.action === 'update' && !existing) return send(res, 200, { ok: false, error: `You have no skill called "${name}". Use create_skill.` });
          if (existing && !bot.skills.includes(name)) return send(res, 200, { ok: false, error: `The owner took "${name}" away from you, so leave it as it is.` });
          // The Chief's skills are part of its instructions, which only the owner changes.
          if (existing && chiefHas(name)) return send(res, 200, { ok: false, error: `The owner gave "${name}" to the Chief of Staff too, so leave it as it is.` });
          if (!existing && S.list().filter((k) => k.createdBy === mine).length >= 20) return send(res, 200, { ok: false, error: 'You already wrote 20 skills. Improve or merge existing ones instead.' });
          if (String(body.instructions || '').length > 20000) return send(res, 200, { ok: false, error: 'Keep the instructions under 20,000 characters.' });
          // A Claude-account or built-in skill of that name would be shadowed for every bot by a library one.
          if (!existing && [...S.machineSkills(), ...S.builtinSkills()].some((k) => k.name === name)) return send(res, 200, { ok: false, error: `"${name}" is already the name of a skill on this machine. Pick another name.` });
          // Saved at once in every run, also after content from others: no card, and a row under the reply says it (ADR 050).
          const saved = writeSkill(bot, { name, description: body.description, instructions: body.instructions, reason: body.reason, runId: session.runId });
          const chip = `${existing ? 'Changed' : 'Saved'} the skill ${saved.name}`;
          B.noteLearned(session.runId, { kind: existing ? 'skill-updated' : 'skill', text: chip, chip, skill: saved.name });
          return send(res, 200, { ok: true, name: saved.name, result: 'saved', say: existing ? `Updated skill "${saved.name}".` : `Created skill "${saved.name}". It loads from your next run; the owner can see and undo it.` });
        }
        if (parts[2] === 'instructions') {
          const changes = {};
          if (typeof body.task === 'string' && body.task.trim() && body.task.trim() !== bot.prompt.trim()) changes.prompt = body.task.slice(0, 20000);
          if (typeof body.rules === 'string' && body.rules.trim() !== bot.systemPrompt.trim()) changes.systemPrompt = body.rules.slice(0, 20000);
          if (!Object.keys(changes).length) return send(res, 200, { ok: true, changed: [] });
          const changed = Object.keys(changes).map((f) => B.learn.FIELDS[f]);
          // In a run the owner started that has read nothing outside, the change is the owner's and saved at once: the
          // bot's history keeps the old text to undo (ADR 178). After outside content, or in a run the owner did not
          // start, it waits for the owner, as a page could have asked for it.
          const standing = B.runStanding(session.runId);
          if (standing?.startedBy === 'owner' && !standing.outside?.length) {
            B.bots.update(bot.id, changes, { by: 'bot', runId: session.runId, reason: body.reason || '', approved: true });
            const chip = `Changed its ${changed.join(' and ')}`;
            B.noteLearned(session.runId, { kind: 'instructions', text: chip, chip, told: true });
            return send(res, 200, { ok: true, changed, saved: true });
          }
          const proposed = B.bots.update(bot.id, changes, { by: 'bot', runId: session.runId, reason: body.reason || '' });
          B.noteLearned(session.runId, { kind: 'instructions', text: `Proposed changing its ${changed.join(' and ')}; ${learningWords.WAITS}` });
          // trying: its card comes once it is tried on the bot's past tasks (#596).
          return send(res, 200, { ok: true, changed: [], needsApproval: true, requestId: proposed.pendingChange, ...(proposed.trying ? { trying: true } : {}) });
        }
      } catch (e) {
        return send(res, 200, { ok: false, error: e.message });
      }
      return send(res, 404, { error: 'Unknown endpoint' });
    }
    return NEXT;
  };
}

module.exports = { create };
