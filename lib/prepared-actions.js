// A prepared action (ADR 291, #1922): something finished that waits for the owner's tap, on a card with Send now and
// Not now. The server keeps the action with its exact contents; the card shows all of them, and the tap performs that
// action and nothing else, with no model between the tap and the action. The tap is the owner's OK (ADR 047) for what
// the card shows: a one-use permission for that one action, made here and used by that one call.
//
// A prepared action has a kind, a few lines its card shows, and the contents the server keeps. A kind is on the list
// below, which the server holds: a card of another kind is shown as text. The mail draft is the first kind: a draft of
// a reply a plain look wrote (ADR 074), or one the Chief wrote in a turn the owner started: no other turn's draft has one.
// The answer to an invitation is the second (ADR 308, lib/invitations.js): a plain look's card with Accept, Decline and Not now.
// A to-do or a reminder from a mail is the third (ADR 317, lib/mail-todos.js): a plain look's card with Add and Not now, which the
// server does itself, to a project's to-dos or as a reminder in the chat, with no connected app written to; or, when the owner has
// Todoist or Google Tasks connected, as a task in their own list there (ADR 321, #1958), the one write of this kind to an app.
// A block of time in the owner's calendar is the fourth (ADR 318, lib/time-blocks.js): a card with Block it and Not now.
// A kind that has no draft beside it draws its whole card from data the server hands out (`card`, below), so an app needs
// no code per kind.
// Every kind says whether it reaches anyone (`reachesNoOne`, ADR 322): a mail and the answer to an invitation do, and never stand.
// A kind that reaches no one may also say how it stands (`standing`, lib/standing-orders.js): with the owner's standing order the server
// takes its step itself in place of the card (`standing: true` on the message's prepared action) and the card says so, with Undo.
//
// A message holds `prepared: { id, kind, state, lines, from?, error?, at, told? }`; the contents are in prepared-actions.json,
// by `id`, never changed after the card was made. `from`: the label of the Gmail account the mail goes from (the account
// its draft came from, kept with the contents as { id, label }); the apps get it only while the app has two or more accounts:
//   ready     waits for the tap
//   sending   the server is performing it now
//   sent      done
//   failed    not done: nothing was sent; `error` says why, and the card can be tapped again
//   unknown   the result is not known: the send may have gone (a timeout, a lost connection, an error on the side of
//             Composio or Gmail, or botdot stopping while it was sending); `error` says so, and no tap sends it again,
//             for a second send could be a second mail: the owner looks in Sent mail, and asks the Chief for it again
//   undone    a step botdot took by itself under a standing order, which the owner then took back with Undo (ADR 322)
// (An invitation's card says `answered` ("accepted" or "declined") once it is `sent`, and `proposed`: the answer the look proposed.
// A to-do's card says `via`: "todo" (added to a project), "list" (added to the owner's Todoist or Google Tasks) or "reminder".)
//   declined  the owner tapped Not now on the route: nothing was done, and the card is put away (Not now typed by an
//             app without the route only keeps the draft, as before: the state stays, and Send now still answers)
//   handed    an app without the tap's route sent its words as a message, so the Chief does it (ADR 074's way)
// `told`: whether the Chief has been told how it ended (its next turn in that chat does).
const crypto = require('node:crypto');
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');
const { tr } = require('./i18n');
const invitations = require('./invitations');
const mailTodos = require('./mail-todos');
const timeBlocks = require('./time-blocks');

const KEEP_MS = 90 * 24 * 3600e3; // the contents of an action nobody tapped go with its chat, or after 90 days
const MAX_RECIPIENTS = 10;
const MAX_FILES = 1; // Gmail's send action takes one file; a mail with more keeps the old way

// ---------- the mail: who it goes to, as the card shows it ----------

// The recipients of a card's To line, as addresses, or null when the line is not only addresses: "Name <address>" and
// bare addresses, separated by commas or semicolons. Nothing is read out of a name, and nothing is added: every
// address that goes is in the line the card shows.
// What a header must not hold: control characters, and the ones that reorder or hide what is shown (a right-to-left
// override could make "Anna <anna@example.com>" read as another address).
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/;
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const NAMED = /^(?:"[^"\\@]*"|[^<>"@]*?)\s*<([^<>\s]+)>$/;
function recipients(to) {
  const line = String(to ?? '');
  if (HIDDEN.test(line)) return null;
  const parts = [];
  let part = '';
  let quoted = false;
  let angled = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '<') angled = true;
    else if (!quoted && c === '>') angled = false;
    if (!quoted && !angled && (c === ',' || c === ';')) { parts.push(part); part = ''; } else part += c;
  }
  parts.push(part);
  const found = [];
  for (const raw of parts.map((p) => p.trim()).filter(Boolean)) {
    const address = ADDRESS.test(raw) ? raw : NAMED.exec(raw)?.[1];
    if (!address || !ADDRESS.test(address)) return null;
    if (!found.some((a) => a.toLowerCase() === address.toLowerCase())) found.push(address);
  }
  return found.length && found.length <= MAX_RECIPIENTS ? found : null;
}

// ---------- the kinds ----------

// A card's words come from mail anyone may have written, and stand inside botdot's own block in the Chief's prompt: a
// tag of that block among them is made a different character, so the block cannot be closed or opened by them.
const inert = (text) => String(text ?? '').replace(/<(\s*\/?\s*from-botdot)/gi, '‹$1');

const GMAIL = { app: 'gmail', action: 'GMAIL_SEND_EMAIL' };

// ---------- the account: the mail goes from the one its draft came from ----------

const workingOf = (list, app) => (Array.isArray(list) ? list : []).filter((c) => c.toolkit === app && c.status === 'ACTIVE');
const newestFirst = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''));

