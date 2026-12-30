// Files: a file attached to a message, and a file sent to be attached (lib/uploads.js).
const { NEXT, send, readBody, drained } = require('./http');
const B = require('../bots');
const fs = require('../principal-fs');
const chief = require('../chief');
const path = require('path');
const { pipeline } = require('stream');
const uploads = require('../uploads');
const fileView = require('../file-view');
const docExport = require('../doc-export');
const docGoogle = require('../doc-google');
const P = require('../projects');
const W = require('../workspace-files');
const { SEAT } = require('../project-folder');
const sitesLib = require('../sites');

const typeOf = (ext) => { const t = fileView.TYPES[ext]; return !t ? 'application/octet-stream' : t.startsWith('text/') ? `${t}; charset=utf-8` : t; };

// A file for the owner to open or save. Downloaded, never shown as a page on botdot's own address (an HTML file from
// a bot could run scripts there); a PDF opens in the browser.
const downloadHeaders = (name, size, cache = 'private, max-age=86400') => {
  const ext = name.split('.').pop().toLowerCase();
  return { 'Content-Type': typeOf(ext), 'Content-Length': size, 'Content-Disposition': `${ext === 'pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`, 'X-Content-Type-Options': 'nosniff', ...(ext === 'pdf' ? {} : { 'Content-Security-Policy': "sandbox; default-src 'none'" }), 'Cache-Control': cache };
};
// cache: 'no-store' for a file that may change under the same address (a path in a bot's folder).
// Sent to the length its headers say, also when the file grows meanwhile. The answer starts with the file's first bytes:
// a file that is gone or can't be read by then is answered as gone; one that fails later ends the connection.
function download(res, file, name, cache) {
  const gone = () => send(res, 404, { error: 'This file is gone.', state: 'gone' });
  let size;
  try { ({ size } = fs.statSync(file)); } catch { return gone(); }
  const headers = downloadHeaders(name, size, cache);
  if (!size) { res.writeHead(200, headers); return res.end(); }
  const from = fs.createReadStream(file, { end: size - 1 });
  from.once('error', () => { if (!res.headersSent) gone(); });
  from.once('readable', () => {
    if (res.destroyed) return from.destroy(); // the owner left
    res.writeHead(200, headers);
    pipeline(from, res, () => {});
  });
}

