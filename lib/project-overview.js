// A read-only project snapshot (ADR 236): recorded bot activity, never an inferred progress score.
const { membersOf } = require('./company');
const { silent } = require('./reporting'); // a run of a job the owner asked to hear nothing about (ADR 378)
const text = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 600);
// An entry's Markdown as the bot wrote it, with its lines, so the apps draw it as the chat does: at most 600
// characters and an ending …, cut at a space and never inside a [link](address), a code block, a `code` or a **bold**.
function snippet(s) {
  let t = String(s || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length <= 600) return t;
  t = t.slice(0, 600);
  const space = t.search(/\s\S*$/);
  if (space > 0) t = t.slice(0, space);
  const whole = t;
  const link = t.search(/\[[^\]\n]*(?:\]\([^)\s]*)?$/);
  if (link >= 0) t = t.slice(0, link);
  const fences = [...t.matchAll(/^\s*```/gm)];
  if (fences.length % 2) t = t.slice(0, fences.at(-1).index);
  // A mark left open would show as text: the cut goes before it.
  for (const mark of [/`/g, /\*\*/g]) {
    const outside = t.replace(/^\s*```[\s\S]*?^\s*```.*$/gm, (f) => f.replace(/[^\n]/g, ' ')); // code blocks hold no marks
    const found = [...outside.matchAll(mark)];
    if (found.length % 2) t = t.slice(0, found.at(-1).index);
  }
  if (t.trim()) return `${t.trimEnd()}…`;
  // It opens with what does not fit (a long log in a code block): its whole lines, with the code block closed.
  const open = [...whole.matchAll(/^\s*```/gm)].length % 2;
  const lines = open && whole.includes('\n') ? whole.slice(0, whole.lastIndexOf('\n')) : whole;
  return open ? `${lines.trimEnd()}…\n\`\`\`` : `${lines.trimEnd()}…`;
}
// The board cards that ask the owner something, each as one asks row of Needs you (#1885, ADR 245/252): a card in `asking`
// whose next question waits (its questions made, fewer answers than questions). The row is the card's: `id` is `card:<id>`
// and `cardId` the card, which the owner answers on its tile (POST /api/company/cards/:id/answer, theirs alone, ADR 123);
// `text` is the question, `choices` its likely answers and `at` when the questions came.
function asksOf(cards = []) {
  const out = [];
  for (const k of cards) {
    const q = k?.state === 'asking' && Array.isArray(k.questions) ? k.questions[(k.answers || []).length] : null;
    if (!q) continue;
    out.push({ id: `card:${k.id}`, cardId: k.id, name: text(k.title || k.ask), state: 'asks', text: snippet(q.q), choices: q.choices || [], at: k.askedAt || k.at || '' });
  }
  return out;
}
const replyText = (r) => snippet(r.result || r.text) || text((r.files || []).map((f) => f.name || f.file || '').filter(Boolean).join(', '));
const time = (x) => x.endedAt || x.startedAt || x.at || '';
const newest = (a, b) => time(b).localeCompare(time(a));

function overview(c, { bots = [], runs = [], groups = [], asks = new Map(), cards = [], line = () => '', chief = null, now = new Date().toISOString() } = {}) {
  const ids = new Set([...membersOf(c), ...(c.lead ? [c.lead] : [])]);
  const teamIds = new Set((c.teams || []).map((t) => t.id));
  const chats = new Set(groups.filter((g) => teamIds.has(g.team)).map((g) => g.id));
  const names = new Map(bots.map((b) => [b.id, b.name]));
  const relevant = [...new Map(runs.map((r) => [r.id, r])).values()].filter((r) => ids.has(r.botId) && names.has(r.botId) && !r.passed && r.kind !== 'project-update' && (!r.groupId || chats.has(r.groupId))).sort(newest);
  const entry = (r, state, value) => ({ id: r.id, botId: r.botId, ...(r.groupId ? { groupId: r.groupId } : {}), name: names.get(r.botId), state, text: snippet(value), at: time(r) });
  const work = relevant.filter((r) => r.status === 'running').map((r) => entry(r, 'working', line(r.id)));
  const runFailed = [];
  const seen = new Set();
  const stands = new Map(bots.map((b) => [b.id, Array.isArray(b.jobs) ? new Set(b.jobs.map((j) => j.id)) : null]));
  for (const r of relevant) {
    // A failure stands until a later run of the same job (or, without a job, of the same chat) succeeds: the newest run of each
    // that ended either way decides, and a run that is stopped, running or queued decides nothing, so it neither clears the
    // failure nor is one. An unrelated reply of the same bot decides nothing either (ADR 236). A repeating job that is gone has
    // no failure left; a one-time job is always gone once it ran (it is removed as it starts), so its failure stands.
    const key = r.jobId ? `job:${r.botId}:${r.jobId}` : `chat:${r.groupId || ''}:${r.botId}`;
    if (seen.has(key)) continue;
    if (r.status === 'success') { seen.add(key); continue; }
    if (!['error', 'failed', 'timeout', 'interrupted'].includes(r.status)) continue;
    seen.add(key);
    if (silent(r)) continue; // the owner asked to hear nothing of this job (ADR 378), so its older failure goes too
    if (r.jobId && !r.oneTime && !r.once && stands.get(r.botId) && !stands.get(r.botId).has(r.jobId)) continue;
    runFailed.push(entry(r, 'failed', r.problem || r.error || r.jobName || r.prompt));
  }
  // A goal whose source failed to read stands here too, so the board and the update (project-updates.js) say the same.
  const sources = (c.objectives || []).filter((o) => o.source?.failed).map((o) => ({ id: `goal:${o.id}`, objectiveId: o.id, name: o.name, state: 'failed', kind: 'source', text: snippet(o.source.failed), at: o.source.triedAt || '' }));
  const asking = [];
  for (const [id, q] of asks) if (ids.has(id) && names.has(id)) asking.push({ id: q.runId, botId: id, name: names.get(id), state: 'asks', text: snippet(q.text), at: q.at });
  for (const g of groups) if (chats.has(g.id) && g.asks) asking.push({ id: g.asks.runId, groupId: g.id, botId: g.asks.botId, name: g.asks.botName || g.name || '', state: 'asks', text: snippet(g.asks.text), at: g.asks.at });
  asking.push(...asksOf(cards));
  const replies = relevant.filter((r) => r.status === 'success' && !r.error && r.notificationAudience !== 'internal' && !['quiet', 'held'].includes(r.reporting) && replyText(r)).map((r) => entry(r, 'reply', replyText(r)));
  // An open item someone says they are doing is "working" (ADR 286: recorded, never inferred), with its note beside it, and is not
  // "planned" as well; the rest of the open items are "planned". Its `kind` is "todo": its `id` is the item's, not a run's.
  const open = (c.todos || []).filter((t) => !t.done);
  // Whose row it is: whoever is doing it (`doing.by`), not whom it is for: a bot's own head and chat, the Chief's chat for the Chief,
  // and for a bot that is gone (or an item whose doer says nothing) the item's own bot, else the owner's.
  const doer = (todo) => {
    const by = todo.doing.by;
    if (by === 'chief') return chief?.chatId ? { chatId: chief.chatId, name: chief.name || '' } : { name: chief?.name || '' };
    if (names.has(by)) return { botId: by, name: names.get(by) };
    return todo.bot ? { botId: todo.bot, name: names.get(todo.bot) || '' } : { name: '' };
  };
  for (const todo of open.filter((t) => t.doing)) work.push({ id: todo.id, kind: 'todo', ...doer(todo), state: 'working', text: snippet(todo.text), ...(todo.note ? { note: text(todo.note) } : {}), at: todo.doing.since });
  for (const todo of open.filter((t) => !t.doing)) work.push({ id: todo.id, ...(todo.bot ? { botId: todo.bot } : {}), name: names.get(todo.bot) || '', state: 'planned', text: snippet(todo.text), at: todo.due || todo.at || '' });
  const chiefFailed = [];
  if (chief?.chatId) {
    const base = { chatId: chief.chatId, name: chief.name, state: 'reply' };
    const messages = (chief.messages || []).filter((m) => m.role === 'chief' && !m.projectUpdate);
    const last = (chief.messages || []).filter((m) => !m.projectUpdate).at(-1);
    // The message's place in the whole chat (`index`, as the chat's own `offset` counts), for an app to go to it.
    const place = (i) => (chief.indexes ? chief.indexes[i] : i);
    if (chief.busy) work.unshift({ ...base, id: 'chief', state: 'working', text: snippet(chief.line), at: now });
    else if (last?.role === 'chief' && !last.pending && (last.questions?.length || last.choices?.length)) asking.unshift({ ...base, id: 'chief', state: 'asks', index: place(chief.messages.lastIndexOf(last)), text: snippet(require('./choices').line(last)), at: time(last) });
    else if (last?.role === 'chief' && last.error) chiefFailed.push({ ...base, id: 'chief', state: 'failed', text: snippet(last.error === true ? last.text : last.error), at: time(last) });
    messages.forEach((m, i) => { if (!m.pending && !m.error && !m.notice && replyText(m)) replies.push({ ...base, id: `chief-${i}`, text: replyText(m), at: time(m) }); });
  }
  // The failed rows are cut to 20, as the update cuts them (project-updates.js), so both count the same; the order is what must
  // not be lost first: the Chief's own failure, then a goal whose source failed, then the runs, and a run failure never pushes
  // a failed source or a waiting question out (ADR 252). The questions have no cut here.
  const blockers = [...[...chiefFailed, ...sources, ...runFailed].slice(0, 20), ...asking];
  return { projectId: c.id, at: now, work: work.slice(0, 20), blockers, replies: replies.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5) };
}
module.exports = { overview, snippet, asksOf };
