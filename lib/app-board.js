// An app the Chief builds onto the Board, from the owner's ask to the page on the Board (#2226, ADR 354): the questions,
// the one run that builds at a time, the folder it works in, its tools' work (the checks, the publish) and what is said in
// the chat. The record and the prompts are lib/app-builds.js; the run itself is lib/chief.js; the HTTP is lib/routes/apps.js.
//
// Made with what reaches outside it, so that its tests make it with fakes: `builds` (the record), `askClaude` (one short call
// with no tools), `runApp` (the run: lib/chief.js buildApp), `pages` (lib/pages.js), `board` (the owner's Board, to put the
// page on it), `findPage` (one of the Chief's pages), `kit` (lib/site-kit.js), `say` (a message of the Chief's in a chat),
// `appData` (what the app saved), and the settings' words: `language`. `resumeMs`: how long after boot a build that a restart
// stopped goes back in the line.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const apps = require('./app-builds');
const sitesLib = require('./sites');
const { failureOf } = require('./project-board');
const { tr, said } = require('./i18n');
const { ASK_MS } = require('./card-wait');

const PAGES_OF = 'chief'; // the Chief's pages are at a bot's page routes with this id (lib/chief.js PAGES_OF)
const ASKING_MS = 24 * 3600_000; // how long a build waits for the owner's answers before it is let go
const MAX_OPEN = 6; // builds that wait for answers or for their turn, at once
const AUTO_TRIES = 1; // a build that failed in a way that passes is built again this often by itself (#2249)
// The failures that pass: a run that stopped making progress or took too long (its own clock, ADR 360), no answer, the network,
// a busy model. Not a usage limit (failureOf's `limit`), a sign-out or the model's own FAILED:.
const PASSING = ['idle', 'too-long', 'timeout', 'no-answer', 'network', 'busy'];
const READ_MAX = 100_000;
const DATA_MAX = 20_000; // of the app's data, handed to a run that changes it (as a mention hands it, ADR 078)
// Each build's run is kept as a log of its stream-json lines (#2248, ADR 360), as a bot's run is (data/runs/<id>.jsonl), so a
// failed build can be read afterwards: data/app-build-logs/<build id>.jsonl, the newest LOG_KEEP of them, each cut at LOG_MAX.
// The partial messages are left out: the whole message follows each.
const LOG_KEEP = 20;
const LOG_MAX = 2 * 1024 * 1024;
// A run that was ended by its own clock (lib/chief.js buildApp, `endedBy`): silent too long, or too long in all. Its kind is
// `too-long`, not `limit`, which failureOf keeps for a usage limit.
const ENDED = { idle: { kind: 'idle', line: 'It stopped making progress' }, limit: { kind: 'too-long', line: 'Took too long' } };
const refused = (message, status = 400) => Object.assign(new Error(message), { status });

const STARTER = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>App</title>\n<link rel="stylesheet" href="kit/botdot-kit.css">\n</head>\n<body>\n<script src="kit/botdot-kit.js"></script>\n</body>\n</html>\n';

