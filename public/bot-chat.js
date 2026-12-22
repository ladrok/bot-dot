// ---------- a bot's conversation ----------
// Each run is one block (#625): what started it, one folded line of its steps, its reply and a footer with its time
// and Details. The blocks stand in the order their replies ended (Unread.order): a run at work at the bottom.

// newFirst: the run the "New" line goes above (the server's firstUnread when the chat was opened), or null.
// The answers of a reply stand under the reply that is last in the chat, and under each run an open question is from (bot.asks) when
// newer runs came after it: what asks the owner can be answered where it stands. Two runs that went at once and both
// asked keep both their answers (#1380). A reply that asked (r.asks) keeps its answers only while it is one of the
// bot's open questions: answered in another chat, in a group the bot is in, they go (ADR 211).
function botThreadHTML(bot, runs, newFirst = null) {
  if (!runs.length) {
    return `
      <div class="chat-empty">
        ${botFigure(bot.color, bot.state, 'lg', bot.outfit, bot.id)}
        <h3>${esc(bot.name)}</h3>
      </div>`;
  }
  // A block stands where its reply ended, below what came while its run worked (a "/btw", another run): Unread.order (#460).
  // A run that replies to another (#627) is a further round of that run's block, which stands where its newest reply does.
  const replies = Unread.order(runs).filter((p) => p.part === 'reply').map((p) => p.run);
  const blocks = roundsOf(runs, replies);
  const lastReply = replies[replies.length - 1]?.id;
  const newest = runs[runs.length - 1]?.id;
  let lastDay = '';
  const byId = new Map(runs.map((x) => [x.id, x]));
  return blocks.map((rounds, i) => {
    const r = rounds[rounds.length - 1];
    const line = newFirst !== null && rounds.some((x) => x.id === newFirst) ? Unread.line(bot.color) : '';
    const when = r.status === 'running' ? r.startedAt : r.endedAt || r.startedAt;
    const day = when ? new Date(when).toDateString() : '';
    // An answer to a question of a reply quotes the question above it, unless that reply stands right above it, on the same day.
    const quote = (x) => {
      const original = x.replyTo && byId.get(x.replyTo);
      if (original?.result) return Quote.sent(bot.name, original.result, original.id);
      const q = x.answers && !/\n→ /.test(x.prompt || '') ? byId.get(x.answers) : null; // a card of questions answers with the questions in it
      if (!q || (day === lastDay && [...(blocks[i - 1] || []), ...rounds].some((y) => y.id === q.id))) return '';
      return answerQuoteHTML(questionOf(q.result, q.questions), q.id);
    };
    const html = r.kind === 'script' ? line + scriptRunHTML(r) : runBlockHTML(bot, rounds, newFirst, line, lastReply, newest, quote);
    if (!html || !when) return html;
    const sep = day !== lastDay ? `<div class="day">${esc(new Date(when).toLocaleDateString(I18n.locale, { weekday: 'long', month: 'short', day: 'numeric' }))}</div>` : '';
    lastDay = day;
    return sep + html;
  }).join('');
}

// The blocks of a bot's chat from its replies in their order: a block's runs are its rounds, oldest first. A run that
// replies to another (`replyTo`, #627) joins that run's block, followed back while those runs are drawn; the block
// stands where its newest round's reply stands.
function roundsOf(runs, replies) {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const rootOf = (r) => { let x = r; for (let i = 0; x.replyTo && byId.has(x.replyTo) && i < 50; i++) x = byId.get(x.replyTo); return x.id; };
  const blocks = new Map();
  replies.forEach((r) => { const k = rootOf(r); (blocks.get(k) || blocks.set(k, []).get(k)).push(r); });
  const at = new Map(replies.map((r, i) => [r.id, i]));
  const placed = (b) => Math.max(...b.map((r) => at.get(r.id)));
  const started = (r) => Date.parse(r.startedAt) || 0;
  return [...blocks.values()].sort((a, b) => placed(a) - placed(b)).map((b) => b.sort((x, y) => started(x) - started(y))); // rounds in the order they started
}

// One run's block: for each of its rounds, what started it, what the owner steered into it, its step line and its
// reply with its footer. line: the "New" line, in the round newFirst names: above what started the run, or, below the
// owner's own message (Unread.exchange), above the rest. With nothing drawn for what started it, above the rest.
function runBlockHTML(bot, rounds, newFirst, line, lastReply, newest, quote = () => '') {
  const last = rounds[rounds.length - 1];
  const live = rounds.some((r) => r.status === 'running');
  const html = rounds.map((r) => {
    const { asked, steered, reply, mine, stop } = runParts(bot, r, r.id === lastReply, r.id === newest, r === last && replyable(r), quote(r));
    const here = r.id === newFirst ? line : '';
    const top = asked ? Unread.exchange({ asked, mine }, mine ? '' : here) : '';
    // A run at work has its Stop at the right end of its step line (#635).
    const steps = stop ? `<div class="steps-row">${stepLineHTML(r)}${stop}</div>` : stepLineHTML(r);
    return `${r === rounds[0] ? '' : '<div class="round-rule"></div>'}${top}${steered.join('')}${mine || !asked ? here : ''}${steps}${reply}`;
  }).join('');
  // data-run: the round at work, whose line drawBlockLines keeps; else the newest.
  return `<section class="run-block${live ? ' live' : ''}" data-run="${esc((rounds.find((r) => r.status === 'running') || last).id)}">${html}</section>`;
}

// Whether the owner may reply to a run's block (#627): a run of the bot's own chat, against a botdot that takes it.
const replyable = (r) => (state.features || []).includes('reply-to') && !r.groupId && !r.btw && r.kind !== 'script' && r.status !== 'queued';
const replyBtnHTML = (r) => `<button type="button" class="reply-btn" data-reply-run="${esc(r.id)}">${tr('Reply')}</button>`;