// The connection a card's mail goes through now: the account it was made for ({ id, label }) when that connection still
// works, else a working one of the same address (an account connected again has a connection of its own, ADR 221), the
// newest of them; null when there is none. Never another account's.
function accountNow(list, app, account) {
  const works = workingOf(list, app);
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
  return works.find((c) => c.id === account?.id) || (account?.label ? works.filter((c) => same(c.label, account.label)).sort(newestFirst)[0] : null) || null;
}

const KINDS = {
  mail: {
    ...GMAIL,
    reachesNoOne: false, // a mail reaches its recipients: it never stands (ADR 322)
    // What a tap on the route may answer: yes sends it, no puts it away.
    answers: ['yes', 'no'],
    // The contents the card holds, or null when the server could not send exactly that: the card then keeps the old
    // way (ADR 074), where the Chief sends it on its own card. Only an open draft; a file only when it is one of the
    // chat's, and at most one; a To line that is only addresses; no line break in the subject.
    contents(d) {
      if (!d || d.state !== 'draft' || d.earlier) return null;
      const to = recipients(d.to);
      const subject = typeof d.subject === 'string' ? d.subject : '';
      const text = typeof d.text === 'string' ? d.text : '';
      const attached = Array.isArray(d.attachments) ? d.attachments : [];
      if (!to || !subject.trim() || HIDDEN.test(subject)) return null;
      if (attached.length > MAX_FILES || attached.some((f) => !f?.name || typeof f.file !== 'string' || !f.file)) return null;
      if (!text.trim() && !attached.length) return null;
      return { to, subject, text, files: attached.map((f) => ({ name: f.name, file: f.file })) };
    },
    // The lines its card shows, as text.
    lines: (d) => [`To: ${d.to}`, `Subject: ${d.subject}`, ...(d.attachments || []).map((f) => `Attach: ${f.name}`)],
    // The action's arguments for these contents. ref(file): what stands for a file in them ({"$file": …}).
    args: (c, ref) => ({
      recipient_email: c.to[0],
      ...(c.to.length > 1 ? { extra_recipients: c.to.slice(1) } : {}),
      subject: c.subject,
      body: c.text,
      ...(c.files.length ? { attachment: { $file: ref(c.files[0]) } } : {}),
    }),
    // How the card is put in the Chief's words: its recipient and subject.
    named: (d) => `to ${inert(d.to || 'its recipient')}, "${inert(d.subject)}"`,
    copy: (d) => (d.unsaved ? '' : " A copy of it may still be in Gmail's Drafts: leave it there unless I ask."),
  },
  // The answer to an invitation in the owner's calendar (ADR 308, #1942): a plain look's card with Accept, Decline and Not now. Its
  // contents are { app, eventId, title, start, end, organiser, proposed } (lib/invitations.js); the tap sets the owner's own
  // answer on that event and nothing else, and tells the organiser.
  invite: {
    reachesNoOne: false, // the organiser is told the answer: it never stands (ADR 322)
    answers: ['accept', 'decline', 'no'],
    // What the call is for an answer: the app's action and its arguments. Only the owner's own answer: never Google's
    // `attendees` (which replaces the whole list), a time or a title.
    call(c, answer) {
      if (c.app === 'googlecalendar') {
        return { app: c.app, action: 'GOOGLECALENDAR_PATCH_EVENT', args: { calendar_id: 'primary', event_id: c.eventId, rsvp_response: answer === 'accept' ? 'accepted' : 'declined', send_updates: 'all' } };
      }
      return answer === 'accept'
        ? { app: c.app, action: 'OUTLOOK_ACCEPT_EVENT', args: { event_id: c.eventId, response_type: 'accept', send_response: true } }
        : { app: c.app, action: 'OUTLOOK_DECLINE_EVENT', args: { event_id: c.eventId, send_response: true } };
    },
    // The card as data, in the owner's language (ADR 003): the apps draw this and know nothing of the kind. p: the prepared action as shown.
    card(p, language) {
      const open = ['ready', 'failed'].includes(p.state);
      const status = p.state === 'sent' ? (p.answered === 'accepted' ? tr(language, 'Accepted') : tr(language, 'Declined'))
        : p.state === 'sending' ? tr(language, 'Answering…')
          : p.state === 'unknown' ? tr(language, 'Maybe answered')
            : tr(language, 'Not answered');
      const buttons = open ? [
        { answer: 'accept', label: tr(language, 'Accept'), ...(p.proposed === 'accept' ? { primary: true } : {}) },
        { answer: 'decline', label: tr(language, 'Decline'), ...(p.proposed === 'decline' ? { primary: true } : {}) },
        { answer: 'no', label: tr(language, 'Not now') },
      ] : [];
      return { title: tr(language, 'Invitation'), status, ...(p.state === 'declined' ? { folded: true } : {}), buttons };
    },
    // How the card is put in the Chief's words: its title and its day and time, which came from a calendar anyone may write into.
    named: (p) => `"${inert(p.lines?.[0])}" (${inert(p.lines?.[1])})`,
  },
  // A to-do or a reminder from a mail (ADR 317, #1943): a plain look's card with Add and Not now. Its contents are
  // { text, day, project: { id, name } | null, list?: { app, name }, mail: { app, id, from, subject, url } } (lib/mail-todos.js); the tap adds the
  // to-do to that project, or puts it in the owner's own list in Todoist or Google Tasks (ADR 321), or sets a reminder for that
  // day in the chat, and nothing else.
  todo: {
    // Nothing leaves botdot: a to-do on the owner's own project or a reminder in their chat. So it may stand (ADR 322): with the owner's order botdot adds
    // it by itself and says so, and Undo takes it out again: the to-do from its project, or the reminder from the list (what the tap returned).
    reachesNoOne: true,
    standing: {
      label: (language) => tr(language, 'adding a to-do or a reminder from a mail'),
      answer: 'add',
      // A task in the owner's own list (ADR 321) is a write to an app, so the step is checked again on its action's words, as a block's is: one that
      // reaches people refuses the step. Its Undo deletes exactly the task the step made, by the id the app answered with.
      actions: (c) => (c.list ? [KINDS.todo.call(c, 'en').action] : []),
      async undo(c, result, { todos, language, connectors, account = null }) {
        const failed = (detail) => Object.assign(new Error(detail), { words: tr(language, "botdot couldn't take it back."), detail });
        try {
          if (result?.task && c.list) await undoList(c, result.task, { connectors, account });
          else if (result?.reminder) todos.unremind(result.reminder);
          else if (result?.todo && result.project) todos.remove(result.project, result.todo);
          else throw failed('the step kept nothing to take back by');
        } catch (e) {
          throw e.words ? e : failed(e.message);
        }
      },
    },
    answers: ['add', 'no'],
    // The call that puts a to-do in the owner's own list (ADR 321): the app's action and its arguments. Only the words, the day and the
    // mail it comes from, in the owner's own default list: never a project, a label, an assignee or a shared list. The mail goes in the
    // task's description, in the words of the card's own line. Composio's pages name the actions (not verified on a real account);
    // permit() refuses an argument the action's description does not have.
    call(c, language) {
      const mail = tr(language, 'From {name}: {subject}', { name: c.mail.from || mailTodos.NAMES[c.mail.app] || c.mail.app, subject: c.mail.subject || tr(language, '(no subject)') });
      const note = c.mail.url ? `${mail}\n${c.mail.url}` : mail;
      return c.list.app === 'todoist'
        ? { app: 'todoist', action: 'TODOIST_CREATE_TASK', args: { content: c.text, description: note, ...(c.day ? { due_date: c.day } : {}) } }
        : { app: 'googletasks', action: 'GOOGLETASKS_INSERT_TASK', args: { tasklist_id: '@default', title: c.text, notes: note, ...(c.day ? { due: `${c.day}T00:00:00.000Z` } : {}) } };
    },
    // The card as data, in the owner's language (ADR 003). p: the prepared action as shown; p.lines[2] names the app on a card for a list.
    card(p, language) {
      const reminder = p.via === 'reminder';
      const status = p.state === 'sent' ? (reminder ? tr(language, 'Reminder set') : p.via === 'list' ? tr(language, 'Added to {app}', { app: p.app }) : tr(language, 'Added'))
        : p.state === 'sending' ? tr(language, 'Adding…')
          : p.state === 'unknown' ? tr(language, 'Maybe added')
            : tr(language, 'Not added');
      const buttons = ['ready', 'failed'].includes(p.state) ? [{ answer: 'add', label: tr(language, 'Add'), primary: true }, { answer: 'no', label: tr(language, 'Not now') }] : [];
      return { title: reminder ? tr(language, 'Reminder') : tr(language, 'To-do'), status, ...(p.state === 'declined' ? { folded: true } : {}), buttons };
    },
    // How the card is put in the Chief's words: its text, which came from a model that read mail anyone may write.
    named: (p) => `"${inert(p.lines?.[0])}"`,
  },
  // A block of time in the owner's own calendar (ADR 318, #1944): a plain look's card with Block it and Not now. Its contents are
  // { app, title, start, end, zone } (lib/time-blocks.js); the tap makes one event in the primary calendar, with nobody invited.
  block: {
    // An event of the owner's own, with nobody invited (the call's `send_updates` is none, it holds no attendees): it reaches no one, so it may
    // stand (ADR 322). The step is checked again on the call's action by its words (`actions`); Undo deletes exactly the event the step made,
    // by the id the app answered with, which the server kept. No id in the answer: Undo has nothing to take back by, and says so.
    reachesNoOne: true,
    standing: {
      label: (language) => tr(language, 'blocking time in your calendar'),
      answer: 'block',
      actions: (c) => [KINDS.block.call(c).action],
      undo: (c, result, ctx) => undoBlock(c, result, ctx),
    },
    answers: ['block', 'no'],
    call: timeBlocks.call,
    card: timeBlocks.card,
    // How the card is put in the Chief's words: its title and its day and time (the title is the look's, the time its own).
    named: (p) => `"${inert(p.lines?.[0])}" (${inert(p.lines?.[1])})`,
  },
};
const known = (kind) => typeof kind === 'string' && Object.hasOwn(KINDS, kind);

