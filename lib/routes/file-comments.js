// Comments on a bot's file (ADR 329, #2109, #2117): GET /api/bots/<id>/file-comments?path=<file>[&root=project&project=<name>]
// lists a file's comments (the file of the bot's folder, or of a project the bot is in);
// POST adds a draft { path, root?, project?, quote, before, after, text }; PATCH /file-comments/<cid> { text } changes a draft's words;
// DELETE /file-comments/<cid> deletes one; POST /file-comments/discard { path } deletes every draft of a file;
// POST /file-comments/send { path } sends every draft of a file to the bot as one message in its chat. The owner's alone:
// the bot answers through its own tool (lib/routes/self.js, `file-comment`).
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const feed = require('../events');
const P = require('../projects');
const { tr } = require('../i18n');
const { placeOf } = require('../file-comments');

function create(ctx) {
  const told = (botId, place) => feed.emit('file_comments', { botId, ...place });
  // The place a request names, and the project and its manager if it has one. Only a project's members and manager
  // receive comments on its files. Send from Project Files confirms the manager is still the bot shown in the viewer.
  const placeFor = (bot, src, { managerOnly = false, lang } = {}) => {
    const place = placeOf({ file: src.path, root: src.root, project: src.project });
    const project = place.root === 'project' ? P.get(place.project) : null;
    const manager = P.managerOf(project);
    if (managerOnly && manager !== bot.id) throw Object.assign(new Error(tr(lang, 'The Project Manager changed. Open the file again.')), { status: 409 });
    if (place.root === 'project' && (!project || (!project.bots.includes(bot.id) && manager !== bot.id))) throw Object.assign(new Error("The bot isn't in that project."), { status: 404, state: 'no-project' });
    return { place, project, manager };
  };
  return async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] !== 'bots' || parts[2] !== 'file-comments') return NEXT;
    const bot = B.bots.get(parts[1]);
    if (!bot) return send(res, 404, { error: 'No such bot' });
    if (by !== 'you') return send(res, 403, { error: "Only the owner comments on a bot's file." });
    const store = B.fileComments;
    try {
      if (!parts[3] && m === 'GET') {
        const q = url.searchParams;
        const { place } = placeFor(bot, { path: q.get('path'), root: q.get('root'), project: q.get('project') });
        return send(res, 200, { comments: store.list(bot.id, place) });
      }
      if (!parts[3] && m === 'POST') {
        const body = await readBody(req);
        const { place } = placeFor(bot, body);
        const comment = store.add(bot.id, { ...place, quote: body.quote, before: body.before, after: body.after, text: body.text });
        told(bot.id, store.where(comment));
        return send(res, 201, comment);
      }
      if (parts[3] === 'discard' && !parts[4] && m === 'POST') {
        const body = await readBody(req);
        const { place } = placeFor(bot, body);
        const discarded = store.discard(bot.id, place);
        told(bot.id, store.where(place));
        return send(res, 200, { discarded });
      }
      if (parts[3] === 'send' && !parts[4] && m === 'POST') {
        const body = await readBody(req);
        const { place, project, manager } = placeFor(bot, body, { managerOnly: body.projectFiles === true, lang: req.lang });
        const drafts = store.drafts(bot.id, place);
        if (!drafts.length) return send(res, 409, { error: 'There are no comments to send.' });
        // The message of the chat, as the owner's own: a busy bot has it wait its turn, and past ten of the owner's
        // waiting it is refused. Nothing waits between taking the drafts and marking them sent, so a second send finds none.
        // A project's file is named by its full path on the computer, as the bot knows the project's files (#702).
        const review = manager === bot.id ? { project: project.project, path: place.file } : null;
        const prompt = store.message(project ? `${project.folder}/${place.file}` : place.file, drafts, review);
        let asked;
        try { asked = B.askBot(bot, { prompt, text: prompt, by: 'you', chat: true }); } catch (e) { return send(res, e.status || 429, { error: e.message }); }
        const run = asked.run || asked.queued;
        ctx.asks?.ownerWrote?.(bot.id);
        store.sent(bot.id, drafts.map((c) => c.id), run.id);
        told(bot.id, store.where(place));
        return send(res, 201, { run, comments: store.list(bot.id, place) });
      }
      if (parts[3] && !parts[4] && m === 'PATCH') {
        const body = await readBody(req);
        const comment = store.edit(bot.id, parts[3], body.text);
        told(bot.id, store.where(comment));
        return send(res, 200, comment);
      }
      if (parts[3] && !parts[4] && m === 'DELETE') {
        const gone = store.remove(bot.id, parts[3]);
        told(bot.id, gone);
        return send(res, 200, { ok: true });
      }
    } catch (e) { return send(res, e.status || 500, { error: e.message, ...(e.state ? { state: e.state } : {}) }); }
    return NEXT;
  };
}

module.exports = { create };