const STEP_ICON = {
  open: '<svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  done: '<svg class="ic ok" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  skill: '<svg class="ic sk" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>',
  message: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
};
// The skills a run wrote or changed (what it learned, of a skill's kind): their names, each once.
const SKILL_KINDS = ['skill', 'skill-updated'];
const skillsChanged = (r) => [...new Set((r.learned || []).filter((x) => SKILL_KINDS.includes(x.kind)).map((x) => said(x.skill) || said(x.chip) || said(x.text)).filter(Boolean))];
// How long a run took, on its step line (#635): "42 s", "7 min", "1 h 5 min".
const tookFor = (ms) => { const s = Math.max(0, Math.round(ms / 1000)), m = Math.round(s / 60); return s < 60 ? `${s} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
// A time of a step: its hour and minute.
const stepTime = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(I18n.locale, { hour: '2-digit', minute: '2-digit' }); };
const firstLine = (t) => plain(String(t || '').split('\n').find((l) => l.trim()) || '').slice(0, 160);
// A run's step rows, less the last step that messaged each bot it has a row for (with what it said): that message is
// not drawn twice. Earlier messages to the same bot keep their step.
function shownSteps(r, sent) {
  const rows = Array.isArray(r.steps?.rows) ? [...r.steps.rows] : [];
  for (const t of sent) {
    const i = rows.findLastIndex((x) => x.kind === 'message' && x.text.endsWith(t.name || '\u0000'));
    if (i >= 0) rows.splice(i, 1);
  }
  return rows;
}
// What of a running run's step rows the chat shows (#633): a new row, or the last one that came again, draws it anew.
const stepsSig = (r) => { const rows = Array.isArray(r.steps?.rows) ? r.steps.rows : []; const last = rows[rows.length - 1]; return `${rows.length}:${last?.at ?? ''}:${last?.n ?? 1}`; };
// The open blocks' step lines, by run, each with whether its run was at work when it was opened: they stay open as the
// chat is drawn again. One opened to watch a run at work folds when the run ends, so a finished run's steps are folded.
const openSteps = new Map();
const keepStepsOpen = (el) => el.addEventListener('toggle', () => { if (el.open) openSteps.set(el.dataset.steps, el.classList.contains('now')); else openSteps.delete(el.dataset.steps); });
const stepsOpen = (r) => {
  if (openSteps.get(r.id) && r.status !== 'running') openSteps.delete(r.id);
  return openSteps.has(r.id);
};

// A run's step line (docs/api.md, "A run's steps"): folded, how many steps it took, the skills it changed and the
// bots it messaged; open, a row per step, with the messages it sent and the skills it changed among them. A run at
// work shows what it is doing now (its working line, the server's words) and its count so far. '' for a run that
// ended without a step, a skill or a message.
function stepLineHTML(r) {
  const running = r.status === 'running';
  const count = Number(r.steps?.count) || 0;
  const skills = skillsChanged(r);
  const to = sentTo(r);
  if (!running && !count && !skills.length && !to.length) return '';
  const n = count ? `<span class="step-n">${trn(count, '{n} step', '{n} steps')}</span>` : '';
  const sep = '<span class="step-dot">·</span>';
  const head = running
    ? `<i class="plan-spin"></i><span class="step-now">${esc(runLine(r))}</span>${n ? sep + n : ''}`
    : [`${STEP_ICON.done}${n}`, ...skills.map((k) => `<span class="step-pip skill"><span>${esc(k)}</span></span>`), ...to.map((t) => `<span class="step-pip">${STEP_ICON.message}<span>${esc(t.name || '')}</span></span>`),
      ...(r.durationMs != null ? [`<span class="step-took">${esc(tookFor(r.durationMs))}</span>`] : [])].join(sep);
  const label = [count ? trn(count, '{n} step', '{n} steps') : '', ...skills.map((k) => tr('the skill {name}', { name: k })), ...to.map((t) => t.name)].filter(Boolean).join(', ');
  const sent = to.filter((t) => t.text);
  const rows = [
    ...shownSteps(r, sent).map((x) => ({ at: x.at, icon: x.kind === 'message' ? STEP_ICON.message : x.kind === 'skill' ? STEP_ICON.skill : STEP_ICON.done, text: `${esc(x.text)}${x.n > 1 ? ` <span class="step-x">×${x.n}</span>` : ''}` })),
    ...sent.map((t) => ({ at: t.at, icon: STEP_ICON.message, text: `<b>${tr('Messaged {name}', { name: esc(t.name || '') })}</b><span class="step-q">${esc(firstLine(t.text))}</span>` })),
    ...(r.learned || []).filter((x) => SKILL_KINDS.includes(x.kind)).map((x) => ({ at: x.at, icon: STEP_ICON.skill, text: `<b>${esc(said(x.chip) || said(x.text))}</b>` })),
  ].map((x, i) => ({ ...x, i, t: Date.parse(x.at) })).sort((a, b) => (Number.isFinite(a.t) ? a.t : Infinity) - (Number.isFinite(b.t) ? b.t : Infinity) || a.i - b.i);
  return `<details class="run-steps${running ? ' now' : ''}" data-steps="${esc(r.id)}"${stepsOpen(r) ? ' open' : ''}>`
    + `<summary${label ? ` aria-label="${esc(label)}"` : ''}>${STEP_ICON.open}${head}</summary>`
    + (rows.length ? `<div class="step-rows">${rows.map((x) => `<div class="step-row"><time>${esc(stepTime(x.at))}</time>${x.icon}<span>${x.text}</span></div>`).join('')}</div>` : '')
    + '</details>';
}
// What a running run's step line says now: "Waiting for your OK" while it waits for the owner's answer, else its
// line in the server's words, else "Working".
function runLine(r) {
  if (r.waitingFor === 'ok') return OpeningLine.WAITING;
  return (typeof openingLines !== 'undefined' && openingLines.ofRun(`bot:${r.botId}`, r.id)) || OpeningLine.ofRun(r, state.features) || tr('Working');
}
// A running run's step line after a step (#1064): its rows and its label anew, in place. The line itself stays, open
// or folded, with its focus, and nothing else in the chat is drawn again.
function growSteps(el, r) {
  const sig = stepsSig(r);
  if (!el || el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  const t = document.createElement('template');
  t.innerHTML = stepLineHTML(r);
  const fresh = t.content.firstElementChild;
  if (!fresh) return;
  const label = $('summary', fresh)?.getAttribute('aria-label');
  if (label) $('summary', el)?.setAttribute('aria-label', label);
  const rows = $('.step-rows', el), now = $('.step-rows', fresh);
  if (now) { if (rows) rows.replaceWith(now); else el.append(now); } else rows?.remove();
}
// The running blocks' lines as the server says them, in place: no redraw of the chat.
function drawBlockLines(thread) {
  if (!thread) return;
  $$('.run-block.live', thread).forEach((block) => {
    const r = state.runs.find((x) => x.id === block.dataset.run);
    if (!r || r.status !== 'running') return;
    const now = $('.step-now', block);
    if (now && now.textContent !== runLine(r)) now.textContent = runLine(r);
    block.classList.toggle('held', r.waitingFor === 'ok');
    if (now) now.onclick = r.waitingFor === 'ok' ? (e) => { e.preventDefault(); if (!toHeldCard(thread, r.botId)) setView('needs'); } : null; // to the card it waits for
    growSteps($(`details.run-steps[data-steps="${CSS.escape(r.id)}"]`, block), r);
    const count = Number(r.steps?.count) || 0;
    const n = $('.step-n', block);
    if (count && !n) $('.run-steps summary', block)?.insertAdjacentHTML('beforeend', `<span class="step-dot">·</span><span class="step-n">${trn(count, '{n} step', '{n} steps')}</span>`);
    else if (n) n.textContent = trn(count, '{n} step', '{n} steps');
  });
}

// On a phone a long reply folds to its first paragraph and "More" (the style draws the fold in a narrow chat only). What
// links somewhere stays: a paragraph with a link is never folded. A reply that asks (its quick answers or its card
// under it, or a closed card's questions at its end) is never folded: no button answers a question the fold hides. One
// that asked and was answered folds, but the paragraph that holds its question stays (data-asked): the owner's answer
// quotes that question and must not leave it hidden.
const LONG_REPLY = 600;
function foldLongReplies(thread) {
  $$('.run-block .bubble.from-bot:not(.problem) > .md', thread).forEach((el) => {
    if (el.children.length < 2 || el.textContent.length < LONG_REPLY || el.classList.contains('long') || $('pre', el) || el.hasAttribute('data-asks')) return; // a code block is never cut
    el.classList.add('long');
    [...el.children].forEach((c) => { if ($('a[href]', c) || /https?:\/\//.test(c.textContent)) c.classList.add('keep'); }); // a link is never folded
    if (el.hasAttribute('data-asked')) el.children[questionParagraph([...el.children].map((c) => c.textContent))]?.classList.add('keep');
    el.insertAdjacentHTML('afterend', `<button type="button" class="reply-more">${tr('More')}</button>`);
    el.nextElementSibling.onclick = (e) => { e.stopPropagation(); el.classList.add('more'); e.currentTarget.remove(); };
  });
}
// A tap on the question an answer quotes (answerQuoteHTML): the chat goes to the reply that asked, opens what is folded
// of it (its "More", a fold between bots) and marks it for a moment.
function showAnswered(thread, runId) {
  const row = $(`[data-details="${CSS.escape(runId)}"]`, thread)?.closest('.bubble-row');
  if (!row) return false;
  $$('details.notes-fold', row).forEach((d) => { d.open = true; });
  $$('.md.long:not(.more)', row).forEach((md) => { md.classList.add('more'); md.nextElementSibling?.matches('.reply-more') && md.nextElementSibling.remove(); });
  return jumpTo(row);
}

// What a bot's chat draws of one run: what started it, each message steered into it, its reply. last: its reply is
// the last in the chat (its quick answers stand under it). newest: it is the run that started last.
function runParts(bot, r, last, newest, canReply = false, quote = '') {
  // Messages other bots left for it, read at the start of this run.
  const notes = notesFoldHTML(r.inbox, r.inbox?.length === 1 ? tr('Read a note from') : tr('Read notes from'));
  let mine = false; // your own message started it: that isn't new, so the "New" line goes below it
  const asked = notes + (r.trigger === 'replies' || (r.trigger === 'bot' && !r.fromBot) ? '' // the answers it waited for, or notes that woke it (#225): the notes above are what started it
    : sender(r) // a message from another bot or the Chief: one folded line that opens to what it said
    ? `<div class="bubble-row from-me"><details class="notes-fold" ${state.keepOpen === r.id ? 'open' : ''}>${foldSummary(tr('Message from {name}', { name: botLabel(sender(r)) }), r.prompt)}<div class="note"><div class="bubble from-other-bot">${esc(r.prompt)}${filesHTML(r.attachments)}</div><div class="bubble-meta">${copyBtn(r.prompt)}</div></div></details></div>`
    : r.jobName
    ? `<div class="bubble-row from-me"><span class="chip">${r.jobId === 'memory-review' ? '🧹' : '⏰'} ${esc(r.jobName)}${r.trigger === 'call' ? tr(', called') : r.trigger === 'file' ? tr(', a file arrived') : ''}${r.parentRunId ? ` · ${tr('its script found something')}` : ''} · ${esc(msgTime(r.startedAt))}</span></div>`
    : r.trigger === 'schedule'
    ? `<div class="bubble-row from-me"><span class="chip">⏰ ${tr('Scheduled run · {time}', { time: esc(msgTime(r.startedAt)) })}</span></div>`
    : r.trigger === 'hello' ? '' // a new bot's first message (#511): you asked nothing
    : r.trigger === 'watch' ? `<div class="bubble-row from-me"><span class="chip">${ICON.watch} ${esc(r.watchName || '')} · ${esc(msgTime(r.startedAt))}</span></div>` // a watch it set ended (ADR 248)
    : r.trigger === 'project' ? '' // a lead's work for its project that botdot started (#696): you asked nothing
    : r.kind === 'reminder' ? '' // a reminder it set went off (#343): botdot posted it, nobody asked
    : r.continues ? '' // it carries on after your OK: the request stands once, above the reply of the run that stopped (docs/api.md, "What follows a yes")
    : r.customPrompt === false
      ? `<div class="bubble-row from-me"><span class="chip">${ICON.play} ${tr('Ran its main assignment')}</span></div>`
      : (mine = true, `<div class="bubble-row from-me"><div class="stack mine">${quote}${globalThis.BoardEdit?.aboutHTML(r.card) || ''}${globalThis.Quote?.history(r.prompt) || ''}<div class="bubble from-me" data-expand data-text="${esc(r.prompt)}"><div class="clamp">${escMentions(r.prompt, r.botId)}</div>${filesHTML(r.attachments, `bot:${r.botId}`)}</div><div class="bubble-meta on-hover">${copyBtn(r.prompt)}</div></div></div>`));
  // What the owner steered into it while it worked (ADR 040): their messages, after its request, without buttons. A
  // teammate's (#1278, `fromBot`) folds as a message from that bot does.
  const steered = (Array.isArray(r.steered) ? r.steered : []).map((x) => x.fromBot
    ? `<div class="bubble-row from-me"><details class="notes-fold">${foldSummary(tr('Message from {name}', { name: botLabel(x.fromBot) }), String(x.text || ''))}<div class="note"><div class="bubble from-other-bot">${esc(String(x.text || ''))}${filesHTML(Array.isArray(x.attachments) ? x.attachments : [])}</div><div class="bubble-meta"><span>${tr('Steered · {time}', { time: esc(msgTime(x.at)) })}</span>${copyBtn(String(x.text || ''))}</div></div></details></div>`
    : `<div class="bubble-row from-me"><div class="stack mine">${globalThis.Quote?.history(String(x.text || '')) || ''}<div class="bubble from-me" data-expand data-text="${esc(String(x.text || ''))}"><div class="clamp">${escMentions(String(x.text || ''), r.botId)}</div>${filesHTML(Array.isArray(x.attachments) ? x.attachments : [], `bot:${r.botId}`)}</div><div class="bubble-meta on-hover"><span>${tr('Steered · {time}', { time: esc(msgTime(x.at)) })}</span>${copyBtn(String(x.text || ''))}</div></div></div>`);
  let reply, stop = '';
  if (r.status === 'running') {
    // No bubble while it works: its step line says it. Only what it attached so far. From a server with drafts, the
    // reply as it is written so far stands here, and grows in place (replyDrafts). Its footer: when it started; its
    // Stop stands at the end of its step line (runBlockHTML).
    reply = `<div class="bubble-row from-bot" data-live="${esc(r.id)}">${draftHTML(replyDrafts.of(r.id), true)}${botFilesHTML(r.files)}</div>
      <div class="bubble-meta block-foot on-hover"><span>${esc(msgTime(r.startedAt))}</span><span class="grow"></span>${canReply ? replyBtnHTML(r) : ''}</div>`;
    stop = `<button type="button" class="block-stop" data-stop-run="${esc(r.id)}">${tr('Stop')}</button>`;
  } else {
    const failed = ['error', 'stopped', 'interrupted'].includes(r.status);
    // Its question is open while the owner can still answer it here: its card stands under it, else it is text. Answers
    // put away end the question, yet "Answers hidden · Undo" stands where they were (choicesHTML), open or not.
    const open = ((Array.isArray(bot.asks?.open) ? bot.asks.open.some((x) => x.runId === r.id) : r.id === bot.asks?.runId) || (last && !r.asks)) && !failed;
    const body = failed ? r.failure?.text || r.problem || friendlyProblem(r, r.result) : !open && r.questions?.length ? replyText(r, false) : r.result || tr('Done. (No written reply.)'); // a closed card's questions stand at its end
    const meta = [msgTime(r.endedAt || r.startedAt), r.durationMs != null ? dur(r.durationMs) : null].filter(Boolean);
    // Between bots (a run another bot or the Chief started) the reply folds as the message above it does: one line,
    // whom it answered and its first words, that opens to what it sent its teammates and the reply. A problem stays open,
    // and so does a reply that addresses the owner: a teammate's request whose reply only the owner reads (#465).
    const outgoing = sentTo(r).filter((t) => t.text);
    // What it learned stands under it, but the skills it changed: those are in its step line (stepLineHTML).
    const update = !failed && r.kind === 'project-update' && typeof ProjectUpdate === 'object' ? ProjectUpdate.of(r) : null; // the update's data: one card of the block kit; a record from before it shows its text
    const bubble = update ? `<div class="bubble from-bot pu">${ProjectUpdate.html(update, r.projectUpdate)}</div>` : `<div class="bubble from-bot ${failed ? 'problem' : ''}"><div class="md"${!failed && (r.questions?.length || (open && r.choices?.length)) ? ' data-asks' : !failed && r.choices?.length ? ' data-asked' : ''}>${md(body, failed ? null : r.botId, !failed, { linkFilePaths: r.linkFilePaths })}</div>${failed ? '' : globalThis.docButton?.({ run: r.id }, body) || ''}${botFilesHTML(r.files)}${typeof Pages !== 'undefined' ? Pages.chipsHTML(r) : ''}${globalThis.reconnectCardsHTML?.(r) || ''}${globalThis.planInReply?.(r, newest) || ''}</div>
        ${failed ? '' : globalThis.inlineCardsHTML?.(r) || ''}
        ${learnedChips({ ...r, learned: (r.learned || []).filter((x) => !SKILL_KINDS.includes(x.kind)) })}`;
    const shown = sender(r) && !failed && r.notificationAudience !== 'owner'
      ? `<details class="notes-fold theirs" ${state.keepOpen === r.id ? 'open' : ''}>${foldSummary(exchangeLabel(r), body)}
          ${outgoing.map((t) => `<div class="note"><div class="bot-msg-label">${tr('To {name}', { name: botLabel(t) })}</div><div class="bubble from-bot"><div class="md">${md(t.text)}</div></div></div>`).join('')}
          <div class="note">${bubble}</div>
        </details>`
      : bubble; // whom it messaged is in its step line (stepLineHTML)
    // A failure of the newest run offers what to do about it, where its Details stand too (failActionsHTML).
    const acts = failed && newest && r.status === 'error';
    // Its questions are never folded: under the reply, above the block's footer.
    reply = `
      <div class="bubble-row from-bot"><div class="stack">
        ${shown}
        ${acts ? failActionsHTML(r) : ''}
        ${failed ? '' : globalThis.goToCardHTML?.(r) || ''}
        ${open || r.choicesDismissed ? choicesHTML(r.choices, r.yes, bot.color, r.id, { url: `/runs/${encodeURIComponent(r.id)}/choices-dismissed`, dismissed: r.choicesDismissed }) : ''}${open ? questionsHTML(r.questions, r.questionChoices, r.id) : ''}
        <div class="bubble-meta block-foot on-hover">${meta.map(esc).join(' · ')}${r.kind === 'reminder' || acts ? '' : ` <button data-details="${esc(r.id)}">${tr('Details')}</button>`}${copyBtn(body)}${canReply ? replyBtnHTML(r) : ''}</div>
      </div></div>`;
  }
  return { asked, steered, reply, mine, stop };
}

// What a run that could not finish offers, under what stopped it: Try again (when the server says it may be tried, `failure.retry`),
// the Chief, who looks into what stopped it, and its Details, where what Claude Code said stands.
function failActionsHTML(r) {
  const retry = r.failure?.retry === true && state.features.includes('run-retry');
  return `<div class="run-fail">${retry ? `<button type="button" class="btn primary" data-retry-run="${esc(r.id)}">${tr('Try again')}</button>` : ''}<button type="button" class="btn" data-fix-run="${esc(r.id)}">${tr('Ask the Chief to fix it')}</button><button type="button" class="link-btn" data-details="${esc(r.id)}">${tr('Details')}</button></div>`;
}

// Try again (POST /runs/:id/retry): the bot starts the same request again, told what the failed run did. Its new run
// takes the buttons' place; a refusal says why (it was tried already, or it is too old).
async function retryRun(btn) {
  btn.disabled = true;
  try { await api(`/runs/${encodeURIComponent(btn.dataset.retryRun)}/retry`, { method: 'POST' }); } catch (e) { toast(e.message, true); btn.disabled = false; return; }
  refresh();
}

// Ask the Chief to fix it: the Chief's message box opens with what stopped it asked, for the owner to send.
function askChiefToFix(bot, r) {
  const task = String(r.prompt || '').replace(/\s+/g, ' ').trim();
  const text = tr('{name} couldn\'t finish “{task}”. What stopped it, and can you fix it?', { name: bot.name, task: task.length > 120 ? `${task.slice(0, 119)}…` : task });
  setView('chief');
  requestAnimationFrame(() => {
    const box = $('#view-chief form.composer textarea');
    if (!box) return;
    box.value = box.value.trim() ? `${box.value.trimEnd()}\n\n${text}` : text; // what the owner already typed stays
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
  });
}

// "Run now" under the notes that wait (#225): the bot starts with them, or once it is free.
async function runNotes(botId, btn) {
  btn.disabled = true;
  try {
    const { status } = await api(`/bots/${encodeURIComponent(botId)}/inbox/run`, { method: 'POST' });
    if (status === 'queued') toast(tr('{name} is busy: it reads them once it is free.', { name: botById(botId)?.name || tr('It') }));
  } catch (e) { toast(e.message, true); btn.disabled = false; return; }
  refresh();
  loadInbox(botId);
}

// The notes other bots left for a bot, waiting for its next run (shown at the bottom of its chat).
function loadInbox(botId) {
  api(`/bots/${encodeURIComponent(botId)}/inbox`).then((notes) => {
    const before = JSON.stringify(state.inbox[botId] || []);
    state.inbox[botId] = notes;
    if (before !== JSON.stringify(notes)) redrawBotChat(botId);
  }).catch(() => {});
}

// What a bot watches (ADR 248), at the end of its chat on its side: what, until when, and Stop. The last read is its title.
function loadWatches(botId) {
  if (!state.features.includes('watches')) return;
  api(`/bots/${encodeURIComponent(botId)}/watches`).then((list) => {
    const before = JSON.stringify(state.watches[botId] || []);
    state.watches[botId] = Array.isArray(list) ? list : [];
    if (before !== JSON.stringify(state.watches[botId])) redrawBotChat(botId);
  }).catch(() => {});
}
// One watch as a chip: its name, until when, and a button that stops it. owner: a bot's id, or 'chief' (the chips under the Chief's chat, chief.js).
function watchChipHTML(w, owner) {
  return `<span class="chip watch-chip" title="${esc(w.error || w.state || '')}">${ICON.watch}<span class="watch-name">${esc(w.name)}</span><span class="watch-until">${esc(tr('until {time}', { time: shortTime(w.until) }))}</span><button type="button" class="watch-stop" data-stop-watch="${esc(w.id)}" data-bot="${esc(owner)}" aria-label="${esc(tr('Stop watching {name}', { name: w.name }))}">${ICON.x}</button></span>`;
}
function watchesHTML(botId, list) {
  return (list || []).map((w) => `<div class="bubble-row from-bot watch-row">${watchChipHTML(w, botId)}</div>`).join('');
}
async function stopWatch(botId, id, btn) {
  btn.disabled = true;
  try { await api(`/bots/${encodeURIComponent(botId)}/watches/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch (e) { toast(e.message, true); btn.disabled = false; return; }
  state.watches[botId] = (state.watches[botId] || []).filter((w) => w.id !== id);
  redrawBotChat(botId);
}

