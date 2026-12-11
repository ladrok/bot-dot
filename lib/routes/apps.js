// The apps the Chief builds onto the Board (#2226, ADR 354; docs/api.md, "App builds"): /api/app-builds…. The Chief's tools
// ask one (build_app, in a turn the owner started), answer its questions in words, or change an app (change_app); the run that
// builds uses the folder routes (…/run) with the key of that run alone; the owner stops a build or dismisses a failed one.
// The lifecycle is lib/app-board.js; this route only reaches it over HTTP.
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const feed = require('../events');
const chief = require('../chief');
const appsLib = require('../app-builds');
const appBoard = require('../app-board');

let board = null; // lib/app-board.js, made by create()
const views = (lang) => (board ? board.views(lang) : []);

function create(ctx) {
  const builds = appsLib.create({ dataDir: B.DATA_DIR, emit: (type, data) => feed.emit(type, data) });
  board = appBoard.create({
    builds, dataDir: B.DATA_DIR,
    askClaude: (prompt, opts) => require('../dresser').askClaude(prompt, opts),
    runApp: (run) => chief.buildApp(run),
    pages: B.pages, board: ctx.board, kit: require('../site-kit'), appData: B.pages.appData,
    findPage: (slug) => chief.findPage(slug),
    listApps: () => chief.listPages().filter((p) => p.kind === 'interactive'),
    say: (chatId, text, extra) => chief.postApp(chatId, text, extra?.app, extra?.retry),
    language: () => B.settings.get().language,
    emitPage: (page) => feed.emit('page', page),
  });
  chief.appsWith({
    open: (id) => builds.get(id),
    answered: (id, answers, skipped) => board.answered(id, answers, skipped),
    again: (id) => board.again(id),
  });
  board.resume();

  return async function routes(req, res, url, { parts, m, by, standing, chiefChat }) {
    if (parts[0] !== 'app-builds') return NEXT;
    const owner = by === 'you';
    const fail = (e) => send(res, e.status || 500, { error: e.message });
    // What the Chief does for the owner: only in a turn the owner started by writing to it.
    const ownersTurn = () => by === 'chief' && standing?.()?.startedBy === 'owner';
    const refuseTurn = () => send(res, 403, { error: 'Not done: you build or change an app only in a turn the user started by writing to you. Nothing was built. Say what you would have done; the user can ask for it.' });
    try {
      // The run that builds: its folder's tools, by its own key (lib/mcp-server.js BOT_DOT_APP).
      if (parts[1] === 'run' && !parts[2] && m === 'POST') {
        const key = req.headers['x-app-key'];
        if (by !== 'chief' || typeof key !== 'string') return send(res, 403, { error: "That app's run has ended." });
        const r = await board.files(key, (await readBody(req)) || {});
        return send(res, 200, { ok: true, ...r });
      }
      // A new app: its questions (one short call), or the build at once when there are none.
      if (!parts[1] && m === 'POST') {
        if (!ownersTurn()) return refuseTurn();
        const body = (await readBody(req)) || {};
        const { build } = await board.begin({ ask: body.ask, chatId: chiefChat });
        if (!build) return send(res, 200, { ok: true, state: 'gone', note: 'The owner removed it meanwhile.' });
        if (build.state === 'asking') {
          // The questions are the reply's card, in the chat this call comes from. With no turn to draw them on, it builds as it is.
          if (!chief.appAsked(chiefChat, { id: build.id, questions: build.questions })) {
            board.answered(build.id, [], true);
            return send(res, 200, { ok: true, app: build.id, state: 'building', note: 'It is being built from the ask alone: say so in one line. The Board shows a Building card; when it is done, botdot writes to the owner here.' });
          }
          return send(res, 200, { ok: true, app: build.id, state: 'asking', note: 'The owner sees your questions about the app as a card under your reply. Say one short line that you need a few quick answers, and stop. Do not write the questions yourself, and do not call build_app again: botdot builds it when they answer.' });
        }
        return send(res, 200, { ok: true, app: build.id, state: 'building', note: 'No questions: it is being built now. Say so in one line. The Board shows a Building card; when it is done, botdot writes to the owner here.' });
      }
      // The owner answered the questions in words, not on the card: the Chief hands them on.
      if (parts[1] === 'answer' && !parts[2] && m === 'POST') {
        if (!ownersTurn()) return refuseTurn();
        const body = (await readBody(req)) || {};
        const build = builds.get(String(body.app ?? ''));
        if (!build || build.state !== 'asking') return send(res, 404, { error: `There is no app "${String(body.app ?? '').slice(0, 20)}" waiting for answers.` });
        const text = String(body.answers ?? '').slice(0, 2000);
        const marked = appsLib.answersOf(build.questions || [], text);
        const answers = marked.length ? marked : text.trim() ? [{ q: 'The owner\'s answers, in their words', a: text.trim() }] : [];
        board.answered(build.id, answers, !answers.length);
        return send(res, 200, { ok: true, app: build.id, state: 'building', note: 'It is being built with their answers: say so in one line.' });
      }
      // A change to an app of the Chief's: a new version, the data kept.
      if (parts[1] === 'changes' && !parts[2] && m === 'POST') {
        if (!ownersTurn()) return refuseTurn();
        const body = (await readBody(req)) || {};
        const b = board.change({ page: body.app, ask: body.change, chatId: chiefChat });
        return send(res, 200, { ok: true, app: b.id, state: 'building', note: `Changing "${b.change.title}" as a new version, its saved data kept. Say so in one line. The Board shows a Building card; when it is done, botdot writes to the owner here.` });
      }
      // Try again on a build that failed (#2249): the owner's, on its Building card (`POST /api/app-builds/:id/again`), or the
      // Chief's in a turn the owner started (`POST /api/app-builds/again`, `app` or else the chat's newest failed build).
      if (m === 'POST' && ((parts[2] === 'again' && !parts[3] && parts[1]) || (parts[1] === 'again' && !parts[2]))) {
        let id = parts[1] === 'again' ? null : parts[1];
        if (id ? !owner : !ownersTurn()) return id ? send(res, 403, { error: 'Only the owner can do that.' }) : refuseTurn();
        if (!id) {
          const body = (await readBody(req)) || {};
          id = String(body.app ?? '').trim() || builds.list().filter((b) => b.state === 'failed' && b.chatId === chiefChat).at(-1)?.id;
          if (!id) return send(res, 404, { error: 'No app failed to be built in this chat: there is nothing to try again.' });
        }
        const b = board.again(id);
        return send(res, 200, { ok: true, app: b.id, state: b.state, ...(by === 'chief' ? { note: 'It is being built again with the same ask and answers. Say so in one line. The Board shows a Building card; when it is done, botdot writes to the owner here.' } : {}) });
      }
      // The owner stops a build that is going, or dismisses a failed one.
      if (parts[1] && !parts[2] && m === 'DELETE') {
        if (!owner) return send(res, 403, { error: 'Only the owner can do that.' });
        if (!board.stop(parts[1])) return send(res, 404, { error: 'That build is gone.' });
        return send(res, 200, { ok: true });
      }
    } catch (e) {
      return fail(e);
    }
    return NEXT;
  };
}

module.exports = { create, views };