// The document viewer (#251, lib/file-view.js): with ?view=1 a file comes as JSON for the apps to draw, its text
// cut at 1 MB and 1,000 lines; with ?stat=1 the same without its text. Else it downloads, as before.
const viewAsked = (url) => url.searchParams.has('view') || url.searchParams.has('stat');
// `place` (a path in a reply, #2117): where the file really is, `{ root: "server", path }` in the bot's folder, `{ root: "project",
// project, path }` in the folder of a project the bot is in, `{ root: "computer" }` anywhere else: the same file has one place
// however it was named, so the apps keep its comments (ADR 329) under one.
async function sendView(res, url, file, name, { folder = false, place = null } = {}) {
  const { view, head, size } = await fileView.readView(file, name, { text: !url.searchParams.has('stat') });
  return send(res, 200, { ...(await withPreview(res, name, view, head, size, folder ? () => localFolder(file) : null)), ...(place ? { place } : {}) });
}
// An HTML file shown rendered (ADR 281, amending ADR 072): the view of an .html or .htm file read whole (at most 1 MB)
// gets `preview: { frame, expires }`, the address of a copy of those bytes on the sandbox's own address, signed for the
// owner for a short while. Only where the front door names that address and the account; the answer is otherwise what
// it was, the file's text. The copy is kept by hash in a folder of botdot's own (lib/sites.js), never read from the bot's.
// With `folder` (ADR 282), a function that reads the files of the HTML file's own folder, the copy is that folder's
// allowed files as one bundle, `preview.bundle` true, so what the page loads from beside it is served too; a folder that
// is over the limits, holds a link, or can't be read leaves the one file, as it was.
async function withPreview(res, name, view, bytes, size, folder = null) {
  if (view.kind !== 'text' || view.text == null || !/\.html?$/i.test(name) || size > sitesLib.PREVIEW_MAX || bytes.length !== size) return view;
  const origin = res.req && sitesLib.sitesOrigin(res.req);
  const account = String(res.req?.headers['x-botdot-account'] || '');
  if (!origin || !/^[a-z][a-z0-9-]{1,23}$/.test(account)) return view;
  // A copy that can't be kept (a full disk, an unwritable folder) is no preview: the file's source, as before.
  try {
    let hash;
    const files = folder && sitesLib.previewBundle(await folder().catch(() => null), name, bytes);
    // A bundle that can't be kept leaves the one file, as a folder that can't be read does.
    if (files) { try { hash = B.pages.sites.putBundle(files); } catch (e) { console.error(`An HTML file's folder couldn't be kept: ${e.message}`); } }
    if (hash) {
      const { token, expires } = sitesLib.signBundle(hash, name);
      return { ...view, preview: { frame: sitesLib.frameUrl(origin, account, token, B.pages.sites.frameNameOf(hash, name)), expires, bundle: true } };
    }
    const { token, expires } = sitesLib.signPreview(B.pages.sites.putPreview(bytes));
    return { ...view, preview: { frame: sitesLib.frameUrl(origin, account, token), expires } };
  } catch (e) { console.error(`An HTML file's preview couldn't be kept: ${e.message}`); return view; }
}
// The files of the folder an HTML file is in, on this server (a bot's workspace or a project's folder): what the bundle
// reads (lib/file-view.js readFolder). `uploads/`, where files handed to a bot pile up, is no site's folder.
async function localFolder(file) {
  const dir = path.dirname(file);
  if (path.basename(dir) === 'uploads') return null;
  return fileView.readFolder(dir, { maxFiles: sitesLib.MAX_FILES, maxBytes: sitesLib.MAX_BYTES, keep: sitesLib.keepable });
}
// The same on the account's computer, `dir` the folder there (inside `roots`): readied as box (lib/file-view.js
// folderScript: where it really is, how many files and how large), then packed as publish_interactive_page packs a folder,
// a tar made by box, in which a link refuses the whole folder (lib/sites.js untar).
async function computerFolder(seat, dir, roots) {
  const r = await B.computers.folder(seat.id).shell({ command: fileView.folderScript(dir, roots ? { roots } : {}), timeoutSeconds: 30 });
  if (r.code !== 0) return null;
  const packed = await B.computers.folder(seat.id).pack({ path: fileView.folderAnswer(r.stdout) });
  return packed.code === 0 && packed.tar ? sitesLib.untar(Buffer.from(packed.tar, 'base64')) : null;
}
const refusal = (res, e) => send(res, e.status || 500, { error: e.message, ...(e.state ? { state: e.state } : {}), ...(e.appError ? { code: e.code } : {}) });

// A file a path in a bot's reply names (#251): GET /api/bots/<id>/path?path=<path>[&view=1|&stat=1]. A path relative
// to the bot's workspace is read here (a bare name not at its top: fileView.findByName); /home/box/…, ~/… and
// /workspace/… on the account's computer, as box, only while it runs: a computer that is off answers 409
// { state: 'computer-off' } and is not started for it.
// A team bot names its project's files relative to the project's folder, or by their full path there (#702): a
// relative path found nowhere here is looked for in the bot's folder on the computer while it runs, then in the folder
// of each project the bot is in, which is read from botdot's own seat there and started for it, as the project's Files.
async function pathRoute(res, url, bot) {
  let place;
  try { place = fileView.placeOf(url.searchParams.get('path')); } catch (e) { return refusal(res, e); }
  const name = path.posix.basename(place.path);
  const projects = P.ofBot(bot.id);
  if (place.where === 'workspace') {
    const ws = path.join(B.WORKSPACES_DIR, bot.id);
    let file;
    let rel = place.path;
    try { file = fileView.inWorkspace(ws, place.path); } catch (e) {
      // A bare name for a file handed over or made in a folder (#543): the bot names it as it reads it.
      const found = e.state === 'gone' && fileView.findByName(ws, place.path);
      if (found) {
        try { file = fileView.inWorkspace(ws, found); rel = found; } catch (e2) { return refusal(res, e2); }
      } else if (e.state !== 'gone') return refusal(res, e);
    }
    if (file) return viewAsked(url) ? sendView(res, url, file, name, { folder: true, place: { root: 'server', path: rel } }) : download(res, file, name, 'no-store');
    return elsewhere(res, url, bot, place.path, projects);
  }
  const inside = (p) => place.path.startsWith(`${p.folder}/`);
  const project = projects.find(inside) || P.list().find((p) => inside(p) && P.managerOf(p) === bot.id);
  if (project) {
    try { await B.projectFolder.on(); } catch (e) { return send(res, 502, { error: `The computer couldn't start: ${e.message}` }); }
    return computerFile(res, url, PROJECT_SEAT, place.path, [project.folder], { root: 'project', project: project.name, path: place.path.slice(project.folder.length + 1) });
  }
  if (!hasFolder(bot)) return send(res, 404, { error: 'This file is gone.', state: 'gone' });
  return computerFile(res, url, bot, place.path, undefined, { root: 'computer' });
}
const PROJECT_SEAT = { id: SEAT, computer: 'linux' };

