// Reading a file or a page botdot was given for its text, in a thread of its own (as lib/storage.js's walk), so that the
// server answers meanwhile: a document can take long to read. One read has READ_MS and HEAP_MB; past either it is
// ended, and there is no text.
//
// Pages take turns, AT_ONCE at a time and TURN_MS at most, and so do files (lib/readable-copies.js, from before a file is
// opened): a document that takes long holds up no icon, and many of them take no more memory than that.
const threads = require('node:worker_threads');

const READ_MS = 10_000;
const HEAP_MB = 512;
const TURN_MS = 30_000; // opening a file, taking its bytes and reading them
const AT_ONCE = 2;

// In the thread: what a job asks for.
function readJob({ kind, ext, bytes, base }) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === 'file') return ext === 'pdf' ? require('./pdf-text').pdfText(buf) : require('./office-text').officeText(buf, ext);
  const web = require('./web-text');
  return kind === 'icons' ? web.iconLinks(buf.toString('utf8'), base) : web.pageText(buf.toString('utf8'));
}

// Errors carry `ofFile`: whether the file itself is why there is no text, so that reading it again would end the same.
const failed = (message, ofFile, code) => Object.assign(new Error(message), { ofFile, ...(code ? { code } : {}) });

function inThread(job, { ms = READ_MS, heapMb = HEAP_MB, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    let ended = false;
    let timer = null;
    let w;
    const end = (settle, value) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cut);
      // The next read starts once this one's memory is given back.
      w.terminate().then(() => settle(value), () => settle(value));
    };
    const cut = () => end(reject, failed('Its turn was over.', false));
    try {
      signal?.throwIfAborted();
      w = new threads.Worker(__filename, { workerData: { textJob: job }, transferList: [job.bytes.buffer], env: {}, resourceLimits: { maxOldGenerationSizeMb: heapMb } });
    } catch (e) { reject(failed(e.message, false)); return; }
    // An answer that came while the server itself was busy is taken before the time is said to be up.
    timer = setTimeout(() => setImmediate(() => end(reject, failed('Reading it took too long.', true))), ms);
    signal?.addEventListener('abort', cut, { once: true });
    w.once('message', (m) => (m.error ? end(reject, failed(m.error, true, m.code)) : end(resolve, m.value)));
    w.once('error', (e) => end(reject, failed(e.message, /** @type {any} */ (e).code === 'ERR_WORKER_OUT_OF_MEMORY')));
    w.once('exit', () => end(reject, failed('The reader ended without an answer.', false)));
  });
}

// Runs what it is given AT_ONCE at a time, the rest in the order it came. A turn is over after `ms`, whatever its work
// still waits for: the work's `signal` says so, and the next one starts.
function takeTurns(ms = TURN_MS) {
  let going = 0;
  const waiting = [];
  return async (work) => {
    if (going >= AT_ONCE) await new Promise((resolve) => waiting.push(resolve)); // it is handed the place of one that ended
    else going++;
    const ending = new AbortController();
    let timer;
    const over = new Promise((_, reject) => { timer = setTimeout(() => { ending.abort(); reject(failed('Its turn was over.', false)); }, ms); });
    try { return await Promise.race([work(ending.signal), over]); } finally {
      clearTimeout(timer);
      if (waiting.length) waiting.shift()(); else going--;
    }
  };
}
const pages = takeTurns();
const own = (bytes) => new Uint8Array(bytes); // a copy the thread is given whole: a Buffer may share its memory

// The text of a document (`ext`: pdf or one of office-text.js EXTENSIONS), or null when it has none. It takes
// no turn here: readable-copies.js waits for one before it opens the file. limits: { signal } of that turn;
// { ms, heapMb } for the tests.
const file = (bytes, ext, limits) => inThread({ kind: 'file', ext, bytes: own(bytes) }, limits);
// The icons a page names, and its text (lib/web-text.js).
const icons = (bytes, base) => pages((signal) => inThread({ kind: 'icons', base, bytes: own(bytes) }, { signal }));
const page = (bytes) => pages((signal) => inThread({ kind: 'page', bytes: own(bytes) }, { signal }));

module.exports = { takeTurns, file, icons, page };

if (!threads.isMainThread && threads.workerData?.textJob) {
  try { threads.parentPort.postMessage({ value: readJob(threads.workerData.textJob) }); } catch (e) { threads.parentPort.postMessage({ error: String(e?.message || e), code: e?.code }); }
}
