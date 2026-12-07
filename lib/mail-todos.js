// A to-do or a reminder from a mail, as a prepared action (ADR 317, #1943): a plain look that read a mail of the owner's may
// end its message with one block naming a thing the mail asks of the owner:
//   [[todo]]
//   Text: send the signed contract
//   Day: 2026-12-11            (only when the mail names a day)
//   Project: Qwotz             (only when the mail is about one of the owner's projects)
//   App: Todoist               (only with both Todoist and Google Tasks connected, and the owner's notes naming one)
//   Mail: the mail's id, as the app returned it
//   [[/todo]]
// With a project the card adds a to-do to that project; without one it puts the to-do in the owner's own list in Todoist or
// Google Tasks when one is connected (ADR 321, #1958; with both, the one the block names: App: Todoist), and otherwise sets a
// reminder for that day in the Chief's chat.
// The to-do's words, its day and its project are the block's, and the card shows them all: the owner's tap is the OK for
// exactly that. The mail the card names (sender, subject, web address) is not the block's: it is what the app returned.
// The look reads through a session of its own (ADR 070): every Gmail or Outlook read it makes notes the mails in the
// answer here under that session's token (`note`), and `take` gives them back when the look ends. A mail the look's own
// read did not return is refused, as is a project that is not one of the owner's running ones.
const { outlookTime } = require('./app-signals');
const { tr, info } = require('./i18n');

const NAMES = { gmail: 'Gmail', outlook: 'Outlook' };
// The owner's own to-do lists a card may write to (ADR 321): a personal list, never a shared project, and nobody is assigned. Jira,
// Linear, Asana and ClickUp are left out on purpose: a task made there shows up for a team.
const LISTS = { todoist: 'Todoist', googletasks: 'Google Tasks' };
const GOOGLE_ID = /^[\w-]{1,100}$/;
const OUTLOOK_ID = /^[\w=+/.-]{1,300}$/;
const MAX_HANDED = 100; // what one look is handed
const TEXT_MAX = 300; // a to-do's words (lib/company.js)
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REMINDER_HOUR = '09:00:00'; // a reminder for a day goes off at nine in the owner's time zone...
const REMINDER_SOON_MS = 5 * 60e3; // ...or five minutes after the tap, when that has passed already

// What the owner sees comes from mail anyone may have written, and from a model that read it: one line, without the
// characters that reorder or hide what is shown, cut. It is drawn as text by the apps (ADR 004), so nothing is made inert here.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g;
const plain = (text, max) => {
  const t = String(text ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : t;
};
// "Anna Kowalska <anna@example.com>" -> "Anna Kowalska"; an address alone stays as it is.
const senderOf = (s) => { const t = String(s || '').trim(); const m = t.match(/^"?([^"<]+?)"?\s*<[^>]+>$/); return m ? m[1].trim() : t; };

// The web address of an Outlook message as the app gave it: only an https address on one of Microsoft's own hosts.
const OUTLOOK_HOST = /(^|\.)(office365\.com|office\.com|outlook\.com|live\.com|microsoft\.com)$/i;
function outlookLink(v) {
  try {
    const u = new URL(String(v || ''));
    return u.protocol === 'https:' && !u.username && !u.password && OUTLOOK_HOST.test(u.hostname) && u.href.length <= 500 ? u.href : null;
  } catch { return null; }
}

// The messages a mail read's answer holds, whichever action it came from: a list under `messages` or `value`, at the top or
// inside `response_data` or `data`, or one message.
function messagesIn(data) {
  const out = [];
  const layers = [data, data?.response_data, data?.data].filter((d) => d && typeof d === 'object');
  for (const d of layers) for (const key of ['messages', 'value']) if (Array.isArray(d[key])) out.push(...d[key]);
  if (!out.length) for (const d of layers) if (!Array.isArray(d) && (typeof d.messageId === 'string' || typeof d.subject === 'string')) { out.push(d); break; }
  return out.filter((m) => m && typeof m === 'object');
}

// A Gmail message as Composio gives it: { messageId, threadId, sender, subject }. Its web address is built from the id.
function gmailMail(m) {
  const id = String(m.messageId || m.id || '');
  if (!GOOGLE_ID.test(id) || typeof m.subject !== 'string' && typeof m.preview?.subject !== 'string') return null;
  return { app: 'gmail', id, from: plain(senderOf(m.sender || m.from), 80), subject: plain(m.subject ?? m.preview?.subject, 150), url: `https://mail.google.com/mail/u/0/#all/${id}` };
}
// The same for an Outlook message (Microsoft Graph): { id, subject, from: { emailAddress: { name, address } }, webLink }. An event
// (it has a start) is no mail.
function outlookMail(m) {
  const id = String(m.id || '');
  if (!OUTLOOK_ID.test(id) || typeof m.subject !== 'string' || m.start || !(m.from || m.sender || m.receivedDateTime)) return null;
  const from = (m.from || m.sender)?.emailAddress || {};
  return { app: 'outlook', id, from: plain(from.name || from.address || '', 80), subject: plain(m.subject, 150), url: outlookLink(m.webLink) };
}

// The mails a read answered with, as { app, id, from, subject, url }.
function mailsOf(app, data) {
  const make = app === 'gmail' ? gmailMail : app === 'outlook' ? outlookMail : null;
  return make ? messagesIn(data).map(make).filter(Boolean) : [];
}

// ---------- what a look was handed ----------

const handed = new Map(); // a look's session token → Map of `${app}:${id}` → its mail

// Note what a read of the look's session answered with.
function note(token, app, data) {
  if (typeof token !== 'string' || !(app in NAMES)) return;
  const found = mailsOf(app, data);
  if (!found.length) return;
  const mine = handed.get(token) || handed.set(token, new Map()).get(token);
  for (const mail of found) if (mine.size < MAX_HANDED || mine.has(`${mail.app}:${mail.id}`)) mine.set(`${mail.app}:${mail.id}`, mail);
}
// The mails noted for a session, which are forgotten: the list, or none.
function take(token) {
  const mine = handed.get(token);
  handed.delete(token);
  return mine ? [...mine.values()] : [];
}

// ---------- the block ----------

// The list a name names ("Todoist", "Google Tasks", "google-tasks"), as its slug; null for any other word.
const listNamed = (name) => { const k = String(name ?? '').toLowerCase().replace(/[^a-z]/g, ''); return Object.hasOwn(LISTS, k) ? k : null; };

const BLOCK = /^[ \t]*\[\[\s*todo\s*\]\][ \t]*\n([\s\S]*?)\n?[ \t]*\[\[\s*\/\s*todo\s*\]\][ \t]*$/gim;
function parseBlock(inner) {
  const head = {};
  for (const line of inner.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^\s*(text|day|project|app|mail)\s*:\s*(.*)$/i);
    if (m) head[m[1].toLowerCase()] = m[2].trim();
  }
  const text = plain(head.text, TEXT_MAX);
  const day = head.day || null;
  if (!text || !OUTLOOK_ID.test(head.mail || '') || (day && !DAY.test(day))) return null;
  return { text, day, project: plain(head.project, 120) || null, app: listNamed(head.app), mail: head.mail };
}
// { text, todo }: the message without its blocks (every one goes, whatever it holds), and the last one that names a text and a
// mail; null when none does.
function split(text) {
  if (typeof text !== 'string') return { text, todo: null };
  let todo = null;
  const rest = text.replace(BLOCK, (_, inner) => { todo = parseBlock(inner) || todo; return ''; });
  return todo === null && rest === text ? { text, todo: null } : { text: rest.replace(/\n{3,}/g, '\n\n').trim(), todo };
}