// ---------- the owner's tap is the OK: one use, these contents ----------

// The permission the tap makes for one call of one action: used by the first call and by no other, for an action of
// this app and this name, whose description (as Composio gives it) still has every field the arguments use. A write
// is otherwise refused without a grant (lib/connector-approvals.js): this is the grant, made by the tap.
function permit({ app, action }, args) {
  let used = false;
  return (tool) => {
    if (used) throw new Error('This permission was for one use.');
    used = true;
    if (tool.slug !== action || tool.toolkit?.slug !== app) throw new Error("This permission is for another action than the one it was asked for.");
    const props = tool.input_parameters?.properties;
    if (props && Object.keys(args).some((k) => !(k in props))) throw Object.assign(new Error(`${app}'s ${action} has changed: it has no field "${Object.keys(args).find((k) => !(k in props))}".`), { changed: true });
  };
}

// The owner's words for a send that did not go, in their language. e: what connectors.execute threw, or what resolving
// a file threw (`gone`: the file's name). An `outcomeUnknown` error (lib/connectors.js) is not one that did not go.
function failureWords(e, language) {
  if (e?.noAccount) return tr(language, 'The Gmail account {account} that this mail comes from is not connected any more, so nothing was sent. Connect it again on the Apps page, then tap Send now again.', { account: e.noAccount });
  if (e?.accountUnknown) return tr(language, "botdot can't tell which of your Gmail accounts this mail comes from, so nothing was sent. Ask the Chief for it again.");
  if (e?.outcomeUnknown) return tr(language, 'botdot did not get a clear answer from Gmail, so the mail may or may not have been sent. Look in your Sent mail; if it is not there, ask the Chief for it again.');
  if (e?.gone) return tr(language, 'The file {name} is no longer there, so nothing was sent.', { name: e.gone });
  if (e?.code === 'app-signed-out' || e?.code === 'app-permission' || (e?.notConnected && !e.appError)) return tr(language, 'Gmail needs to be connected again: reconnect it on the Apps page, then tap Send now again.');
  if (e?.code === 'app-busy') return tr(language, 'Gmail is busy. Try again in a minute.');
  if (e?.code === 'app-down') return tr(language, "Gmail can't be reached right now. Try again later.");
  return tr(language, "Gmail couldn't send it.");
}