// A relative path not in the bot's workspace: the first of its folder on the computer (while that runs), its
// projects' folders (started for it) and then, while the account's computer already runs, the other projects' folders
// that holds it, else 404. A bot names a file a teammate wrote in a project it is not on; the owner is the only
// reader and may open every folder in Files. A folder that can't be read for it (a link out, a folder of that name)
// is skipped in the other projects, as nothing it holds is the bot's.
async function elsewhere(res, url, bot, rel, projects) {
  const places = [];
  let away = false; // the bot's folder is on the own PC and it is away: a file found nowhere else may be there (ADR 334)
  if (hasFolder(bot)) {
    if ((await B.computers.inspect(bot.id).catch(() => ({ state: 'none' }))).state === 'running') places.push({ seat: bot, root: W.computerRoot(bot.id), at: { root: 'computer' } });
    else away = bot.computer === 'own';
  }
  if (projects.length) {
    try { await B.projectFolder.on(); } catch (e) { return send(res, 502, { error: `The computer couldn't start: ${e.message}` }); }
    for (const p of projects) places.push({ seat: PROJECT_SEAT, root: p.folder, at: { root: 'project', project: p.name, path: rel } });
  }
  const own = new Set(projects.map((p) => p.name));
  const others = P.list().filter((p) => !own.has(p.name));
  if (others.length && (await B.computers.inspect(SEAT).catch(() => ({ state: 'none' }))).state === 'running') {
    for (const p of others) {
      const at = P.managerOf(p) === bot.id ? { root: 'project', project: p.name, path: rel } : { root: 'computer' };
      places.push({ seat: PROJECT_SEAT, root: p.folder, skip: true, at });
    }
  }
  for (const at of places) {
    let got;
    try { got = await computerRead(at.seat, `${at.root}/${rel}`, [at.root]); } catch (e) {
      if (e.state === 'gone' || at.skip) continue;
      return refusal(res, e);
    }
    return sendComputerFile(res, url, path.posix.basename(rel), got, () => computerFolder(at.seat, path.posix.dirname(`${at.root}/${rel}`), [at.root]), at.at);
  }
  if (away) return send(res, 409, { error: B.ownPcAway(res.req?.lang), state: 'pc-away' });
  return send(res, 404, { error: 'This file is gone.', state: 'gone' });
}