// The run a bot's chat reaches back to: its "New" line's, else the one its open question is from (docs/api.md, "A bot
// that asks"), else none. The question is the newest reply that counts, so the "New" line is never below it.
// The runs of a bot's open questions (docs/api.md, "A bot that asks"), newest first: every one of them (`open`, #1380),
// or from a server without it the one of `runId`. A function declaration, so that it is there before this file runs.
function asksOpen(asks) { return Array.isArray(asks?.open) ? asks.open.map((x) => x.runId) : asks?.runId ? [asks.runId] : []; }
// The chat lists runs by their start, so it reads back to whichever of the "New" line's run and the open questions
// started first: all of them are drawn (#1380). While the page does not know when the "New" line's run started it reads
// back to that run first; once read (the runs reached back), the next draw knows and reads on to the question if it is older.
const lineStarts = new Map(); // "New" line's run → its start
function chatBack(bot, newFirst) {
  const open = Array.isArray(bot?.asks?.open) ? bot.asks.open.filter((x) => x?.runId) : bot?.asks?.runId ? [bot.asks] : [];
  // Without the starts (an older server): the oldest reply, the last of `open`.
  const firstAsked = open.length && open.every((x) => x.startedAt) ? open.reduce((a, x) => (x.startedAt < a.startedAt ? x : a)) : open.at(-1);
  if (!firstAsked) return newFirst ?? null;
  if (!newFirst) return firstAsked.runId;
  // Kept once known: reading on to the question replaces the runs that held the "New" line's, and a draw meanwhile
  // must not turn back to the line.
  const lineStart = [...state.runs, ...(own?.runs || []), ...(reached?.runs || [])].find((r) => r?.id === newFirst)?.startedAt
    || lineStarts.get(newFirst);
  if (lineStart) lineStarts.set(newFirst, lineStart);
  if (lineStarts.size > 50) lineStarts.delete(lineStarts.keys().next().value);
  return lineStart && firstAsked.startedAt && firstAsked.startedAt < lineStart ? firstAsked.runId : newFirst;
}