// Sends a mail's contents as the owner's tap says. resolve(file): the file as { abs, name }, or it throws. account: the
// account the card was made for ({ id, label }), whose connection it goes through: when that one is gone, nothing is
// sent, and never through another account; a card made for no known account goes through the app's only one, and with
// two or more it is not known which. Throws the words of the failure: an Error with `words` (in the owner's language)
// and `detail`, and `unknown` when the mail may have been sent all the same (a failure before the action ran never is).
async function perform(kind, contents, { connectors, resolve, language, account = null, answer = null, now = Date.now, todos = null, chatId = null, zone = 'UTC' }) {
  const k = KINDS[kind];
  if (kind === 'invite') return performInvite(contents, { connectors, language, account, answer, now });
  if (kind === 'todo') return contents.list ? performList(contents, { connectors, language, account, now, zone }) : performTodo(contents, { todos, language, chatId, now, zone });
  if (kind === 'block') return performBlock(contents, { connectors, language, account, now });
  const failed = (e, detail) => Object.assign(new Error(detail || e.message), { words: failureWords(e, language), detail: detail || e.message });
  let through = null;
  try {
    const list = await connectors.connections();
    if (account) {
      through = accountNow(list, k.app, account);
      if (!through) throw Object.assign(new Error(`${k.app} has no working connection for ${account.label || account.id}`), { noAccount: account.label || account.id });
    } else if (workingOf(list, k.app).length > 1) throw Object.assign(new Error(`${k.app} has several accounts and the card names none`), { accountUnknown: true });
  } catch (e) { throw failed(e); } // before the action: nothing went
  const files = new Map();
  for (const f of contents.files || []) {
    try { files.set(f.file, resolve(f.file, f.name)); } catch (e) { throw Object.assign(new Error(e.message), { words: failureWords({ gone: f.name }, language), detail: e.message }); }
  }
  const args = k.args(contents, (f) => f.file);
  try {
    await connectors.execute(k.app, k.action, args, (p) => files.get(p), permit(k, args), through ? { account: through.id } : {});
  } catch (e) {
    throw Object.assign(new Error(e.message), { words: failureWords(e, language), detail: e.appError ? e.detail || e.message : e.message, ...(e.outcomeUnknown ? { unknown: true } : {}) });
  }
}

// The owner's words for an answer that did not go (the invitation's own, as failureWords is the mail's). name: the app as the
// owner knows it.
function inviteWords(e, language, name) {
  if (e?.over) return tr(language, 'That event is over, so nothing was done.');
  if (e?.noAccount) return tr(language, 'The {app} account {account} that this invitation is in is not connected any more, so nothing was done. Connect it again on the Apps page, then tap again.', { app: name, account: e.noAccount });
  if (e?.accountUnknown) return tr(language, "botdot can't tell which of your {app} accounts this invitation is in, so nothing was done. Ask the Chief for it again.", { app: name });
  if (e?.outcomeUnknown) return tr(language, 'botdot did not get a clear answer from {app}, so your answer may or may not have gone through. Look in your calendar, and ask the Chief for it again if it did not.', { app: name });
  if (e?.code === 'app-signed-out' || e?.code === 'app-permission' || (e?.notConnected && !e.appError)) return tr(language, '{app} needs to be connected again: reconnect it on the Apps page, then tap again.', { app: name });
  if (e?.code === 'app-busy') return tr(language, '{app} is busy. Try again in a minute.', { app: name });
  if (e?.code === 'app-down') return tr(language, "{app} can't be reached right now. Try again later.", { app: name });
  return tr(language, "{app} couldn't take your answer.", { app: name });
}

// Sets the owner's answer on the event of an invitation's contents, through the calendar the invitation was read in: the
// account it was read through ({ id, label }), and never another; a card made for no known account goes through the app's only
// one. Throws as perform does: an Error with `words`, `detail`, and `unknown` when the answer may have gone all the same.
async function performInvite(c, { connectors, language, account, answer, now }) {
  const name = invitations.NAMES[c.app] || c.app;
  const failed = (e, detail) => Object.assign(new Error(detail || e.message), { words: inviteWords(e, language, name), detail: detail || e.message });
  if (!['accept', 'decline'].includes(answer)) throw failed(new Error('no answer'));
  if (!(c.end > now())) throw failed(Object.assign(new Error('the event is over'), { over: true }));
  let through = null;
  try {
    const list = await connectors.connections();
    if (account) {
      through = accountNow(list, c.app, account);
      if (!through) throw Object.assign(new Error(`${c.app} has no working connection for ${account.label || account.id}`), { noAccount: account.label || account.id });
    } else if (workingOf(list, c.app).length > 1) throw Object.assign(new Error(`${c.app} has several accounts and the card names none`), { accountUnknown: true });
  } catch (e) { throw failed(e); } // before the action: nothing went
  const call = KINDS.invite.call(c, answer);
  try {
    await connectors.execute(call.app, call.action, call.args, null, permit(call, call.args), through ? { account: through.id } : {});
  } catch (e) {
    throw Object.assign(new Error(e.message), { words: inviteWords(e, language, name), detail: e.appError ? e.detail || e.message : e.message, ...(e.outcomeUnknown ? { unknown: true } : {}) });
  }
}