// The account's computer, for a bot that uses it, only while it runs: false once it has answered why not. Never
// started for a read.
async function computerOn(res, bot, words = 'The computer is off. Start it to open the file.', { upload } = {}) {
  if (!inFiles(bot)) { send(res, 404, { error: "This bot doesn't use the computer.", state: 'no-computer' }); return false; }
  if (!(await B.computers.folder(bot.id).on())) {
    // The front door can still be writing the upload to this socket. Discard the body without saving it
    // before replying, so that closing the socket does not lose the 409 on its way back.
    if (upload && !upload.destroyed) await drained(upload, W.MAX_BYTES);
    // The owner's own PC is away (ADR 334): said, with nothing read from this machine and nothing to start from here.
    if (bot.computer === 'own') {
      send(res, 409, { error: B.ownPcAway(res.req?.lang), state: 'pc-away' });
    } else send(res, 409, { error: words, state: 'computer-off' });
    return false;
  }
  return true;
}
// Whether the bot has a folder of its own on a computer: the account's, or the owner's own PC (ADR 334, where a project's
// folder is not: it is on the account's computer, reached from PROJECT_SEAT).
const hasFolder = (bot) => bot.computer === 'linux' || bot.computer === 'own';
// Whether Files has its folder there: on the Boat PC too (#1747), where a path a bot wrote is not looked for.
const inFiles = (bot) => hasFolder(bot) || bot.computer === 'boat';
// What the owner is told when botdot's script did not do its work in the bot's folder: why the Boat PC took nothing
// (lib/boat.js whyOf), else that it failed there.
function undone(res, r, error = "Couldn't do it on the computer.") {
  if (r.why === 'off') return send(res, 409, { error: 'The computer is off. Start it and try again.', state: 'computer-off' });
  if (r.why === 'key') return send(res, 502, { error: "boat.dev didn't accept the key of this Boat PC, so nothing was done there. The key is in Settings → Computer, or with the admin.", state: 'boat-key' });
  if (r.why === 'unreachable') return send(res, 502, { error: "The Boat PC can't be reached right now. Try again in a moment.", state: 'boat-unreachable' });
  return send(res, 502, { error });
}

// A file on the account's computer, `file` its absolute path there: read as box, inside `roots` (file-view.js
// computerScript), as JSON for the viewer or whole up to 1 MB.
async function computerFile(res, url, bot, file, roots, place = null) {
  if (!(await computerOn(res, bot))) return;
  let got;
  try { got = await computerRead(bot, file, roots); } catch (e) { return e.undone ? undone(res, e.undone) : refusal(res, e); }
  return sendComputerFile(res, url, path.posix.basename(file), got, () => computerFolder(bot, path.posix.dirname(file), roots), place);
}
// { size, at, bytes } of `file` on the computer, read from `seat`'s, or a thrown refusal (state 'gone' when nothing is there).
async function computerRead(seat, file, roots) {
  const r = await B.computers.folder(seat.id).shell({ command: fileView.computerScript(file, roots ? { roots } : {}), timeoutSeconds: 30 });
  if (r.code !== 0 && r.why) throw Object.assign(new Error('not reached'), { undone: r });
  if (r.code !== 0) throw fileView.refused("Couldn't read it on the computer.", 502, 'failed');
  return fileView.computerAnswer(r.stdout);
}
async function sendComputerFile(res, url, name, got, folder = null, place = null) {
  const whole = got.size <= got.bytes.length;
  if (viewAsked(url)) {
    const v = fileView.viewOf(name, got.bytes, got.size, got.at, { text: !url.searchParams.has('stat') });
    // Over the cap it can't be brought out whole: its text shows cut, anything else not at all.
    return send(res, 200, { ...(whole ? await withPreview(res, name, v, got.bytes, got.size, folder) : { ...v, downloadable: false, ...(v.kind === 'image' ? { kind: 'none' } : {}) }), ...(place ? { place } : {}) });
  }
  if (!whole) return send(res, 413, { error: 'Too large to bring out of the computer: at most 1 MB.' });
  res.writeHead(200, downloadHeaders(name, got.bytes.length, 'no-store'));
  return res.end(got.bytes);
}

// A file the owner sent in a Chief chat or a group (#268): GET /api/chief/chats/<id>/uploads/<name> and
// /api/group-chats/<id>/uploads/<name>[?view=1|&stat=1]. find(name) gives { dir, file, name } only for a file a
// message of that chat lists (lib/chief.js, lib/group-chat.js ownerFile): no free path, and a link out of its folder
// is refused. The owner's alone. The Chief may rewrite a file in its folder: never kept by the browser.
function ownerUpload(res, url, by, raw, find) {
  if (by !== 'you') return send(res, 403, { error: "Only the owner opens the files they sent." });
  let name = '';
  try { name = decodeURIComponent(raw); } catch { /* no such file */ }
  const f = name && !name.includes('/') ? find(name) : null;
  if (!f) return send(res, 404, { error: 'That file is gone.', state: 'gone' });
  let file;
  try { file = fileView.inWorkspace(f.dir, f.file); } catch (e) { return refusal(res, e); }
  return viewAsked(url) ? sendView(res, url, file, f.name) : download(res, file, f.name, 'no-store');
}