// The open chat's own newest runs, read for it: state.runs is the newest 200 of all bots, and on an account whose
// other bots run often (their jobs, quiet ones too) a bot's own runs fall out of it. Its chat then lost what the
// owner had sent it, once the "New" line was gone. Read as the chat opens and with each refresh.
let own = null; // { botId, runs }
function readOwnRuns(botId) {
  if (!botId) return;
  api(`/runs?botId=${encodeURIComponent(botId)}&limit=${Unread.CHAT_RUNS}`).then((runs) => {
    if (!Array.isArray(runs) || state.botId !== botId) return;
    const sig = (x) => x.map((r) => `${r.id}:${r.status}`).join('|');
    const was = own?.botId === botId ? sig(own.runs) : null;
    own = { botId, runs };
    if (was !== sig(runs)) redrawBotChat(botId);
  }).catch(() => {}); // botdot away: the chat stays as it is, and the next refresh asks again
}
// The open chat's runs from further back than the page holds: read when its "New" line or its open question is above
// them, and kept while that stays.
let reached = null; // { botId, first, runs }
function chatRuns(botId, first, question = null) {
  // The Board saw the finished reply. A run list read before it finished can still say it is working.
  const stale = (r) => r.id === question?.id && (r.status === 'running' || r.status === 'queued');
  const held = state.runs.filter((r) => r.botId === botId && !stale(r));
  if (first === null) reached = null;
  const known = new Set(held.map((r) => r.id));
  const more = [...(own?.botId === botId ? own.runs : []), ...(reached && reached.botId === botId && reached.first === first ? reached.runs : []), question]
    .filter((r) => r && !r.quiet && !stale(r) && !known.has(r.id) && (known.add(r.id), true));
  if (!more.length) return held;
  return held.concat(more).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)) || b.id.localeCompare(a.id));
}
function reachNew(botId, first) {
  if (reached && reached.botId === botId && reached.first === first) return; // being read, or it isn't there
  const mine = reached = { botId, first, runs: [] };
  const page = (before) => api(`/runs?botId=${encodeURIComponent(botId)}&limit=200${before ? `&before=${encodeURIComponent(before)}` : ''}`);
  Unread.reach(first, page).then((runs) => {
    if (reached !== mine || !runs) return; // not reached: the chat stays as it is, without a line
    mine.runs = runs;
    if (state.view === 'bot' && state.botId === botId) renderBotChat();
  }).catch(() => { if (reached === mine) reached = null; }); // the server couldn't be asked: the next draw asks again
}