// Adds a to-do or a reminder's contents as the owner's tap says, in botdot itself (no connected app is written to): the to-do to
// its project, which must still be a running one, said to be added by the Chief; the reminder for its day in the chat, which
// must not be over. todos: { running(projectId), add(projectId, { text, due }), remind({ text, at, chatId }) }, which return the id of what they made (kept for Undo). Throws as perform
// does: an Error with `words` and `detail`; a failure here is never `unknown`, for nothing leaves botdot.
async function performTodo(c, { todos, language, chatId, now, zone }) {
  const failed = (words, detail) => Object.assign(new Error(detail || words), { words, detail: detail || words });
  try {
    if (c.project) {
      if (!todos.running(c.project.id)) throw failed(tr(language, 'That project is not running any more, so nothing was added.'), `${c.project.id} is not a running project`);
      const id = todos.add(c.project.id, { text: c.text, due: c.day });
      return { project: c.project.id, todo: id };
    } else {
      const at = mailTodos.reminderAt(c.day, now(), zone);
      if (!at) throw failed(tr(language, 'That day has passed, so nothing was added.'), `${c.day} has passed`);
      return { reminder: todos.remind({ text: c.text, at, chatId }) };
    }
  } catch (e) {
    throw e.words ? e : failed(tr(language, "botdot couldn't add it."), e.message);
  }
}

// The owner's words for a block that was not made (ADR 318), as inviteWords are the invitation's. name: the app as the owner knows it.
function blockWords(e, language, name) {
  if (e?.over) return tr(language, 'That time has passed, so nothing was done.');
  if (e?.noAccount) return tr(language, 'The {app} account {account} that this time was read in is not connected any more, so nothing was done. Connect it again on the Apps page, then tap again.', { app: name, account: e.noAccount });
  if (e?.accountUnknown) return tr(language, "botdot can't tell which of your {app} accounts this time is in, so nothing was done. Ask the Chief for it again.", { app: name });
  if (e?.outcomeUnknown) return tr(language, 'botdot did not get a clear answer from {app}, so the time may or may not have been blocked. Look in your calendar, and ask the Chief for it again if it is not there.', { app: name });
  if (e?.code === 'app-signed-out' || e?.code === 'app-permission' || (e?.notConnected && !e.appError)) return tr(language, '{app} needs to be connected again: reconnect it on the Apps page, then tap again.', { app: name });
  if (e?.code === 'app-busy') return tr(language, '{app} is busy. Try again in a minute.', { app: name });
  if (e?.code === 'app-down') return tr(language, "{app} can't be reached right now. Try again later.", { app: name });
  return tr(language, "{app} couldn't block the time.", { app: name });
}

// Makes the event of a block's contents in the owner's primary calendar, through the calendar it was read in (the account the card
// was made for, and never another; a card made for no known account goes through the app's only one). Throws as performInvite
// does: an Error with `words`, `detail`, and `unknown` when the event may have been made all the same (a second tap then could make a second one).
async function performBlock(c, { connectors, language, account, now }) {
  const name = invitations.NAMES[c.app] || c.app;
  const failed = (e, detail) => Object.assign(new Error(detail || e.message), { words: blockWords(e, language, name), detail: detail || e.message });
  if (!(c.start > now())) throw failed(Object.assign(new Error('the time has passed'), { over: true }));
  let through = null;
  try {
    const list = await connectors.connections();
    if (account) {
      through = accountNow(list, c.app, account);
      if (!through) throw Object.assign(new Error(`${c.app} has no working connection for ${account.label || account.id}`), { noAccount: account.label || account.id });
    } else if (workingOf(list, c.app).length > 1) throw Object.assign(new Error(`${c.app} has several accounts and the card names none`), { accountUnknown: true });
  } catch (e) { throw failed(e); } // before the action: nothing went
  const call = KINDS.block.call(c);
  try {
    const made = await connectors.execute(call.app, call.action, call.args, null, permit(call, call.args), through ? { account: through.id } : {});
    return { event: timeBlocks.eventIdOf(made) }; // what Undo of a standing order takes back by (kept with the contents, never shown)
  } catch (e) {
    throw Object.assign(new Error(e.message), { words: blockWords(e, language, name), detail: e.appError ? e.detail || e.message : e.message, ...(e.outcomeUnknown ? { unknown: true } : {}) });
  }
}

// Takes a standing order's step back (ADR 322): deletes the one event it made, through the calendar it was made in, with the owner's Undo as the
// grant of that one call. Throws an Error with `words` and `detail`; nothing is changed when it does.
async function undoBlock(c, result, { connectors, language, account = null }) {
  const failed = (detail) => Object.assign(new Error(detail), { words: tr(language, "botdot couldn't take it back."), detail });
  if (!result?.event) throw failed('the step kept no event id to take back by');
  try {
    const list = await connectors.connections();
    let through = null;
    if (account) {
      through = accountNow(list, c.app, account);
      if (!through) throw new Error(`${c.app} has no working connection for ${account.label || account.id}`);
    } else if (workingOf(list, c.app).length > 1) throw new Error(`${c.app} has several accounts and the card names none`);
    const call = timeBlocks.undoCall(c, result.event);
    await connectors.execute(call.app, call.action, call.args, null, permit(call, call.args), through ? { account: through.id } : {});
  } catch (e) { throw e.words ? e : failed(e.detail || e.message); }
}