function create(ctx) {
  return async function routes(req, res, url, { parts, m, by }) {
    // A file a bot attached to its reply: /api/files/<runId>/<name>. Only files the run lists.
    if (parts[0] === 'files' && parts.length === 3 && m === 'GET') {
      const run = B.readMeta(parts[1]);
      let name = '';
      try { name = decodeURIComponent(parts[2]); } catch { /* no such file */ }
      const f = run?.files?.find((x) => x.name === name);
      const file = f && B.outbox.find(run.id, f.name);
      if (!file) return send(res, 404, { error: 'That file is gone (files are kept for 90 days).', state: 'gone' });
      return viewAsked(url) ? sendView(res, url, file, f.name) : download(res, file, f.name);
    }
    if (parts[0] === 'bots' && parts[2] === 'path' && parts.length === 3 && m === 'GET') {
      const bot = B.bots.get(parts[1]);
      if (!bot) return send(res, 404, { error: 'No such bot' });
      if (by !== 'you') return send(res, 403, { error: "Only the owner opens a bot's files." });
      return pathRoute(res, url, bot);
    }
    // A file attached to a message: the raw body, its name in X-File-Name. ?to=bot:<id>, ?to=chief or, for a
    // message in a group, ?to=group:<id>: kept once in the group's own folder, which no bot reads, and copied into
    // the workspace of each member whose turn on that message starts (ADR 020). The owner's alone (CHIEF_ROUTES).
    if (parts[0] === 'uploads' && m === 'POST') {
      const to = url.searchParams.get('to') || '';
      let workspace;
      if (to === 'chief') workspace = chief.WORKDIR;
      else if (to.startsWith('bot:') && B.bots.get(to.slice(4))) workspace = path.join(B.WORKSPACES_DIR, to.slice(4));
      else if (to.startsWith('group:') && B.groups.get(to.slice(6))) { workspace = B.groups.filesDir(to.slice(6)); fs.mkdirSync(workspace, { recursive: true, mode: 0o700 }); }
      else return send(res, 400, { error: 'Say where the file goes' });
      let name = 'file';
      try { name = decodeURIComponent(String(req.headers['x-file-name'] || 'file')); } catch { /* keep the default */ }
      return send(res, 201, await uploads.save(req, workspace, name));
    }
    // Google Docs (#351): GET says whether it is connected, POST { title, text } saves a new Google Doc and answers
    // { id, url, title }. The owner's tap is the OK (ADR 047); the Chief has no route here.
    if (parts[0] === 'export' && parts[1] === 'google-docs' && parts.length === 2 && (m === 'GET' || m === 'POST')) {
      if (by !== 'you') return send(res, 403, { error: 'Only the owner saves a document.' });
      try {
        return send(res, 200, m === 'GET' ? await docGoogle.status(B.connectors) : await docGoogle.save(B.connectors, await readBody(req, 3e6), { ask: require('../dresser').askClaude }));
      } catch (e) { return refusal(res, e); }
    }
    // A reply or a Markdown file as a document (#348): POST /api/export { title, text, format } answers the file. The
    // owner's alone: the Chief has no route here (CHIEF_ROUTES).
    if (parts[0] === 'export' && parts.length === 1 && m === 'POST') {
      if (by !== 'you') return send(res, 403, { error: 'Only the owner exports a document.' });
      let doc;
      try { doc = await docExport.exportDoc(await readBody(req, 3e6)); } catch (e) { return refusal(res, e); }
      res.writeHead(200, { 'Content-Type': doc.type, 'Content-Length': doc.body.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Cache-Control': 'no-store' });
      return res.end(doc.body);
    }
    return NEXT;
  };
}

module.exports = { create, download, downloadHeaders, viewAsked, sendView, ownerUpload, computerOn, computerFile, refusal, undone, hasFolder, inFiles, PROJECT_SEAT };