function create({ builds, askClaude, runApp, pages, board, findPage, listApps = () => [], kit, say = () => {}, appData, dataDir, language = () => 'en', emitPage = () => {}, resumeMs = 10_000 }) {
  const root = path.join(dataDir, 'app-builds');
  const logs = path.join(dataDir, 'app-build-logs');
  const folder = (id) => path.join(root, id);
  const runs = new Map(); // a run's key -> { id, dir, tried, published }
  const waiting = []; // the ids that wait for their turn
  let running = null; // { id, key, stop } of the build at work
  const stopped = new Set(); // the builds the owner stopped

  // ---------- the questions ----------

  // A new app: the Chief's questions (one short call with no tools, as a card's, ADR 123), or none when it fails. With none the
  // app is built at once; with some it waits for the owner's answers in the chat it was asked in.
  // The builds that hold a place: one that is built, and one whose questions the owner may still answer (not for ever: ASKING_MS).
  function open() {
    builds.expire(ASKING_MS);
    return builds.list().filter((b) => b.state !== 'failed');
  }
  const full = () => { if (open().length >= MAX_OPEN) throw refused(`${MAX_OPEN} apps are being asked about or built: wait for one of them.`, 409); };

  async function begin({ ask, chatId = null }) {
    const text = String(ask ?? '').trim();
    if (!text) throw refused('Say what the app should do.');
    full();
    const b = builds.add({ ask: text, chatId });
    let got = null;
    try { got = apps.questionsOf(await askClaude(apps.questionsPrompt({ ask: b.ask }), { ms: ASK_MS, what: 'for an app', system: apps.QUESTIONS_SYSTEM })); } catch (e) { console.error(`[apps] ${e.message}`); }
    const now = builds.questions(b.id, got);
    if (!now) return { build: null }; // the owner removed it meanwhile
    if (now.state === 'building') start(b.id);
    return { build: now };
  }

  // The owner's answers (or none, skipped): it builds.
  function answered(id, answers = [], skipped = false) {
    const b = builds.get(id);
    if (!b || b.state !== 'asking') return null;
    const now = builds.building(id, answers, skipped);
    if (now) start(id);
    return now;
  }

  // A change by chat to an app the Chief built: a new version, the data kept. No questions: the owner said what to change.
  function change({ page, ask, chatId = null }) {
    const text = String(ask ?? '').trim();
    if (!text) throw refused('Say what to change.');
    const slug = String(page ?? '').trim().replace(/^pages\//, '');
    let found = null;
    try { found = slug ? findPage(slug) : null; } catch { found = null; }
    if (!found && slug) { // the Chief names an app by its title as often as by its id
      const byTitle = listApps().filter((p) => p.title.trim().toLowerCase() === slug.toLowerCase());
      if (byTitle.length === 1) { try { found = findPage(byTitle[0].slug); } catch { found = null; } }
    }
    const mine = () => listApps().map((p) => `"${p.title}" (${p.slug})`).join(', ') || 'none yet';
    if (!found || found.page.kind !== 'interactive') throw refused(`You have no app "${slug}" on the Board. The Chief's apps: ${mine()}.`, 404);
    if (builds.list().some((b) => b.change?.slug === found.page.slug && b.state !== 'failed')) throw refused(`"${found.page.title}" is being changed already: wait for it.`, 409);
    full();
    const b = builds.add({ ask: text, chatId, change: { slug: found.page.slug, title: found.page.title } });
    builds.questions(b.id, { title: found.page.title, questions: [] });
    start(b.id);
    return builds.get(b.id);
  }

  // The owner's Try again on a build that failed (#2249): the same ask and answers, built anew. Its place in the line is the last.
  function again(id) {
    const b = builds.get(id);
    if (!b) throw refused('That build is gone.', 404);
    if (b.state !== 'failed') throw refused('That build has not failed: it is being built or asked about.', 409);
    full();
    const now = builds.again(id);
    if (now) start(id);
    return now;
  }

  // ---------- the one run at a time ----------

  function start(id) {
    if (waiting.includes(id) || running?.id === id) return;
    waiting.push(id);
    pump();
  }
  function pump() {
    if (running || !waiting.length) return;
    const id = waiting.shift();
    const b = builds.get(id);
    if (!b || b.state !== 'building') return pump();
    running = { id, key: null, stop: null };
    let retry = false;
    runBuild(id).then((r) => { retry = r === 'again'; }, (e) => console.error(`[apps] ${e.message}`)).finally(() => { running = null; if (retry) waiting.push(id); pump(); });
  }

  // The folder the run works in: botdot's kit and a bare index.html, or the files of the version on the Board.
  function seed(dir, b) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    let version = 1;
    let files;
    if (b.change) {
      const { page, site } = findPage(b.change.slug);
      version = site?.current || page.version || 1;
      files = pages.sites.filesOf(PAGES_OF, b.change.slug, version);
    } else {
      files = [{ path: 'index.html', data: Buffer.from(STARTER) }, ...kit.files('html').filter((f) => f.path.startsWith('kit/'))];
    }
    for (const f of files) {
      const target = path.join(dir, ...f.path.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f.data);
    }
    return version;
  }

  // The log of one build's run (LOG_KEEP, LOG_MAX above): write(line) for each line, cut once it is full. Never throws.
  function logOf(id) {
    const file = path.join(logs, `${id}.jsonl`);
    let bytes = 0;
    let cut = false;
    try {
      fs.mkdirSync(logs, { recursive: true });
      // A build tried again (by itself, by Try again, after a restart) writes on in the same log: each try starts with its own line.
      try { bytes = fs.statSync(file).size; } catch { fs.writeFileSync(file, ''); }
      cut = bytes >= LOG_MAX;
      fs.utimesSync(file, new Date(), new Date());
      const old = fs.readdirSync(logs).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f, t: fs.statSync(path.join(logs, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      for (const { f } of old.slice(LOG_KEEP)) fs.rmSync(path.join(logs, f), { force: true });
    } catch (e) { console.error(`[apps] couldn't start the log of ${id}: ${e.message}`); }
    const append = (text) => { try { fs.appendFileSync(file, text); } catch (e) { if (!cut) console.error(`[apps] couldn't write to the log of ${id}: ${e.message}`); cut = true; } };
    return {
      write(ev, last = false) {
        if (cut && !last) return;
        const text = `${JSON.stringify(ev)}\n`;
        const size = Buffer.byteLength(text);
        if (!last && bytes + size > LOG_MAX) { cut = true; append(`${JSON.stringify({ type: 'botdot', cut: true })}\n`); return; }
        bytes += size;
        append(text);
      },
    };
  }

  async function runBuild(id) {
    const b = builds.get(id);
    const key = crypto.randomBytes(16).toString('hex');
    const dir = folder(id);
    const state = { id, dir, tried: null, published: null };
    runs.set(key, state);
    running.key = key;
    const log = logOf(id);
    const watch = apps.watcher();
    const started = Date.now();
    log.write({ type: 'botdot', build: id, ask: b.ask, change: b.change || null, at: new Date(started).toISOString() });
    let model = ''; // the run's model, as Claude Code says it as it starts: kept for a build that fails without an error too
    const onEvent = (ev) => {
      if (ev?.type === 'system' && ev.subtype === 'init' && typeof ev.model === 'string') model = ev.model;
      if (ev?.type !== 'stream_event') log.write(ev);
      const step = apps.stepOf(ev);
      if (step) builds.step(id, step);
      const act = watch(ev);
      if (act) builds.now(id, act);
    };
    let last = '';
    let problem = null;
    try {
      const version = seed(dir, b);
      let changing = null;
      if (b.change) {
        const saved = appData.get(PAGES_OF, b.change.slug);
        changing = { title: b.change.title, slug: b.change.slug, version, data: saved?.data == null ? '' : JSON.stringify(saved.data).slice(0, DATA_MAX) };
      }
      last = await runApp({ build: b, change: changing, key, onEvent, onStart: (stop) => { running.stop = stop; } });
    } catch (e) {
      problem = e;
    } finally {
      runs.delete(key);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`[apps] ${e.message}`); }
    }
    const elapsedMs = Number.isFinite(problem?.elapsedMs) ? problem.elapsedMs : Date.now() - started;
    if (problem?.model) model = problem.model;
    const ended = { type: 'botdot', end: state.published ? 'published' : problem ? 'failed' : 'answered', elapsedMs, ...(problem ? { error: problem.message, endedBy: problem.endedBy || null, stderr: problem.stderr || '' } : {}), model };
    if (stopped.delete(id)) { log.write({ ...ended, end: 'stopped' }, true); return; } // the owner ended it: it is gone
    const now = builds.get(id);
    if (!now) { log.write(ended, true); return; }
    const words = String(last || '').trim();
    if (state.published) { // a run that ended in an error after it published still gave the owner their app
      log.write(ended, true);
      builds.remove(id);
      say(now.chatId, words || tr(language(), 'Done: {title} is on your Board.', { title: state.published.title }), { app: state.published });
      return;
    }
    const failed = words.split('\n').map((x) => x.trim()).filter(Boolean).at(-1)?.match(/^FAILED\b[:\s-]*(.*)$/i);
    const how = problem ? (ENDED[problem.endedBy] || failureOf(problem, 99)) : { kind: failed ? 'failed' : 'unfinished', line: failed?.[1]?.slice(0, 120) || 'The build did not finish' };
    // A failure that passes is built again once by itself, at the end of the line, before the owner hears of it (#2249).
    const retry = PASSING.includes(how.kind) && (now.tries || 0) < AUTO_TRIES && !!builds.again(id, { auto: true });
    // Said in botdot's own log too, with what Claude Code wrote last: the card's line alone cannot tell why (#2248).
    console.error(`[apps] build ${id} failed after ${Math.round(elapsedMs / 1000)} s${model ? ` on ${model}` : ''}: ${how.kind}: ${problem ? problem.message : words.slice(-300) || 'no answer'}${retry ? ' (trying again)' : ''}`);
    log.write({ ...ended, end: 'failed', kind: how.kind, line: how.line, ...(retry ? { again: true } : {}) }, true);
    if (retry) return 'again';
    builds.fail(id, how.line, { elapsedMs, model, kind: how.kind, detail: problem ? problem.stderr || problem.message : words.slice(-2000) });
    say(now.chatId, tr(language(), "The app {title} couldn't be built: {problem}.", { title: now.title || now.change?.title || now.ask.slice(0, 40), problem: said(language(), how.line) }), { app: null, retry: id });
  }

  // The owner ends a build that is going (its run is killed and it is gone), or dismisses one that failed or waits.
  function stop(id) {
    const b = builds.get(id);
    if (!b) return false;
    const i = waiting.indexOf(id);
    if (i >= 0) waiting.splice(i, 1);
    if (running?.id === id) { stopped.add(id); try { running.stop?.(); } catch (e) { console.error(`[apps] ${e.message}`); } }
    builds.remove(id);
    return true;
  }

  // Once at boot: a build that was at work when botdot stopped has no run behind it. It goes back in the line, built anew from
  // its ask and answers, a little after botdot has started (#2249); the folder it worked in is gone.
  function resume() {
    builds.expire(ASKING_MS);
    const ids = builds.interrupted().map((b) => builds.again(b.id, { auto: true, counted: false })?.id).filter(Boolean);
    fs.rm(root, { recursive: true, force: true }, () => {
      if (!ids.length) return;
      const later = () => { for (const id of ids) start(id); };
      if (resumeMs > 0) setTimeout(later, resumeMs).unref?.(); else later();
    });
  }

  // ---------- what the run's tools do ----------

  const listing = (dir) => {
    const out = [];
    const walk = (d, rel) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(d, e.name), r); else if (e.isFile()) out.push({ path: r, data: fs.readFileSync(path.join(d, e.name)) });
      }
    };
    try { walk(dir, ''); } catch { /* the folder is gone: the run has ended */ }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  };
  const hashOf = (files) => crypto.createHash('sha256').update(JSON.stringify(files.map((f) => [f.path, crypto.createHash('sha256').update(f.data).digest('hex')]))).digest('hex');
  const notesOf = (r) => (r.notes.length ? `\nNotes:\n${r.notes.map((n) => `- ${n}`).join('\n')}` : '');

  // One call of the run's tools, by that run's key alone: its folder, and no other. Resolves { text } or throws a refusal.
  async function files(key, { op, path: at = '', content = '', old = '' } = {}) {
    const run = typeof key === 'string' ? runs.get(key) : null;
    if (!run) throw refused("That app's run has ended.", 403);
    const here = () => listing(run.dir);
    if (op === 'list') {
      const list = here();
      return { text: list.length ? list.map((f) => `${f.path} (${f.data.length} bytes)`).join('\n') : 'The folder is empty.' };
    }
    if (run.publishing && op !== 'list' && op !== 'read') throw refused('It is being put on the Board now: wait for that call to answer.', 409);
    if (op === 'read' || op === 'write' || op === 'edit') {
      const clean = sitesLib.cleanPath(String(at));
      if (!clean || !sitesLib.keepable(clean)) throw refused(`"${String(at).slice(0, 60)}" is not a path a page may hold: a plain name, at most 8 folders deep, of a kind a page holds (${Object.keys(sitesLib.TYPES).map((e) => `.${e}`).join(' ')}).`);
      const file = path.join(run.dir, ...clean.split('/'));
      if (op === 'read') {
        let data;
        try { data = fs.readFileSync(file); } catch { throw refused(`There is no ${clean} in the folder. list_app_files shows what is there.`, 404); }
        return { text: data.length > READ_MAX ? `${data.subarray(0, READ_MAX).toString('utf8')}\n\n[cut: the file has ${data.length} bytes]` : data.toString('utf8') };
      }
      if (op === 'edit') { // a change in place (#2249): one piece of text, found once, replaced; the rest of the file stays
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { throw refused(`There is no ${clean} in the folder: write it with write_app_file.`, 404); }
        if (typeof old !== 'string' || !old || typeof content !== 'string') throw refused('old is the text to replace, as it is in the file, and new what goes in its place.');
        const found = text.indexOf(old);
        if (found < 0) throw refused(`${clean} does not hold that text: read it with read_app_file and copy the text exactly.`);
        if (text.indexOf(old, found + 1) >= 0) throw refused(`${clean} holds that text more than once: give more of the text around it.`);
        content = text.slice(0, found) + content + text.slice(found + old.length);
      }
      if (typeof content !== 'string') throw refused('content is the whole text of the file.');
      const others = here().filter((f) => f.path !== clean);
      const bytes = others.reduce((n, f) => n + f.data.length, 0) + Buffer.byteLength(content);
      if (bytes > sitesLib.MAX_BYTES) throw refused(`The folder would take ${(bytes / 1048576).toFixed(1)} MB: a page holds at most ${sitesLib.MAX_BYTES / 1048576} MB.`);
      if (others.length + 1 > sitesLib.MAX_FILES) throw refused(`A page holds at most ${sitesLib.MAX_FILES} files.`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      run.tried = null; // what was tried is not what is there now
      return { text: `${op === 'edit' ? 'Changed' : 'Wrote'} ${clean} (${Buffer.byteLength(content)} bytes).` };
    }
    if (op === 'try') {
      const list = here();
      const r = await apps.check(list);
      run.tried = hashOf(list);
      const text = r.problems.length
        ? `Not ready: ${r.problems.length} problem${r.problems.length === 1 ? '' : 's'}. Fix them, then try_app again:\n${r.problems.map((p) => `- ${p}`).join('\n')}${notesOf(r)}`
        : `It holds together: the files it names are there, the scripts parse, HTTPS and WSS are allowed but live requests are not tested${r.started ? ', and it starts with nothing saved' : ''}.${notesOf(r)}\nPublish it with publish_app.`;
      return { text, ready: !r.problems.length };
    }
    if (op === 'publish') {
      const list = here();
      if (run.published || run.publishing) throw refused('It is on the Board already: end your answer with your message to the owner.');
      if (run.tried !== hashOf(list)) throw refused('Call try_app on these files first: publish_app puts only an app you tried, as it stands now.');
      run.publishing = true; // one publish at a time, and no write or try while it checks: a second call would put the app twice
      try {
        const r = await apps.check(list);
        if (r.problems.length) throw refused(`It is not ready: ${r.problems.join('; ')}.`);
        if (!builds.get(run.id)) throw refused('The owner ended this build.', 409);
        return put(run, list);
      } finally { run.publishing = false; }
    }
    throw refused('Unknown tool.');
  }

  // The app on the Board, from the files that were tried.
  function put(run, list) {
    const b = builds.get(run.id);
    const title = b.change?.title || b.title || String(b.ask || 'App').split(/\s+/).slice(0, 5).join(' ').slice(0, 40);
    const result = pages.publish(PAGES_OF, { ...(b.change ? { page: b.change.slug } : { title, fresh: true }), files: list, sources: String(b.ask || '').slice(0, 300) });
    if (!b.change && !board.pageTile(PAGES_OF, result.page.slug)) board.showPage(PAGES_OF, result.page.slug);
    run.published = { slug: result.page.slug, title: result.page.title, version: result.version };
    builds.published(run.id, result.page.slug);
    try { emitPage({ botId: PAGES_OF, slug: result.page.slug, title: result.page.title, updatedAt: result.page.updatedAt }); } catch (e) { console.error(`[apps] ${e.message}`); }
    return { text: `${result.created ? 'Published' : `Published version ${result.version} of`} "${result.page.title}" and put it on the Board. End your answer with your message to the owner.` };
  }

  // The builds on the Board as the owner reads them: a line of a failure said in their language.
  const views = (lang = language()) => builds.views().map((v) => (v.error ? { ...v, error: said(lang, v.error) } : v));

  return { begin, answered, change, again, start, stop, resume, files, views, builds, folder };
}

module.exports = { create, PAGES_OF };