// A question on the Board can arrive before the chat has the reply. Read it by id, and hold it while its chat is open.
let boardQuestionRun = null;
function keepBoardQuestionFor(botId) {
  if (state.jump?.boardQuestion && state.jump.bot.id !== botId) state.jump = null;
  if (boardQuestionRun?.botId !== botId) boardQuestionRun = null;
}
function readBoardQuestion(jump) {
  if (jump.loading) return;
  jump.loading = true;
  const { runId, bot: { id: botId } } = jump;
  api(`/runs/${encodeURIComponent(runId)}?events=0`).then((run) => {
    if (state.jump !== jump) return;
    if (run?.id !== runId || run.botId !== botId || run.groupId || run.quiet || run.status === 'running' || run.status === 'queued') {
      state.jump = null;
      return;
    }
    boardQuestionRun = run;
    redrawBotChat(botId);
  }).catch(() => { if (state.jump === jump) state.jump = null; });
}

// The plan under a reply that is done (plan.js): folded, its steps inside. Not under the newest run that was stopped
// or failed before its plan was done: that plan stands above the message box, until the owner dismisses it.
function planInReply(r, last) { return globalThis.Plan && r.plan && !(last && stoppedPlan(r)) ? Plan.replyHTML(r.plan) : ''; }
const stoppedPlan = (r) => !!r && r.status !== 'success' && r.status !== 'running' && Plan.has(r.plan) && !Plan.finished(r.plan) && !Plan.dismissed(r.id);
// A bot's plan above its message box (plan.js; docs/api.md, "The plan"): its running run's, else the newest run's
// that was stopped or failed before its plan was done.
function drawBotPlan(bot, runs, root = $('#view-bot')) {
  const slot = $('.plan-slot', root);
  if (!slot || !globalThis.Plan) return;
  slot.style.setProperty('--c', bot.color);
  const working = runs.find((r) => r.status === 'running');
  const last = runs[runs.length - 1];
  const view = working ? (working.plan ? { kind: 'live', plan: working.plan, id: working.id, who: bot.name } : null)
    : stoppedPlan(last) ? { kind: 'stopped', plan: last.plan, id: last.id, who: bot.name } : null;
  Plan.draw(slot, `bot:${bot.id}`, view, () => { delete root.dataset.sig; redrawBotChat(bot.id); });
}

// The ⋯ of a bot's chat head (#635): its settings, its computer and "Add a bot to this chat", so the head holds
// only its figure, its name, Files and this. It closes on a pick, a click outside it, and Esc (which then opens no Chief).
const MORE_ICON = '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/></svg>';
function wireChatMenu(wrap) {
  const btn = wrap.querySelector('button');
  const menu = wrap.querySelector('[role="menu"]');
  const open = (on) => {
    menu.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    if (on) menu.querySelector('button:not(.hidden)')?.focus();
  };
  btn.onclick = () => open(menu.hidden);
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) open(false); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); open(false); btn.focus(); } });
}
// A tap in a chat shows the time, Details, Copy and Reply of that run or row (#635): a touch screen has no hover.
document.addEventListener('click', (e) => {
  const at = e.target.closest?.('.chat-thread .run-block, .chat-thread .bubble-row');
  for (const el of document.querySelectorAll('.chat-thread .tapped')) if (el !== at && !el.contains(at)) el.classList.remove('tapped');
  at?.classList.add('tapped');
});
// One listener for every ⋯ menu: the head is built again for each bot.
document.addEventListener('pointerdown', (e) => {
  for (const wrap of document.querySelectorAll('.chat-more')) {
    const menu = wrap.querySelector('[role="menu"]');
    if (!menu.hidden && !wrap.contains(e.target)) { menu.hidden = true; wrap.querySelector('button').setAttribute('aria-expanded', 'false'); }
  }
});