// The owner's words for a to-do that did not go into their list (ADR 321). name: the app as the owner knows it.
function listWords(e, language, name) {
  if (e?.over) return tr(language, 'That day has passed, so nothing was added.');
  if (e?.noAccount) return tr(language, '{app} is not connected any more, so nothing was added. Connect it again on the Apps page, then tap again.', { app: name });
  if (e?.outcomeUnknown) return tr(language, 'botdot did not get a clear answer from {app}, so it may or may not have been added. Look in {app}; if it is not there, ask the Chief for it again.', { app: name });
  if (e?.code === 'app-signed-out' || e?.code === 'app-permission' || (e?.notConnected && !e.appError)) return tr(language, '{app} needs to be connected again: reconnect it on the Apps page, then tap again.', { app: name });
  if (e?.code === 'app-busy') return tr(language, '{app} is busy. Try again in a minute.', { app: name });
  if (e?.code === 'app-down') return tr(language, "{app} can't be reached right now. Try again later.", { app: name });
  return tr(language, "{app} couldn't add it.", { app: name });
}

// The connection a card for a list goes through: the account it was made for, or one of the same address connected again, and never another.
// Todoist's and Google Tasks' connections carry no label to tell an account connected again by: when the card's account has none, the app's one
// working connection is the card's account (the card was made only for an app with exactly one). Throws `noAccount` when there is none.
async function listConnection(c, connectors, account) {
  const list = await connectors.connections();
  let through = accountNow(list, c.list.app, account);
  if (!through && !account?.label) { const works = workingOf(list, c.list.app); if (works.length === 1) through = works[0]; }
  if (!through) throw Object.assign(new Error(`${c.list.app} has no working connection for ${account?.label || account?.id || 'this card'}`), { noAccount: true });
  return through;
}

// Takes a standing order's task back (ADR 322, ADR 321): deletes the one task the step made, in the owner's own list, through the account it was
// made in, with the owner's Undo as the grant of that one call. Throws; nothing is changed when it does.
async function undoList(c, id, { connectors, account }) {
  const through = await listConnection(c, connectors, account);
  const call = mailTodos.undoCall(c.list.app, id);
  await connectors.execute(call.app, call.action, call.args, null, permit(call, call.args), { account: through.id });
}

// Puts a to-do's contents in the owner's own list in Todoist or Google Tasks, as the owner's tap says: through the account the card
// was made for ({ id, label }), and never another; a day that is over is refused here as it is for a reminder. This is the one write
// of this kind to a connected app (ADR 321): it reaches no one. Throws as perform does: an Error with `words`, `detail`, and `unknown`
// when the task may have been made all the same.
async function performList(c, { connectors, language, account, now, zone }) {
  const name = mailTodos.LISTS[c.list.app] || c.list.name;
  const failed = (e, detail) => Object.assign(new Error(detail || e.message), { words: listWords(e, language, name), detail: detail || e.message });
  if (c.day && c.day < mailTodos.dayOf(now(), zone)) throw failed(Object.assign(new Error(`${c.day} has passed`), { over: true }));
  let through = null;
  try { through = await listConnection(c, connectors, account); } catch (e) { throw failed(e); } // before the action: nothing went
  const call = KINDS.todo.call(c, language);
  try {
    const made = await connectors.execute(call.app, call.action, call.args, null, permit(call, call.args), { account: through.id });
    return { task: mailTodos.taskIdOf(made) }; // what Undo of a standing order takes back by (kept with the contents, never shown)
  } catch (e) {
    throw Object.assign(new Error(e.message), { words: listWords(e, language, name), detail: e.appError ? e.detail || e.message : e.message, ...(e.outcomeUnknown ? { unknown: true } : {}) });
  }
}

// What the route says of a tap it does not take, in the owner's words: for a card in `state`, and for an answer the kind does not have.
function refusal(kind, state, language, app = null) {
  if (state === 'undone') return tr(language, 'It was taken back already.');
  if (kind === 'todo') {
    return state === 'sending' ? tr(language, 'It is being added now.')
      : state === 'unknown' ? (app ? tr(language, 'It may have been added already: look in {app} first. If it is not there, ask the Chief for it again.', { app }) : tr(language, 'It may have been added already: look at the project or your reminders first. If it is not there, ask the Chief for it again.'))
        : state === 'sent' ? tr(language, 'It was added already.')
          : tr(language, 'It was put away already.');
  }
  if (kind === 'block') {
    return state === 'sending' ? tr(language, 'It is being blocked now.')
      : state === 'unknown' ? tr(language, 'The time may be blocked already: look in your calendar first. If it is not there, ask the Chief for it again.')
        : state === 'sent' ? tr(language, 'You blocked it already.')
          : tr(language, 'It was put away already.');
  }
  if (kind === 'invite') {
    return state === 'sending' ? tr(language, 'It is being answered now.')
      : state === 'unknown' ? tr(language, 'Your answer may have gone through already: look in your calendar first. If it did not, ask the Chief for it again.')
        : state === 'sent' ? tr(language, 'You answered it already.')
          : tr(language, 'It was put away already.');
  }
  return state === 'sending' ? tr(language, 'It is being sent now.')
    : state === 'unknown' ? tr(language, 'It may have been sent already: look in your Sent mail first. If it is not there, ask the Chief for it again.')
      : state === 'sent' ? tr(language, 'It was sent already.')
        : state === 'declined' ? tr(language, 'It was put away already.')
          : tr(language, 'The Chief is doing this one.');
}
const badAnswer = (kind, language) => (kind === 'invite' ? tr(language, 'Answer "accept", "decline" or "no".') : kind === 'todo' ? tr(language, 'Answer "add" or "no".') : kind === 'block' ? tr(language, 'Answer "block" or "no".') : tr(language, 'Answer "yes" or "no".'));

// ---------- what a message shows, and what the Chief is told ----------

