// Comments on a bot's file (ADR 329, #2109): the owner selects a passage of a Markdown file the bot made, writes a
// comment, and sends the drafts to the bot in one message; the bot edits the file and answers each comment with
// answer_file_comment (lib/self-mcp.js). They are kept here, in botdot's own data and not in the bot's workspace, as
// `file-comments/<botId>.json`: { seq, comments: [...] }, each comment
//   { id: "c12", file, quote, before, after, text, state: "draft" | "sent" | "done", at, sentAt?, runId?, reply?, changed?, repliedAt? }
// `file` is the path as the bot knows it, relative to its folder on botdot or, with `root: "project"` and `project`
// (a comment's own fields, left out for the bot's folder), to the folder of a project the bot is in, so a file has one
// place however the viewer opened it: from a chip in the chat, the Files panel or a path in a reply (#2117). `quote`, `before` and `after` are the passage and the words around
// it, as the page showed them, to find it again after a reload and to tell two like passages apart.
// What the owner wrote and what the bot answers is plain text: cut, cleaned of control characters and never drawn as
// markup (ADR 004). Only the owner adds, edits, sends or deletes; only the bot that was sent a comment answers it, once.
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');
const tagless = (s) => String(s ?? '').replace(/<(?=\s*\/?\s*[A-Za-z!?])/g, '‹');

const MAX_FILE = 500; // the path
const MAX_PROJECT = 64; // a project's name
const MAX_QUOTE = 500;
const MAX_AROUND = 60; // the words kept before and after a passage
const MAX_TEXT = 2000; // a comment, and a bot's answer to it
const MAX_PER_FILE = 100;
const MAX_PER_BOT = 500;
const EXT = /\.(md|markdown)$/i; // comments are for what the viewer draws as Markdown
const STATES = ['draft', 'sent', 'done'];

