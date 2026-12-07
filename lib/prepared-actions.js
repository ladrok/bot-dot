// A prepared action (ADR 291, #1922): something finished that waits for the owner's tap, on a card with Send now and
// Not now. The server keeps the action with its exact contents; the card shows all of them, and the tap performs that
// action and nothing else, with no model between the tap and the action. The tap is the owner's OK (ADR 047) for what
// the card shows: a one-use permission for that one action, made here and used by that one call.
//
// A prepared action has a kind, a few lines its card shows, and the contents the server keeps. A kind is on the list
// below, which the server holds: a card of another kind is shown as text. The mail draft is the first kind: a draft of
// a reply a plain look wrote (ADR 074), or one the Chief wrote in a turn the owner started: no other turn's draft has one.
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
//   declined  the owner tapped Not now on the route: nothing was done, and the card is put away (Not now typed by an
//             app without the route only keeps the draft, as before: the state stays, and Send now still answers)
//   handed    an app without the tap's route sent its words as a message, so the Chief does it (ADR 074's way)
// `told`: whether the Chief has been told how it ended (its next turn in that chat does).
const crypto = require('node:crypto');
const path = require('node:path');
const { readJson, writeJson } = require('./jsonfile');
const { tr } = require('./i18n');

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
async function perform(kind, contents, { connectors, resolve, language, account = null }) {
  const k = KINDS[kind];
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

// ---------- what a message shows, and what the Chief is told ----------

// A message's prepared action as the apps get it: without what is the server's alone, and a send that was going when
// botdot stopped as unknown, with the words for it: it is not known whether it went. going: the ids being sent now.
// many: the app has two or more accounts, so the card says which one sends it (`from`).
function shown(m, { going = new Set(), language = 'en', many = false } = {}) {
  const p = m?.prepared;
  if (!p || typeof p !== 'object') return undefined;
  const { told: _told, at: _at, from, ...kept } = p;
  const rest = many && typeof from === 'string' && from ? { ...kept, from } : kept;
  return p.state === 'sending' && !going.has(p.id) ? { ...rest, state: 'unknown', error: tr(language, 'botdot stopped while it was sending this, so it is not known whether it went. Look in your Sent mail before you send it again.') } : rest;
}

// What the Chief is told of the tap, once, with the owner's next message in that chat: or null while nothing happened.
function told(m, { going = new Set(), language = 'en', many = false } = {}) {
  const p = shown(m, { going, language, many });
  if (!p || !known(p.kind) || m.prepared.told || !['sent', 'failed', 'unknown', 'declined'].includes(p.state) || !m.draft) return null;
  const k = KINDS[p.kind];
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
        const contents = m.draft ? k.contents(m.draft) : null;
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

module.exports = { create, perform, permit, shown, told, recipients, known, accountNow, workingOf, newestFirst, KINDS, KEEP_MS };
