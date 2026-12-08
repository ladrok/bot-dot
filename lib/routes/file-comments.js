// Comments on a bot's file (ADR 329, #2109): GET /api/bots/<id>/file-comments?path=<file> lists a file's comments;
// POST adds a draft { path, quote, before, after, text }; PATCH /file-comments/<cid> { text } changes a draft's words;
// DELETE /file-comments/<cid> deletes one; POST /file-comments/discard { path } deletes every draft of a file;
// POST /file-comments/send { path } sends every draft of a file to the bot as one message in its chat. The owner's alone:
// the bot answers through its own tool (lib/routes/self.js, `file-comment`).
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const feed = require('../events');

function create(ctx) {
  const told = (botId, file) => feed.emit('file_comments', { botId, file });
  return async function routes(req, res, url, { parts, m, by }) {
    if (parts[0] !== 'bots' || parts[2] !== 'file-comments') return NEXT;
    const bot = B.bots.get(parts[1]);
    if (!bot) return send(res, 404, { error: 'No such bot' });
    if (by !== 'you') return send(res, 403, { error: "Only the owner comments on a bot's file." });
    const store = B.fileComments;
    try {
      if (!parts[3] && m === 'GET') return send(res, 200, { comments: store.list(bot.id, url.searchParams.get('path')) });
      if (!parts[3] && m === 'POST') {
        const body = await readBody(req);
        const comment = store.add(bot.id, { file: body.path, quote: body.quote, before: body.before, after: body.after, text: body.text });
        told(bot.id, comment.file);
        return send(res, 201, comment);
      }
      if (parts[3] === 'discard' && !parts[4] && m === 'POST') {
        const body = await readBody(req);
        const discarded = store.discard(bot.id, body.path);
        told(bot.id, String(body.path).trim());
        return send(res, 200, { discarded });
      }
      if (parts[3] === 'send' && !parts[4] && m === 'POST') {
        const body = await readBody(req);
        const file = String(body.path ?? '').trim();
        const drafts = store.drafts(bot.id, file);
        if (!drafts.length) return send(res, 409, { error: 'There are no comments to send.' });
        // The message of the chat, as the owner's own: a busy bot has it wait its turn, and past ten of the owner's
        // waiting it is refused. Nothing waits between taking the drafts and marking them sent, so a second send finds none.
        const prompt = store.message(file, drafts);
        let asked;
        try { asked = B.askBot(bot, { prompt, text: prompt, by: 'you', chat: true }); } catch (e) { return send(res, e.status || 429, { error: e.message }); }
        const run = asked.run || asked.queued;
        ctx.asks?.ownerWrote?.(bot.id);
        store.sent(bot.id, drafts.map((c) => c.id), run.id);
        told(bot.id, file);
        return send(res, 201, { run, comments: store.list(bot.id, file) });
      }
      if (parts[3] && !parts[4] && m === 'PATCH') {
        const body = await readBody(req);
        const comment = store.edit(bot.id, parts[3], body.text);
        told(bot.id, comment.file);
        return send(res, 200, comment);
      }
      if (parts[3] && !parts[4] && m === 'DELETE') {
        const gone = store.remove(bot.id, parts[3]);
        told(bot.id, gone.file);
        return send(res, 200, { ok: true });
      }
    } catch (e) { return send(res, e.status || 500, { error: e.message }); }
    return NEXT;
  };
}

module.exports = { create };