// A message's prepared action as the apps get it: without what is the server's alone, and a send that was going when
// botdot stopped as unknown, with the words for it: it is not known whether it went. going: the ids being sent now.
// many: the app has two or more accounts, so the card says which one sends it (`from`).
function shown(m, { going = new Set(), language = 'en', many = false } = {}) {
  const p = m?.prepared;
  if (!p || typeof p !== 'object') return undefined;
  const { told: _told, at: _at, from, ...kept } = p;
  const rest = many && p.kind === 'mail' && typeof from === 'string' && from ? { ...kept, from } : kept;
  const lost = p.kind === 'invite' ? tr(language, 'botdot stopped while it was answering this, so it is not known whether it went through. Look in your calendar before you answer it again.')
    : p.kind === 'todo' && p.via === 'list' ? tr(language, 'botdot stopped while it was adding this, so it is not known whether it was added. Look in {app} before you add it again.', { app: p.app })
    : p.kind === 'todo' ? tr(language, 'botdot stopped while it was adding this, so it is not known whether it was added. Look at the project or your reminders before you add it again.')
    : p.kind === 'block' ? tr(language, 'botdot stopped while it was blocking this time, so it is not known whether it was done. Look in your calendar before you block it again.')
    : tr(language, 'botdot stopped while it was sending this, so it is not known whether it went. Look in your Sent mail before you send it again.');
  const out = p.state === 'sending' && !going.has(p.id) ? { ...rest, state: 'unknown', error: lost } : rest;
  // A kind with no draft beside it is drawn from the card the server hands out (ADR 308).
  return known(p.kind) && KINDS[p.kind].card ? { ...out, card: cardOf(out, language) } : out;
}

// A card as data (ADR 003). The kind draws its own; a step botdot took by itself under a standing order (ADR 322) is drawn by the kind
// as it draws a tapped one, with one button, Undo, while it stands; once taken back it says so and has none.
function cardOf(p, language) {
  const card = KINDS[p.kind].card(p, language);
  if (!p.standing) return card;
  if (p.state === 'sent') return { ...card, buttons: [{ answer: 'undo', label: tr(language, 'Undo') }] };
  if (p.state === 'undone') return { ...card, status: tr(language, 'Taken back'), buttons: [] };
  return card;
}

// The one line of a message whose step botdot took by itself, in the owner's language: what it did, as the card names it.
function standingLine(p, language) {
  return tr(language, 'By myself, as you allowed: {what}', { what: KINDS[p.kind].named(p) });
}

// What the Chief reads of a card of its own unasked message that waits for the tap (the invitation's and the to-do's have no draft to read
// it by): what it is, and that botdot does it itself. '' for any other card.
function asText(m) {
  const p = m?.prepared;
  if (p?.state !== 'ready') return '';
  if (p.kind === 'todo') {
    return `A card under it with Add and Not now ${p.via === 'reminder' ? 'sets the reminder' : p.via === 'list' ? `adds the task to my own ${inert(p.app)}` : 'adds the to-do'} ${KINDS.todo.named(p)}: it waits for my tap, and botdot does it itself and tells you how it ended. Don't add it yourself.`;
  }
  if (p.kind === 'block') return `A card under it with Block it and Not now holds the time ${KINDS.block.named(p)} in my calendar, with nobody invited: it waits for my tap, and botdot makes the event itself and tells you how it ended. Don't make it yourself.`;
  if (p.kind !== 'invite') return '';
  return `A card under it with Accept, Decline and Not now answers the invitation ${KINDS.invite.named(p)}: it waits for my tap, and botdot sets my answer itself and tells you how it ended. Don't answer it yourself.`;
}