// ---------- where a to-do with no project goes ----------

// The owner's own lists a card may write to now, as slugs: an app of LISTS with exactly one working connection (a card that could not say
// which of two accounts it goes to puts the to-do nowhere: it is a reminder). connections: as lib/connectors.js lists them.
function listsOf(connections) {
  const works = (Array.isArray(connections) ? connections : []).filter((c) => c?.status === 'ACTIVE');
  return Object.keys(LISTS).filter((app) => works.filter((c) => c.toolkit === app).length === 1);
}
// The list a to-do with no project goes to, or null (a reminder): the only one connected; with both, the one the block names.
const listFor = (lists, named) => (lists.length === 1 ? lists[0] : lists.length > 1 && lists.includes(named) ? named : null);

// ---------- the card ----------

// The day `ms` is, in `zone`, as "2026-12-11".
function dayOf(ms, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const realDay = (day) => { const d = new Date(`${day}T12:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === day; };
// "Fri, 11 Dec", in the owner's language.
function dayWords(day, language) {
  return new Intl.DateTimeFormat(info(language).browser, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(Date.parse(`${day}T12:00:00Z`));
}

// When a reminder for `day` goes off, as ISO text: nine in the morning of that day in `zone`, or five minutes after `now` when
// that has passed; null when the day is over. now: ms.
function reminderAt(day, now, zone) {
  if (!DAY.test(String(day)) || !realDay(day) || day < dayOf(now, zone)) return null;
  const nine = outlookTime({ dateTime: `${day}T${REMINDER_HOUR}`, timeZone: zone });
  return Number.isFinite(nine) ? new Date(Math.max(nine, now + REMINDER_SOON_MS)).toISOString() : null;
}

// The card made of what a look's block names, or why there is none. block: { text, day, project, app, mail }; list: the mails the look
// was handed; project(name): the owner's running project that a name names, { id, name }, or null; now: ms; lists: the owner's lists
// a to-do may go to (listsOf). { contents, lines, via }
// on success: the contents the server keeps, the lines the card shows (the words, the day, where it goes, the mail it comes
// from and its web address) and `via` ("todo", "list" or "reminder"). { refused } otherwise: a mail the look was not handed (or one
// two apps share the id of), a project that is not one of the owner's running ones, a day that is not one or is over, or a
// reminder with no day (a to-do in the owner's list needs none).
function resolve(block, list, project, now = Date.now(), { language = 'en', zone = 'UTC', lists = [] } = {}) {
  if (!block?.text || !block.mail) return { refused: 'no words or no mail' };
  const found = (Array.isArray(list) ? list : []).filter((x) => x.id === block.mail);
  if (found.length !== 1) return { refused: found.length ? 'the id is in two apps' : 'the look was not handed that mail' };
  const mail = found[0];
  if (block.day && (!realDay(block.day) || block.day < dayOf(now, zone))) return { refused: 'the day is not a day or is over' };
  let where = null;
  let app = null;
  if (block.project) {
    where = project(block.project);
    if (!where) return { refused: 'the project is not one of the owner\'s running projects' };
  } else {
    app = listFor(lists, block.app);
    if (!app && !block.day) return { refused: 'a reminder needs a day' };
  }
  const via = where ? 'todo' : app ? 'list' : 'reminder';
  const from = mail.from || NAMES[mail.app];
  return {
    via,
    contents: { text: block.text, day: block.day, project: where ? { id: where.id, name: where.name } : null, ...(app ? { list: { app, name: LISTS[app] } } : {}), mail: { app: mail.app, id: mail.id, from: mail.from, subject: mail.subject, url: mail.url } },
    lines: [
      block.text,
      ...(block.day ? [via === 'reminder' ? tr(language, 'Remind me on {day}', { day: dayWords(block.day, language) }) : tr(language, 'Due {day}', { day: dayWords(block.day, language) })] : []),
      where ? tr(language, 'To-do in {project}', { project: where.name }) : app ? tr(language, 'To-do in your {app}', { app: LISTS[app] }) : tr(language, 'A reminder in this chat'),
      tr(language, 'From {name}: {subject}', { name: from, subject: mail.subject || tr(language, '(no subject)') }),
      ...(mail.url ? [mail.url] : []),
    ],
  };
}

// The look's rule: what it may prepare, and how. Joined to a plain look's prompt when it reads apps.
const RULE = `- A thing a mail you read in this look asks of the owner (the signed contract to send by Friday, the form to fill in) that nobody has done yet and that the owner would be sorry to forget. You may end the message with one block at the very end:\n[[todo]]\nText: the thing to do, in a few words, in that language\nDay: 2026-12-11\nProject: a name from "The owner's projects"\nApp: Todoist\nMail: the email's id, exactly as the app returned it\n[[/todo]]\nDay (year-month-day) only when the email names one. Project only when the email is about one of the owner's projects: the block then adds a to-do to that project; without a project it goes to the owner's own to-do list when "Where a to-do with no Project goes" below says so (App only when it says to name one), and otherwise it sets a reminder for the Day, so a block that becomes a reminder needs a Day. Text is the only thing of yours that goes into it: the card shows the sender, the subject and the link of the email as the app returned them. The owner sees the block as a card with Add and Not now: never quote it or ask whether to add it, and no [[choices: …]] in that message. Only an email you read yourself in this look, never a to-do of your own or from a web page. One block, and none in a message that has a draft or an invitation card. It is not counted in the words.`;

// What a standing order's Undo needs (ADR 322, ADR 321): the id of the task the step made, as the app's answer holds it, and the call that
// deletes that one task from the owner's own list: the one botdot made, which nobody else has.
function taskIdOf(answer) {
  for (const v of [answer?.id, answer?.task_id, answer?.response_data?.id, answer?.data?.id, answer?.task?.id, answer?.data?.task?.id]) if (typeof v === 'string' && /^[\w=.+/-]{1,1024}$/.test(v)) return v;
  return null;
}
function undoCall(app, id) {
  return app === 'todoist'
    ? { app, action: 'TODOIST_DELETE_TASK', args: { task_id: id } }
    : { app, action: 'GOOGLETASKS_DELETE_TASK', args: { tasklist_id: '@default', task_id: id } };
}

// What a plain look is told of where a to-do with no project goes (ADR 321), from `lists` (listsOf), as a line of its prompt; '' when
// it is told nothing more.
function listsNote(lists) {
  if (lists.length === 1) return `Where a to-do with no Project goes: the owner's own ${LISTS[lists[0]]}. The card says so, and its Add puts the task there. No App line, and no Day needed.`;
  if (lists.length > 1) return `Where a to-do with no Project goes: the owner has ${lists.map((a) => LISTS[a]).join(' and ')} connected, and the one their notes (Your own notes) name for their to-dos gets it: put its name in the block's App line, no Day needed. When the notes name none, write no App line: it becomes a reminder in this chat, so give a Day. Where the owner keeps their to-dos is a habit you may ask about when this look may ask a question (see below), once; never in the message that has this card.`;
  return '';
}

module.exports = { NAMES, LISTS, RULE, split, resolve, note, take, mailsOf, reminderAt, dayOf, dayWords, listsOf, listFor, listsNote, taskIdOf, undoCall };