const refused = (message, status = 400) => Object.assign(new Error(message), { status });
// A line of text: no control characters, runs of space as one, cut at `max`.
const oneLine = (t, max) => String(t ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// Text of several lines: no control characters but line breaks, no more than one empty line in a row.
function plain(t, max) {
  return String(t ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
const fileOf = (p) => {
  const given = String(p ?? '');
  if (!given || given.length > MAX_FILE || /[\u0000-\u001f]/.test(given)) throw refused('Say which file the comment is on.');
  if (!EXT.test(given)) throw refused('Comments are for a Markdown file (.md).');
  // A file of the bot's folder or a project's only (ADR 329): a path on the account's computer (`/home/box/…`, `~/…`, `/workspace/…`) takes none.
  if (/^(\/|~\/)/.test(given)) throw refused("Comments are for a file in the bot's folder, not on the computer.");
  if (given.split('/').includes('..')) throw refused('Say which file the comment is on.');
  // One name for one file: "./reports/qa.md" and "reports//qa.md" are "reports/qa.md".
  const file = path.posix.normalize(given.replace(/^(\.\/)+/, ''));
  if (file === '.' || file.startsWith('../')) throw refused('Say which file the comment is on.');
  return file;
};
// The place of a file, as the owner's viewer knows it: { file, root, project }. `x` is a path (a file of the bot's folder)
// or { file, root, project }: root "server" (the bot's folder on botdot, the default) or "project" (the folder of a project
// the bot is in, `project` its name). A file on the account's computer takes none (ADR 329). Whether the bot is in the
// project is the route's to check.
function placeOf(x) {
  const o = typeof x === 'string' ? { file: x } : x || {};
  const root = o.root === undefined || o.root === null || o.root === '' ? 'server' : String(o.root);
  if (root === 'computer') throw refused("Comments are for a file in the bot's folder or a project's, not on the computer.");
  if (root !== 'server' && root !== 'project') throw refused('Say which folder: server or project.');
  const file = fileOf(o.file);
  if (root === 'server') return { file, root, project: '' };
  const project = oneLine(o.project, MAX_PROJECT);
  if (!project) throw refused('Say which project.');
  return { file, root, project };
}
// A comment's own place: a comment of the bot's folder has no `root`.
const placeOfComment = (c) => ({ file: c.file, root: c.root === 'project' ? 'project' : 'server', project: c.root === 'project' ? c.project || '' : '' });
const isAt = (c, at) => { const p = placeOfComment(c); return p.file === at.file && p.root === at.root && p.project === at.project; };
// What the events and answers name of a place: the file, and the project when it is a project's.
const where = (p) => ({ file: p.file, ...(p.root === 'project' ? { root: 'project', project: p.project } : {}) });

// dataDir: the account's data folder. now(): the clock.
function create(dataDir, { now = () => new Date() } = {}) {
  const dir = path.join(dataDir, 'file-comments');
  const fileOfBot = (botId) => path.join(dir, `${encodeURIComponent(botId)}.json`);
  const load = (botId) => {
    const d = readJson(fileOfBot(botId), null);
    return { seq: Number.isInteger(d?.seq) ? d.seq : 0, comments: Array.isArray(d?.comments) ? d.comments.filter((c) => c && typeof c.id === 'string' && STATES.includes(c.state)) : [] };
  };
  // The count of ids stays when the last comment goes, so an id is never given twice: a bot's late answer to a deleted comment can't land on a new one.
  const save = (botId, d) => { if (d.comments.length || d.seq) writeJson(fileOfBot(botId), d); else try { fs.rmSync(fileOfBot(botId), { force: true }); } catch { /* it stays */ } };
  // The comment as the apps are given it.
  const shown = (c) => ({ id: c.id, file: c.file, ...(c.root === 'project' ? { root: 'project', project: c.project } : {}), quote: c.quote, before: c.before || '', after: c.after || '', text: c.text, state: c.state, at: c.at,
    ...(c.sentAt ? { sentAt: c.sentAt } : {}), ...(c.reply ? { reply: c.reply, repliedAt: c.repliedAt, changed: c.changed !== false } : {}) });

  // A file's comments, oldest first.
  function list(botId, at) {
    const p = placeOf(at);
    return load(botId).comments.filter((c) => isAt(c, p)).map(shown);
  }
  // A new draft. quote: the selected passage; before, after: the words around it.
  function add(botId, { file, root, project, quote, before, after, text }) {
    const p = placeOf({ file, root, project });
    const q = oneLine(quote, MAX_QUOTE);
    const t = plain(text, MAX_TEXT);
    if (!q) throw refused('Select a passage of the file to comment on.');
    if (!t) throw refused('Write the comment.');
    const d = load(botId);
    if (d.comments.filter((c) => isAt(c, p)).length >= MAX_PER_FILE || d.comments.length >= MAX_PER_BOT) throw refused('There are too many comments on this file. Delete some first.', 429);
    d.seq += 1;
    const c = { id: `c${d.seq}`, file: p.file, ...(p.root === 'project' ? { root: 'project', project: p.project } : {}), quote: q, before: oneLine(before, MAX_AROUND), after: oneLine(after, MAX_AROUND), text: t, state: 'draft', at: now().toISOString() };
    d.comments.push(c);
    save(botId, d);
    return shown(c);
  }
  const find = (d, id) => d.comments.find((c) => c.id === id);
  // A draft's words changed. A comment that was sent is the bot's to answer: it stays as it was said.
  function edit(botId, id, text) {
    const d = load(botId);
    const c = find(d, id);
    if (!c) throw refused('No such comment.', 404);
    if (c.state !== 'draft') throw refused('A comment that was sent can no longer be changed.', 409);
    const t = plain(text, MAX_TEXT);
    if (!t) throw refused('Write the comment.');
    c.text = t;
    save(botId, d);
    return shown(c);
  }
  // A comment deleted, whatever its state: a draft not sent, one the bot never answered, or one that is done.
  function remove(botId, id) {
    const d = load(botId);
    const c = find(d, id);
    if (!c) throw refused('No such comment.', 404);
    d.comments = d.comments.filter((x) => x !== c);
    save(botId, d);
    return { id, ...where(placeOfComment(c)) };
  }
  // Every draft of a file deleted ("Discard"). How many.
  function discard(botId, at) {
    const p = placeOf(at);
    const d = load(botId);
    const n = d.comments.length;
    d.comments = d.comments.filter((c) => !(isAt(c, p) && c.state === 'draft'));
    save(botId, d);
    return n - d.comments.length;
  }

  // What the owner's message to the bot says: the file, then each passage quoted with its comment and its id, which
  // the bot's answer names. It stands in the chat as the owner's message, so it reads on its own. A short passage
  // comes with the words around it, in bold where it is, as the same words may stand in the file more than once.
  // The owner's own words stand as they were written, as in any message of theirs. The passage and the file's name are
  // the bot's text (the file is its own), so a "<" that opens a tag in them becomes "‹": it cannot pose as a tag in the
  // bot's prompt (AGENTS.md rule 6), and this one string is also the owner's chat message, where an entity such as
  // "&lt;" would show as it is written, so the sign is one that reads as itself.
  function message(file, comments, review = null) {
    const block = (c) => {
      const quote = c.quote.length <= 30 && (c.before || c.after) ? `…${c.before.slice(-30)} **${c.quote}** ${c.after.slice(0, 30)}…`.replace(/ +/g, ' ') : c.quote;
      return `> ${tagless(quote)}\n[${c.id}] ${c.text}`;
    };
    // Keep the exact path in JSON without a literal "<" that can open a tag.
    const tools = review ? `\nUse read_project_file and write_project_file with these JSON arguments: ${JSON.stringify(review).replace(/</g, '\\u003c')}.` : '';
    return `Comments on ${tagless(file)}:\n\n${comments.map(block).join('\n\n')}\n\nEdit the file where a comment asks for a change, then answer every comment with answer_file_comment (its id and your reply).${tools}`;
  }
  // The drafts of a file, oldest first: what a send takes.
  const drafts = (botId, at) => { const p = placeOf(at); return load(botId).comments.filter((c) => isAt(c, p) && c.state === 'draft'); };
  // The drafts `ids` are sent (the run that carries them started or waits): they now wait for the bot's answer.
  function sent(botId, ids, runId) {
    const d = load(botId);
    for (const c of d.comments) if (ids.includes(c.id) && c.state === 'draft') { c.state = 'sent'; c.sentAt = now().toISOString(); c.runId = runId; }
    save(botId, d);
  }
  // The bot's answer to a comment it was sent: its words, and whether it changed the file for it. Once.
  function answer(botId, id, { reply, changed = true } = {}) {
    const d = load(botId);
    const c = find(d, String(id ?? '').trim());
    if (!c) throw refused(`You were sent no comment ${oneLine(id, 30)}. The ids are the [c12] marks in the owner's message.`, 404);
    if (c.state === 'done') throw refused(`You answered ${c.id} already.`, 409);
    if (c.state !== 'sent') throw refused(`${c.id} was not sent to you.`, 409);
    const r = plain(reply, MAX_TEXT);
    if (!r) throw refused('Write your answer to the comment.');
    c.state = 'done';
    c.reply = r;
    c.changed = changed !== false;
    c.repliedAt = now().toISOString();
    save(botId, d);
    return shown(c);
  }
  // The run that carried comments ended, or its queued message was dropped or taken back, and some are still not answered:
  // they are drafts again, to be changed and sent again. `runIds`: the ids the send was given (the run's, or the queued
  // message's, which a message steered into a run keeps). The places they are on (each once, as `where` names them), to tell the viewers.
  function release(botId, runIds) {
    const ids = new Set(runIds.filter(Boolean));
    const d = load(botId);
    const files = new Map();
    for (const c of d.comments) {
      if (c.state !== 'sent' || !ids.has(c.runId)) continue;
      c.state = 'draft';
      delete c.sentAt;
      delete c.runId;
      const w = where(placeOfComment(c));
      files.set(JSON.stringify(w), w);
    }
    if (files.size) save(botId, d);
    return [...files.values()];
  }
  // A Project Manager reviews only the Markdown file the owner sent to this run (or steered into it).
  function sentToRun(botId, runIds, at) {
    const place = placeOf(at);
    return load(botId).comments.some((c) => c.state === 'sent' && runIds.includes(c.runId) && isAt(c, place));
  }
  // How many comments the bot was sent and has not answered yet.
  const waiting = (botId) => load(botId).comments.filter((c) => c.state === 'sent').length;
  // The bot is gone: so are its comments.
  function forgetBot(botId) { try { fs.rmSync(fileOfBot(botId), { force: true }); } catch { /* none */ } }

  return { list, add, edit, remove, discard, drafts, message, sent, answer, release, sentToRun, waiting, forgetBot, shown, where: (c) => where(placeOfComment(c)) };
}

module.exports = { create, placeOf, EXT, MAX_TEXT };