// What the Chief is told of the tap, once, with the owner's next message in that chat: or null while nothing happened.
function told(m, { going = new Set(), language = 'en', many = false } = {}) {
  const p = shown(m, { going, language, many });
  if (!p || !known(p.kind) || m.prepared.told || !['sent', 'failed', 'unknown', 'declined', 'undone'].includes(p.state)) return null;
  const k = KINDS[p.kind];
  // A step botdot took by itself under a standing order (ADR 322): the owner tapped nothing, so it is told as what it is.
  if (p.standing) {
    const what = `the step ${k.named(p)}`;
    const words = p.state === 'sent'
      ? `Under the standing order I gave you for this kind of step, botdot did ${what} by itself and told me in one line, with an Undo button. It is done; don't do it again yourself.`
      : p.state === 'undone'
        ? `I tapped Undo on ${what}, which botdot did by itself under a standing order: botdot took it back. It is not done now. The standing order stays unless I tell you to end it; don't do it again yourself.`
        : p.state === 'failed'
          ? `Under the standing order I gave you for this kind of step, botdot tried ${what} by itself and it failed: ${inert(p.error)}\nIt is not done; the card lets me tap again. Don't do it yourself unless I ask.`
          : `Under the standing order I gave you for this kind of step, botdot tried ${what} by itself, but it is not known whether it went. ${inert(p.error)}\nDon't do it again unless I tell you it did not; I will look.`;
    return `<from-botdot>\n${words}\n</from-botdot>`;
  }
  if (p.kind === 'invite') {
    const what = `the card of the invitation ${k.named(p)}`;
    const did = p.answered === 'declined' || p.tried === 'decline' ? 'Decline' : 'Accept';
    const words = p.state === 'sent'
      ? `I tapped ${did} on ${what}: botdot answered it itself, exactly as the card said, and the organiser was told. Don't answer it again yourself.`
      : p.state === 'failed'
        ? `I tapped ${did} on ${what}: botdot tried to answer it and it failed: ${inert(p.error)}\nIt is not answered; the card lets me tap again. Don't answer it yourself unless I ask.`
        : p.state === 'unknown'
          ? `I tapped ${did} on ${what}: botdot tried to answer it, but it is not known whether it went through. ${inert(p.error)}\nDon't answer it again unless I tell you it did not; I will look in my calendar.`
          : `I tapped Not now on ${what}: nothing was answered.`;
    return `<from-botdot>\n${words}\n</from-botdot>`;
  }
  if (p.kind === 'todo') {
    const what = `the card of the ${p.via === 'reminder' ? 'reminder' : 'to-do'} ${k.named(p)}`;
    const where = p.via === 'reminder' ? ', as a reminder in this chat' : p.via === 'list' ? `, as a task in my own ${inert(p.app)}` : ", to the project's to-dos, as added by you";
    const words = p.state === 'sent'
      ? `I tapped Add on ${what}: botdot added it itself, exactly as the card said${where}. Don't add it again yourself.`
      : p.state === 'failed'
        ? `I tapped Add on ${what}: botdot tried to add it and it failed: ${inert(p.error)}\nIt is not added; the card lets me tap again. Don't add it yourself unless I ask.`
        : p.state === 'unknown'
          ? `I tapped Add on ${what}: botdot tried to add it, but it is not known whether it was. ${inert(p.error)}\nDon't add it again unless I tell you it was not; I will look.`
          : `I tapped Not now on ${what}: nothing was added.`;
    return `<from-botdot>\n${words}\n</from-botdot>`;
  }
  if (p.kind === 'block') {
    const what = `the card of the time block ${k.named(p)}`;
    const words = p.state === 'sent'
      ? `I tapped Block it on ${what}: botdot made the event itself in my calendar, exactly as the card said, with nobody invited. Don't make it again yourself.`
      : p.state === 'failed'
        ? `I tapped Block it on ${what}: botdot tried to make the event and it failed: ${inert(p.error)}\nIt is not in my calendar; the card lets me tap again. Don't make it yourself unless I ask.`
        : p.state === 'unknown'
          ? `I tapped Block it on ${what}: botdot tried to make the event, but it is not known whether it was made. ${inert(p.error)}\nDon't make it again unless I tell you it is not there; I will look in my calendar.`
          : `I tapped Not now on ${what}: nothing was blocked.`;
    return `<from-botdot>\n${words}\n</from-botdot>`;
  }
  if (!m.draft) return null;
  const what = `the card of your mail draft ${k.named(m.draft)}${p.from ? ` (from my Gmail account ${inert(p.from)})` : ''}`;
  const words = p.state === 'sent'
    ? `I tapped Send now on ${what}: botdot sent it itself, exactly as the card showed, and it went.${k.copy(m.draft)}`
    : p.state === 'failed'
      ? `I tapped Send now on ${what}: botdot tried to send it and it failed: ${inert(p.error)}\nIt is not sent; the card lets me tap again. Don't send it yourself unless I ask.`
      : p.state === 'unknown'
        ? `I tapped Send now on ${what}: botdot tried to send it, but it is not known whether it went: it may have been sent. ${inert(p.error)}\nDon't send it again and don't make a new one unless I tell you it did not arrive; I will look in Sent mail.`
        : `I tapped Not now on ${what}: nothing was sent.`;
  return `<from-botdot>\n${words}\n</from-botdot>`;
}

// ---------- the store ----------

function create(dataDir) {
  const file = path.join(dataDir, 'prepared-actions.json');
  const load = () => readJson(file, {});
  const save = (all) => writeJson(file, all, { mode: 0o600 });
  return {
    // The message's draft becomes a prepared action when the server could send exactly what the card shows: the
    // contents are kept and the message gets `prepared`. Returns it, or null.
    // account: { id, label } the mail goes from, or null when no Gmail connection is known.
    prepare(chatId, m, { account = null } = {}) {
      if (!m || m.prepared || !chatId) return null;
      for (const [kind, k] of Object.entries(KINDS)) {
        const contents = m.draft && k.contents ? k.contents(m.draft) : null;
        if (!contents) continue;
        const id = crypto.randomBytes(9).toString('hex');
        const all = load();
        const old = Date.now() - KEEP_MS;
        for (const [key, x] of Object.entries(all)) if (!(Date.parse(x.at) > old)) delete all[key];
        all[id] = { kind, chatId, contents, ...(account ? { account: { id: account.id, label: account.label || null } } : {}), at: new Date().toISOString() };
        save(all);
        m.prepared = { id, kind, state: 'ready', lines: k.lines(m.draft), ...(account?.label ? { from: account.label } : {}), at: all[id].at };
        return m.prepared;
      }
      return null;
    },
    // A message's card of a kind that has no draft beside it (the invitation's): the contents are kept and the message gets
    // `prepared`. lines: what the card shows; fields: more of what a message holds (`proposed`). Returns it, or null.
    keep(chatId, m, kind, contents, lines, { account = null, ...fields } = {}) {
      if (!m || m.prepared || !chatId || !known(kind) || !contents) return null;
      const id = crypto.randomBytes(9).toString('hex');
      const all = load();
      const old = Date.now() - KEEP_MS;
      for (const [key, x] of Object.entries(all)) if (!(Date.parse(x.at) > old)) delete all[key];
      all[id] = { kind, chatId, contents, ...(account ? { account: { id: account.id, label: account.label || null } } : {}), at: new Date().toISOString() };
      save(all);
      m.prepared = { id, kind, state: 'ready', lines, ...fields, at: all[id].at };
      return m.prepared;
    },
    // What the step returned (an id to take it back by, kept with the contents; never shown to an app), for the standing orders' Undo.
    result(id, data) {
      if (typeof id !== 'string' || data === undefined) return;
      const all = load();
      if (!all[id]) return;
      all[id].result = data;
      save(all);
    },
    // The kept action by its id, or null.
    get(id) { const x = typeof id === 'string' ? load()[id] : null; return x && known(x.kind) ? x : null; },
    // A chat is deleted: its actions go.
    forChat(chatId) {
      const all = load();
      const mine = Object.keys(all).filter((id) => all[id].chatId === chatId);
      if (!mine.length) return;
      for (const id of mine) delete all[id];
      save(all);
    },
  };
}

module.exports = { create, perform, permit, shown, told, asText, standingLine, refusal, badAnswer, recipients, known, accountNow, workingOf, newestFirst, KINDS, KEEP_MS };