// A bot's chat, drawn in `root`: the open view's (#view-bot), or one of those expanded beside it at the bottom of the
// Projects screen (dock.js, #714), which passes `docked`: { line, settings } (the run its "New" line stays above, and
// what its figure and name open). Only the open view's parts have ids; each chat finds its own in its root.
function renderBotChat(root = $('#view-bot'), botId = state.botId, docked = null) {
  const bot = state.bots.find((b) => b.id === botId);
  if (!bot) { if (state.bots.length && !docked) leaveBot(); return; }
  const id = (name) => (docked ? '' : ` id="${name}"`);
  const part = (name) => $(`.${name}`, root);
  const newFirst = docked ? docked.line : newLine.first(`bot:${bot.id}`); // the "New" line stays where it was put while the chat is open
  // Its newest runs, and with a line every run back to it: one further back is read first, and drawn then. So is the
  // run its open question is from (bot.asks), however far back: "Needs you" on its key points at something to answer.
  // A docked chat draws what the page holds.
  const back = chatBack(bot, newFirst);
  const question = !docked && boardQuestionRun?.botId === bot.id ? boardQuestionRun : null;
  const available = docked ? state.runs.filter((r) => r.botId === bot.id) : chatRuns(bot.id, back, question);
  const limit = question ? Math.max(Unread.CHAT_RUNS, available.findIndex((r) => r.id === question.id) + 1) : Unread.CHAT_RUNS;
  const drawn = Unread.shown(available, back, limit);
  if (drawn.missing && !docked) reachNew(bot.id, back);
  const runs = drawn.runs.reverse();
  if (root.dataset.bot !== bot.id) {
    if (root.dataset.bot) MessageBox.leave($('form.composer', root)); // to another bot, or into its chat in the dock (#714)
    root.dataset.bot = bot.id;
    delete root.dataset.sig; // not '': a bot with no runs yet has that signature too, and would never show its intro
    root.innerHTML = `
      <div class="chat-head">
        ${BACK_BTN}
        <button class="chat-title"${id('bot-settings')} title="${tr('Settings')}">
          <div class="bot-avatar"${id('bot-avatar')}></div>
          <div class="grow"><h2 class="bot-name"${id('bot-name')}></h2></div>
        </button>
        <div class="actions-right">
          <button class="icon-btn hidden bot-files"${id('bot-files')} title="${tr('Files')}" aria-label="${tr('Files')}">${ICON.folder}</button>
          <div class="chat-more">
            <button type="button" class="icon-btn"${id('bot-more')} title="${tr('More')}" aria-label="${tr('More')}" aria-haspopup="menu" aria-expanded="false">${MORE_ICON}</button>
            <div class="chat-menu" role="menu" hidden>
              <button type="button" role="menuitem" data-more="settings">${tr('Settings')}</button>
              <button type="button" role="menuitem" class="hidden bot-screen"${id('bot-screen')}>${tr('Its computer')}</button>
              <button type="button" role="menuitem" class="hidden bot-add-to-chat"${id('bot-add-to-chat')}>${tr('Add a bot to this chat')}</button>
            </div>
          </div>
        </div>
      </div>
      <div class="chat-thread"${id('bot-thread')}></div>
      ${docked ? '' : '<div class="pip hidden" id="bot-pip"></div>'}
      ${composerHTML(tr('Message {name}', { name: bot.name }))}
      <div class="job-chips"${id('bot-job-chips')}></div>`;
    const form = $('form.composer', root);
    MessageBox.wire(form, `bot:${bot.id}`, ({ text, files, key, card }) => runBotAbout(bot.id, text, files, key, replyingTo.get(bot.id)?.runId, null, card));
    $('.ref-list', form).insertAdjacentHTML('afterbegin', '<div class="ref-row reply-chip hidden"></div>');
    if (typeof Voice === 'object') Voice.attach(form, bot); // the voice button, with a key saved (voice.js, ADR 328)
    drawReplyChip(bot.id);
    const settings = docked ? docked.settings : () => setPanel('toggle');
    part('chat-title').onclick = settings;
    wireChatMenu(part('chat-more'));
    $('[data-more="settings"]', root).onclick = settings;
    // A group grown from this chat (groups.js): this bot and those picked. Its own chat stays as it is.
    part('bot-add-to-chat').onclick = () => { const b = botById(bot.id); if (b && canMakeGroup(b)) openGroupMaker(b); };
    part('bot-screen').onclick = () => openScreen(bot.id);
    part('bot-files').onclick = () => { const b = botById(bot.id); if (b) Files.open(b); }; // files.js (#603)
    loadInbox(bot.id);
    loadWatches(bot.id);
    if (!docked) readOwnRuns(bot.id);
  }
  const av = part('bot-avatar');
  const look = bot.color + bot.state + JSON.stringify(bot.outfit || '');
  if (av.dataset.sig !== look) { av.dataset.sig = look; av.innerHTML = botFigure(bot.color, bot.state, 'sm', bot.outfit, bot.id); }
  part('bot-name').textContent = bot.name;
  part('bot-screen').classList.toggle('hidden', !screenOffered(bot));
  part('bot-files').classList.toggle('hidden', !state.features.includes('files-explorer'));
  // In its ⋯ menu (#635), with its computer: only where a group can be made.
  part('bot-add-to-chat').classList.toggle('hidden', !canMakeGroup(bot));
  // An empty chat (#727): its jobs under the message box, which stands in the middle (style.css). A tap runs one now.
  drawJobChips(part('job-chips'), startableJobs(bot), (jobId) => runJobNow(bot.id, jobId));

  // Re-render the thread only when something changed, so live bits and scroll survive refreshes. A step of a running
  // run is no change: its step line grows in place (drawBlockLines).
  const waiting = state.inbox[bot.id] || [];
  const watching = state.watches[bot.id] || [];
  const sig = runs.map((r) => `${r.id}:${r.status}${r.goTo ? `:go-${r.goTo.state}` : ''}${r.status === 'running' ? `:${sentTo(r).length}` : ''}`).join('|') + `|notes:${waiting.map((n) => n.at).join(',')}|${mentionSig()}|new:${newFirst ?? ''}|asks:${asksOpen(bot.asks).join(',')}|watches:${watching.map((w) => `${w.id}:${w.state}:${w.error || ''}`).join(',')}`;
  const thread = part('chat-thread');
  holdChatEnd(thread, () => botFigure(bot.color, 'idle', '', bot.outfit, bot.id));
  if (root.dataset.sig !== sig) {
    const atBottom = !root.dataset.sig || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
    root.dataset.sig = sig;
    redrawChat(thread, atBottom, () => { thread.innerHTML = botThreadHTML(bot, runs, newFirst) + waitingNotesHTML(bot.id, waiting) + watchesHTML(bot.id, watching); });
    if (!docked) scrollToNew(thread);
    $$('[data-expand]', thread).forEach((el) => (el.onclick = (e) => { if (!e.target.closest('a') && getSelection().isCollapsed) el.firstElementChild.classList.toggle('clamp'); })); // a click that ends a selection (to quote it) folds nothing
    $$('[data-details]', thread).forEach((el) => (el.onclick = () => openRun(el.dataset.details)));
    if (typeof ProjectUpdate === 'object') ProjectUpdate.wire(thread);
    // A block's step line opens and closes, and stays so; Stop in a running block's footer ends that run.
    $$('details.run-steps', thread).forEach(keepStepsOpen);
    $$('details.run-steps.now', thread).forEach((el) => { const r = runs.find((x) => x.id === el.dataset.steps); if (r) el.dataset.sig = stepsSig(r); });
    $$('[data-reply-run]', thread).forEach((el) => (el.onclick = () => pickReply(bot.id, el.dataset.replyRun, root)));
    $$('[data-answer-of]', thread).forEach((el) => (el.onclick = () => showAnswered(thread, el.dataset.answerOf)));
    $$('[data-stop-run]', thread).forEach((el) => (el.onclick = () => { el.disabled = true; stopRun(el.dataset.stopRun); }));
    $$('[data-retry-run]', thread).forEach((el) => (el.onclick = () => retryRun(el)));
    $$('[data-fix-run]', thread).forEach((el) => (el.onclick = () => { const r = runs.find((x) => x.id === el.dataset.fixRun); if (r) askChiefToFix(bot, r); }));
    foldLongReplies(thread);
    $$('[data-run-notes]', thread).forEach((el) => (el.onclick = () => runNotes(el.dataset.runNotes, el)));
    $$('[data-stop-watch]', thread).forEach((el) => (el.onclick = () => stopWatch(el.dataset.bot, el.dataset.stopWatch, el)));
    // An answer names the reply it answers: with two questions open, it ends that one alone (#1380).
    wireChoices(thread, (t, key, of) => MessageBox.sendFrom($('form.composer', root), () => runBot(bot.id, t, [], key, null, of)));
    $$('[data-screen-open]', thread).forEach((el) => (el.onclick = () => openScreen(el.dataset.screenOpen)));
    // What it learned: a job opens its jobs, a change to its task, rules or skills its settings. A note opens nothing.
    $$('[data-learned]', thread).forEach((el) => (el.onclick = () => openLearned(el, bot.id)));
    // A skill's chip at the start of the owner's message opens it in the settings too; "/btw" is no skill.
    $$('.cmd', thread).forEach((el) => {
      const name = el.textContent.slice(1).toLowerCase();
      if (name === 'btw') return;
      el.classList.add('opens');
      el.onclick = (e) => { e.stopPropagation(); state.openSkill = { bot: bot.id, name }; setView('botsettings', bot.id); };
    });
    followBotRuns(runs.filter((r) => r.status === 'running'), root);
    if (!docked) markSearch(); // what you searched for, marked in the chat
  }
  // From a search match or a question in Needs you: that run, also in a chat that is drawn already (older runs than
  // the chat shows open on their own).
  if (!docked && state.jump?.runId && state.jump.bot?.id === bot.id) {
    const jump = state.jump, id = jump.runId;
    const row = $(`[data-details="${CSS.escape(id)}"]`, thread)?.closest('.bubble-row');
    // Between bots it's folded: open it (and the message that started it) so the match shows, and keep it open.
    state.keepOpen = id;
    [row, row?.previousElementSibling].forEach((el) => el && $$('details.notes-fold', el).forEach((d) => { d.open = true; }));
    if (!row && jump.boardQuestion && boardQuestionRun?.id !== id) readBoardQuestion(jump);
    else if (!jumpTo(row) && !jump.boardQuestion) openRun(id);
  }
  // A reply that is new in the open chat arrives (a reply arrives): the reply side of its run's row, with its
  // quick answers. What started the run stands still.
  for (const id of repliesArrive(docked ? (root._arrivals ||= arrivalsKeeper()) : arrivals.bot, thread, `bot:${bot.id}`, botReplyIds(runs))) arrive($(`[data-details="${CSS.escape(id)}"]`, thread)?.closest('.bubble-row'));
  // The large head of an empty chat follows the bot's state, colour and hat, like the one in the header.
  const big = $('.chat-empty .avatar', thread);
  if (big && thread.dataset.look !== look) big.outerHTML = botFigure(bot.color, bot.state, 'lg', bot.outfit, bot.id);
  thread.dataset.look = look;
  updateChatNeeds(thread, bot.id);
  if (!docked) updatePip(bot, bot.computer === 'linux' ? runs.find((r) => r.status === 'running' && r.computer) : null); // a machine on boat.dev has no live screen beside its runs
  setSendBusy($('form.composer', root), false);
  globalThis.drawBotPlan?.(bot, runs, root);
  placeStatusLines();
}
// The chat of a bot drawn on the page: the open view's.
const botChats = (botId) => [$('#view-bot')].filter((el) => el?.dataset.bot === botId);
// A bot's chat drawn again: the open view's when it shows the bot.
function redrawBotChat(botId) {
  if (state.view === 'bot' && state.botId === botId) renderBotChat();
}

