// Put the pinned Antigravity CLI where the pilot runs it (ADR 352): download its release archive, check the archive's
// SHA-256 against the pin, take its one executable out and keep it at <runtime volume>/agy/<version>/antigravity.
// Nothing is run from a download that failed the check, and the executable is moved into place only once whole.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const runtime = require('./agy-runtime');

const NAME = 'antigravity';
const BLOCK = 512;
const MAX_BYTES = 300 * 1024 * 1024; // the release is about 60 MB: a download that goes on is not it

// The one regular file of a tar stream named `wanted` (also as ./name), written to `dest`; the rest is read and dropped.
// Returns whether it was found. Only what a release archive holds is understood: ustar entries, no links.
async function extractOne(source, dest, wanted) {
  let pending = Buffer.alloc(0);
  let out = null, left = 0, padding = 0, entry = 0, found = false, ended = false;
  const regular = (flag) => flag === '0' || flag === '\0' || flag === '';
  const name = (header) => {
    const text = (from, to) => header.subarray(from, to).toString('utf8').replace(/\0.*$/s, '');
    const prefix = text(345, 500);
    return (prefix ? `${prefix}/` : '') + text(0, 100);
  };
  const size = (header) => parseInt(header.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim() || '0', 8);
  try {
    for await (const chunk of source) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      for (;;) {
        if (ended) { pending = Buffer.alloc(0); break; }
        if (padding) {
          const skip = Math.min(padding, pending.length);
          pending = pending.subarray(skip); padding -= skip;
          if (padding) break;
        }
        if (left) {
          const take = Math.min(left, pending.length);
          if (take) {
            const part = pending.subarray(0, take);
            if (out) await new Promise((resolve, reject) => out.write(part, (e) => (e ? reject(e) : resolve())));
            pending = pending.subarray(take); left -= take;
          }
          if (left) break;
          if (out) { const done = out; out = null; await new Promise((resolve, reject) => { done.once('error', reject); done.end(resolve); }); }
          padding = (BLOCK - (entry % BLOCK)) % BLOCK; // an entry's data fills whole blocks
          continue;
        }
        if (pending.length < BLOCK) break;
        const header = pending.subarray(0, BLOCK);
        pending = pending.subarray(BLOCK);
        if (header.every((byte) => byte === 0)) { ended = true; continue; }
        const bytes = size(header);
        if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('The archive is not a tar archive.');
        const flag = String.fromCharCode(header[156]);
        if (regular(flag) && path.posix.normalize(name(header)) === wanted) {
          if (found) throw new Error(`The archive holds ${wanted} twice.`);
          found = true;
          out = fs.createWriteStream(dest, { mode: 0o700, flags: 'wx' });
          out.on('error', () => {}); // a failure reaches the write below; an event nobody listens for would end the process
        }
        left = entry = bytes;
        if (!left) padding = 0;
      }
    }
    if (left || (out && !out.writableEnded)) throw new Error('The archive ended early.');
  } finally { out?.destroy(); }
  return found;
}

// Download, check and place the release for this platform. `asset` and `url` are only for the tests; `fetcher` is fetch.
// Returns the executable's path. Does nothing when the pinned release is already in place.
async function ensure({ dir = runtime.home(), platform = process.platform, arch = process.arch, asset = runtime.asset(platform, arch),
  url = asset && `${runtime.RELEASE}/${asset.file}`, fetcher = fetch, timeoutMs = 20 * 60_000, version = runtime.VERSION } = {}) {
  if (!asset) throw new Error(`Antigravity CLI has no release for ${platform} ${arch}.`);
  const folder = path.join(dir, version);
  const target = path.join(folder, NAME);
  const marker = path.join(folder, `${NAME}.sha256`);
  try {
    if (fs.readFileSync(marker, 'utf8').trim() === asset.sha256 && fs.statSync(target).isFile()) { fs.accessSync(target, fs.constants.X_OK); return target; }
  } catch { /* not there yet, or not whole: fetched below */ }
  // The supervisor's umask is 077: the folders are opened to the bots' users explicitly, as their executable is.
  const open = (folder) => { fs.mkdirSync(folder, { recursive: true }); fs.chmodSync(folder, 0o755); };
  open(dir);
  const work = fs.mkdtempSync(path.join(dir, '.download-'));
  try {
    const response = await fetcher(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok || !response.body) throw new Error(`Downloading Antigravity CLI failed with status ${response.status}.`);
    const hash = crypto.createHash('sha256');
    let received = 0;
    const tee = new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > MAX_BYTES) return done(new Error('The Antigravity CLI archive is larger than expected.'));
      hash.update(chunk); done(null, chunk);
    } });
    const gunzip = zlib.createGunzip();
    const extracted = path.join(work, NAME);
    const reading = extractOne(gunzip, extracted, NAME);
    // The extractor reads on to the end of the archive, so that the hash covers all of it.
    await Promise.all([pipeline(Readable.fromWeb(response.body), tee, gunzip), reading]);
    const found = await reading;
    if (hash.digest('hex') !== asset.sha256) throw new Error('The Antigravity CLI archive does not match its pinned SHA-256.');
    if (!found) throw new Error(`The Antigravity CLI archive holds no ${NAME}.`);
    fs.chmodSync(extracted, 0o755);
    open(folder);
    fs.renameSync(extracted, target);
    fs.writeFileSync(marker, `${asset.sha256}\n`, { mode: 0o644 });
    return target;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

// The broker's background download at start (ADR 359): the server starts at once and Google waits for it. A failure leaves the
// marker the server reads (agy-runtime failedMarker) and tries again after `retryMs`; a success removes the marker. The promise is
// the first attempt's, for the tests.
function keep({ fetchIt = ensure, marker = runtime.failedMarker(), retryMs = 30 * 60_000, log = console.error } = {}) {
  let timer = null;
  fs.rmSync(marker, { force: true }); // a new start tries again: the owner is told it is downloading, not that it failed
  const attempt = () => fetchIt().then(() => { fs.rmSync(marker, { force: true }); }, (e) => {
    log(`[agy] The Antigravity CLI is not installed: ${e.message}`);
    try {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.chmodSync(path.dirname(marker), 0o755); // the server's own user reads the marker
      fs.writeFileSync(marker, `${e.message}\n`, { mode: 0o644 });
    } catch (error) { log(`[agy] ${error.message}`); }
    timer = setTimeout(attempt, retryMs);
    timer.unref();
  });
  return { first: attempt(), stop: () => clearTimeout(timer) };
}

module.exports = { ensure, extractOne, keep };