// Rejects when the task did not go, with nothing added to the chat (message-box.js). key: as sendToChief's.
// From Send until botdot answers the task stands in the chat as the page's own bubble (sentAtOnce), with "Working"
// under it. The answer is drawn at once, from the answer itself (tookRun): the lists are read again after it, not
// before. A task botdot had already (again) answers the run it has, which the chat holds once.
// To a working bot the answer is a run that waits (`status: "queued"`): it is no run yet, so nothing is followed
// or opened for its id. It is drawn among the bot's `queued`, as every waiting message is.
async function runBot(botId, text, attachments = [], key = messageKey(), replyTo = null, answers = null) { return runBotAbout(botId, text, attachments, key, replyTo, answers, null); }
// The message box's send: the same, with the board tile the owner pointed at (board-edit.js), if any.
async function runBotAbout(botId, text, attachments, key, replyTo, answers, card, voice = false, unsaid = '') {
  const at = `bot:${botId}`;
  sentAtOnce(at, { key, text, attachments, card, replyTo });
  showSent(botThread(botId));
  let took;
  try {
    took = await api(`/bots/${botId}/run`, { method: 'POST', body: { prompt: text || undefined, attachments, key, ...(replyTo ? { replyTo } : {}), ...(answers ? { answers } : {}), ...(card ? { card: card.card, project: card.project } : {}), ...(card?.work ? { workLabel: card.label } : {}), ...(voice ? { voice: true, ...(unsaid ? { unsaid } : {}) } : {}) } });
  } catch (e) {
    sentOver(at, key, false); // it did not go: nothing of it stays in the chat
    placeStatusLines();
    throw e;
  }
  // The task went. Nothing from here on may reject: the caller would put a sent message back into the box.
  globalThis.BoardEdit?.sent(card); // the chip and the ring of the tile it was about are done
  try {
    if (replyTo && replyingTo.get(botId)?.runId === replyTo) { replyingTo.delete(botId); drawReplyChip(botId); }
    sentOver(at, key);
    tookRun(botId, took, text, attachments);
    if (state.view === 'bot' && state.botId === botId) renderBotChat(); else placeStatusLines();
    const thread = botThread(botId);
    if (thread) thread.scrollTop = thread.scrollHeight;
  } catch (e) { console.error(e); }
  refresh(); // the bots, the list and the rest follow: never rejects, and nothing waits for it
  return took;
}
// What the owner said in a voice conversation (voice.js), sent as their message and marked as spoken (docs/api.md, `voice`);
// `unsaid`: what the voice had not said when their words cut it off, which botdot tells the bot (docs/api.md, `unsaid`).
globalThis.sendVoiceMessage = (botId, text, unsaid = '') => runBotAbout(botId, text, [], messageKey(), null, null, null, true, unsaid);
// botdot's answer to a task, into what the page holds: the run it started, on top of the runs, or the message
// among those that wait for the bot, last. One the page holds already stays as it is: the feed brought it, maybe
// further on than this answer, or the same task was sent again and botdot took it once.
function tookRun(botId, run, text, attachments) {
  if (!run || typeof run.id !== 'string' || !run.id || state.runs.some((r) => r.id === run.id)) return;
  if (run.status !== 'queued') { state.runs = [run, ...state.runs]; return; }
  const at = `bot:${botId}`;
  if (queuedIn(at).some((q) => q.id === run.id)) return;
  setQueued(at, [...queuedIn(at), { id: run.id, text: String(text || '').trim(), attachments: Array.isArray(run.attachments) ? run.attachments : attachments, at: run.queuedAt, ...(run.replyTo ? { replyTo: run.replyTo } : {}), ...(run.card ? { card: run.card } : {}) }]);
}

// The thread a bot's message goes to: the open view's.
const botThread = () => $('#bot-thread');

// Every run of the bot that is going, each followed once by its id (a message to a busy bot starts beside the run
// that is going, ADR 062), with its draft and files in its own row: a chat drawn again keeps the streams of runs still
// going, opens one for a run new to it and closes those of runs that ended. The open view's streams are the state's; a
// chat in the dock keeps its own.
function followBotRuns(running, root = $('#view-bot')) {
  const streams = root?.id === 'view-bot' ? state.botStreams : (root._streams ||= []);
  const going = new Set(running.map((r) => r.id));
  for (const s of streams.filter((x) => !going.has(x.runId))) { s.close(); streams.splice(streams.indexOf(s), 1); }
  running.forEach((run) => { if (!streams.some((x) => x.runId === run.id)) followBotRun(run, root, streams); });
}
// The run of a bot's chat the owner picked Reply on (#627), by bot: { runId, text }, until it is sent or ✕.
const replyingTo = new Map();
// Reply on a block: the box shows the picked reply, falling back to the first request, and the box takes the words.
function pickReply(botId, runId, root = $('#view-bot')) {
  globalThis.BoardEdit?.clearWork(botId);
  const runs = state.runs.filter((r) => r.botId === botId);
  const target = runs.find((r) => r.id === runId);
  let first = target;
  for (let i = 0; first?.replyTo && i < 50; i++) first = runs.find((r) => r.id === first.replyTo) || first;
  replyingTo.set(botId, { runId, text: target?.result || firstLine(first?.prompt) || tr('this task') });
  drawReplyChip(botId);
  $('textarea', root)?.focus();
}
// In each chat of the bot on the page: the chat on screen that is another bot's keeps its own chip.
function drawReplyChip(botId) {
  for (const chat of botChats(botId)) {
    const chip = $('.reply-chip', chat);
    if (!chip) continue;
    const to = replyingTo.get(botId);
    chip.classList.toggle('hidden', !to);
    chip.closest('form').dataset.reply = to?.runId || '';
    chip.innerHTML = to ? Quote.preview(botById(botId)?.name || tr('Reply'), to.text, tr("Don't reply to it")) : '';
    if (to) $('.ref-remove', chip).onclick = () => { replyingTo.delete(botId); drawReplyChip(botId); $('textarea', chat)?.focus(); };
  }
}

// A bot's running run as it happens: a file it attaches shows at once, its line goes to the status line as the
// server says it (its steps are not put in words here), its reply draft into its row, then refresh when it ends.
// root: the chat it is drawn in (the open view's, or one in the dock); streams: that chat's.
function followBotRun(run, root = $('#view-bot'), streams = state.botStreams) {
  if (!run) return;
  if (typeof Voice === 'object') Voice.started(run); // a voice conversation times its turns from it (voice.js)
  const thread = () => $('.chat-thread', root);
  const es = watchRun(run.id, () => { const at = streams.indexOf(es); if (at !== -1) streams.splice(at, 1); replyDrafts.end(run.id); refresh(); if (typeof Voice === 'object') Voice.ended(run); }, (file) => {
    // On the run as the page holds it, so a chat drawn again keeps it; once (the stream replays).
    const held = state.runs.find((r) => r.id === run.id);
    if (held && !(held.files || []).some((f) => fileHref(f) === fileHref(file))) held.files = [...(held.files || []), file];
    const live = $(`[data-live="${CSS.escape(run.id)}"]`, root);
    if (!live || $(`a[href="${CSS.escape(fileHref(file))}"]`, live)) return; // shown already (the stream replays)
    const list = $('.bubble-files', live);
    const html = botFilesHTML([file]);
    if (list) list.insertAdjacentHTML('beforeend', html.replace(/^<div class="bubble-files">|<\/div>$/g, ''));
    else live.insertAdjacentHTML('beforeend', html);
    const t = thread();
    if (t && t.scrollHeight - t.scrollTop - t.clientHeight < 200) t.scrollTop = t.scrollHeight;
  }, (line, spoken) => { if (openingLines.say(`bot:${run.botId}`, line, run.id)) { renderContacts(); placeStatusLines(); } if (typeof Voice === 'object') Voice.line(run, line, spoken); },
  (text) => { replyDrafts.say(run.id, text, () => [$(`[data-live="${CSS.escape(run.id)}"]`, root), thread()]); if (typeof Voice === 'object') Voice.draft(run, text); },
  (plan) => {
    const held = state.runs.find((r) => r.id === run.id);
    if (held) { if (plan) held.plan = plan; else delete held.plan; }
    redrawBotChat(run.botId);
  });
  streams.push(es);
}

// Follow a running run, in the stream's simple form (docs/api.md, ?simple): what already happened is replayed first,
// then the run's lines, draft and plan as they read now. onEnd() when the run finishes; onFile(file) for a file it
// attached; onLine(text, spoken) with its line, each time the server says one: its working line, or its opening line from a
// server without the working line; `spoken` is how a voice says it, when the line is one of the server's fixed phrases. Its steps are not read: the words for what a run is doing are the server's.
// onDraft(text) with its reply draft, from a server that has drafts ('' for none). onPlan(plan) with its plan each
// time it changes (null when it was cleared; plan.js).
// A stream that drops while the run still runs comes back (EventSource retries by itself; one the browser gave up on
// is opened again, 2 s later and longer each time): the replay brings back its draft, files and plan. One whose run
// ended is closed: the feed says the rest. The handle: { runId, close() }.
function watchRun(runId, onEnd, onFile, onLine, onDraft, onPlan) {
  let es = null, timer = null, wait = 2000, over = false;
  const going = () => (state.runs || []).some((r) => r.id === runId && r.status === 'running');
  const close = () => { over = true; if (timer) clearTimeout(timer); es?.close(); };
  const open = () => {
    es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream?simple`);
    es.onopen = () => { wait = 2000; };
    es.onmessage = (msg) => {
      let ev = null;
      try { ev = JSON.parse(msg.data); } catch { return; }
      if (ev.type === 'file') onFile?.(ev.file); // a file it attached: shown at once
      if (OpeningLine.says(ev.type, state.features)) onLine?.(ev.text, ev.spoken);
      if (ev.type === 'reply_draft' && showsDrafts()) onDraft?.(String(ev.text ?? ''));
      if (ev.type === 'plan') onPlan?.(ev.plan || null);
      if (ev.type === 'end') { close(); onEnd?.(); }
    };
    es.onerror = () => {
      if (over) return;
      if (!going()) { close(); return; }
      if (es.readyState === 2) { timer = setTimeout(() => { if (over) return; if (going()) open(); else close(); }, wait); wait = Math.min(wait * 2, 30000); } // EventSource.CLOSED
    };
  };
  open();
  return { runId, close };
}

// ---------- live screen preview (top right of a bot's chat, while it uses its computer) ----------

const pip = { runId: null, control: false, large: false };
const pipHidden = () => { try { return localStorage.getItem('botdot.pip.hidden') === '1'; } catch { return false; } };
const setPipHidden = (v) => { try { v ? localStorage.setItem('botdot.pip.hidden', '1') : localStorage.removeItem('botdot.pip.hidden'); } catch { /* private mode */ } };

function updatePip(bot, run) {
  const el = $('#bot-pip');
  if (!el) return;
  if (!run) { el.classList.add('hidden'); el.innerHTML = ''; pip.runId = null; pip.control = false; return; }
  const ready = state.computers?.[bot.id] === 'running';
  const key = `${run.id}:${pip.control}:${pipHidden()}:${pip.large}:${ready}`;
  if (el.dataset.key === key) return; // keep the stream running across refreshes
  el.dataset.key = key;
  pip.runId = run.id;
  el.classList.remove('hidden');
  el.classList.toggle('large', pip.large && !pipHidden());
  el.classList.toggle('in-control', pip.control);
  if (pipHidden()) {
    el.classList.add('collapsed');
    el.innerHTML = `<button class="pip-show" data-pip="show" title="${tr("Show {name}'s screen", { name: esc(bot.name) })}">${ICON.screen} ${tr('Screen')} <span class="pill accent pulse">${tr('live')}</span></button>`;
  } else {
    el.classList.remove('collapsed');
    el.innerHTML = `
      <div class="pip-bar">
        <span class="pill ${pip.control ? 'warn' : 'accent pulse'}">${pip.control ? tr('you control it') : tr('live')}</span>
        <span class="grow pip-title">${tr("{name}'s screen", { name: esc(bot.name) })}</span>
        <button class="icon-btn sm" data-pip="control" title="${pip.control ? tr('Give control back (just watch)') : tr('Take control: use its mouse and keyboard')}">${pip.control ? '👁' : '🖱'}</button>
        <button class="icon-btn sm" data-pip="size" title="${pip.large ? tr('Make it smaller') : tr('Make it bigger')}">${pip.large ? '⤡' : '⤢'}</button>
        <button class="icon-btn sm" data-pip="open" title="${tr('Open in a window, with full screen')}">⧉</button>
        <button class="icon-btn sm" data-pip="hide" title="${tr('Hide')}">✕</button>
      </div>
      ${ready ? `<iframe src="${screenUrl(bot.id, pip.control)}" title="${tr("{name}'s screen", { name: esc(bot.name) })}"></iframe>` : `<div class="pip-wait">🖥 ${tr('Starting its computer…')}</div>`}`;
  }
  $$('[data-pip]', el).forEach((b) => (b.onclick = () => {
    const a = b.dataset.pip;
    if (a === 'show') setPipHidden(false);
    if (a === 'hide') setPipHidden(true);
    if (a === 'size') pip.large = !pip.large;
    if (a === 'control') pip.control = !pip.control; // no question: the same button gives control back
    if (a === 'open') return openScreen(bot.id);
    updatePip(bot, run);
  }));
}
