// @ts-check
// The botdot end of the connector's call 7, a byte stream to a loopback port of the own PC, both ways, with a half-close
// (ADR 335, #2125). It is what the owner's viewer reaches a bot's websockify through: the child process the account's
// computer's viewer pipes through (`docker exec … python3`) has a stdin, a stdout, kill() and 'close', and so does this,
// so server.js's screenSocket and the facade carry both in one shape.
//
// The messages, after the call `{ type: "call", id, op: "stream", port, window }` is answered `{ type: "result", id,
// opened: true, window }` (or `{ error }` when nothing listens), all of them with the call's id:
//   { type: "data", id, data }     up to PIECE bytes (base64) of the stream
//   { type: "half", id }           the sender will send no more (a shutdown of its write side); the other way goes on
//   { type: "end", id, error? }    the stream is over, whatever was not read is lost
//   { type: "credit", id, bytes }  the receiver has handed that many bytes of what it got on: the sender may send as many
// Each side may have at most `window` bytes sent and not yet credited, so a slow reader stops its writer after one window,
// and one screen can't fill the memory of this server or the PC (the connector holds the same bound on its side).
const { EventEmitter } = require('node:events');
const { Readable, Writable } = require('node:stream');

const WINDOW = 256 * 1024;
const PIECE = 32 * 1024;
// What may sit in the stdout's buffer before the credit stops: a viewer that reads slowly holds back its PC.
const BUFFER = 64 * 1024;
const MAX_STREAMS = 8;
// How long the PC's port has to close its side after the viewer closed its own: a websockify does at once, and a port that
// never does is not waited for for ever.
const HALF_GRACE_MS = 15_000;

/**
 * @param {{ send: (message: object) => void, window?: number, graceMs?: number }} o
 *   send: sends one message of this stream (the caller adds the call's id).
 */
function create({ send, window = WINDOW, graceMs = HALF_GRACE_MS }) {
  const pipe = /** @type {any} */ (new EventEmitter());
  pipe.done = false; // closed: 'close' follows at once, with `why` set when something ended it
  let credit = 0; // bytes the PC will still take, from the window it opened with
  let opened = false;
  let closed = false;
  let peerHalf = false; // the PC will send no more
  let sentHalf = false;
  let uncredited = 0; // bytes taken from the PC and handed on (read), not yet credited back
  let inFlight = 0; // bytes the PC sent and botdot has not credited back: never more than `window`, or the stream ends
  /** @type {(() => void)[]} */
  let waiting = [];
  const wake = () => { const w = waiting; waiting = []; for (const f of w) f(); };

  function close(why) {
    if (closed) return;
    closed = true;
    pipe.done = true;
    pipe.why = why;
    wake();
    stdout.destroy();
    stdin.destroy();
    // Not an 'error': a stream that ends has nothing to throw. The reader of 'close' reads `why`.
    queueMicrotask(() => pipe.emit('close', why ? 1 : 0, null));
  }
  const refuse = (why) => { try { send({ type: 'end', error: why }); } catch { /* the link is gone */ } close(why); };
  // Both ways are done and the viewer has read what the PC sent: the stream is over.
  const settle = () => { if (peerHalf && sentHalf && stdout.readableEnded) close(); };

  // What the PC sent, to the viewer. The PC's credit is given back as the viewer's side takes it: a Readable asks for more
  // (_read) only while its buffer is below BUFFER, so a viewer that does not read holds the PC back after one window.
  const stdout = new Readable({
    highWaterMark: BUFFER,
    read() {
      if (!uncredited || closed) return;
      const bytes = uncredited;
      uncredited = 0;
      inFlight -= bytes;
      send({ type: 'credit', bytes });
    },
  });
  // What the viewer sent, to the PC, waiting for the stream to open and for the PC's credit.
  const stdin = new Writable({
    highWaterMark: PIECE,
    write(chunk, _enc, done) {
      let at = 0;
      const next = () => {
        if (closed || at >= chunk.length) return done();
        if (!opened || credit <= 0) { waiting.push(next); return; }
        const n = Math.min(PIECE, credit, chunk.length - at);
        credit -= n;
        send({ type: 'data', data: chunk.subarray(at, at + n).toString('base64') });
        at += n;
        next();
      };
      next();
    },
    final(done) {
      // After every write that came before it: no more from the viewer.
      const go = () => {
        if (closed) return done();
        if (!opened) { waiting.push(go); return; }
        sentHalf = true;
        send({ type: 'half' });
        done();
        settle();
        if (!closed && !peerHalf) setTimeout(() => { if (!closed && !peerHalf) pipe.kill(); }, graceMs).unref();
      };
      go();
    },
  });
  stdin.on('error', () => {});
  stdout.on('error', () => {});
  stdout.on('end', settle);

  Object.assign(pipe, {
    stdin, stdout,
    // The viewer is gone, or the owner closed the screen: the PC is told, and what is left of the stream ends.
    kill() {
      if (closed) return;
      try { send({ type: 'end' }); } catch { /* the link is gone: nothing to tell */ }
      close();
    },
    // The call was answered: the stream is open, with this window to send.
    opened(peerWindow) {
      if (closed) return;
      opened = true;
      credit = Math.max(0, Math.min(Number(peerWindow) || window, window));
      wake();
    },
    // A message of this stream from the PC.
    got(o) {
      if (closed) return;
      if (o.type === 'data') {
        const bytes = Buffer.from(String(o.data || ''), 'base64');
        // A PC that ignores its credit, sends a piece that is empty or too big, or sends after its half-close is told so
        // and the stream ends, as the connector does to botdot: one screen holds at most a window of this server's memory.
        if (!bytes.length || bytes.length > PIECE) return refuse('the PC sent a piece of the stream that is empty or too big');
        if (peerHalf) return refuse('the PC sent more after it said it sends no more');
        if (inFlight + bytes.length > window) return refuse("the PC sent more than the stream's window");
        inFlight += bytes.length;
        uncredited += bytes.length;
        stdout.push(bytes);
      } else if (o.type === 'half') {
        peerHalf = true;
        stdout.push(null);
        settle();
      } else if (o.type === 'credit') {
        const bytes = Math.floor(Number(o.bytes));
        if (!(bytes > 0)) return;
        credit = Math.min(credit + bytes, window);
        wake();
      } else if (o.type === 'end') {
        close(typeof o.error === 'string' ? o.error : undefined);
      }
    },
    // The link is gone, or the call was refused: said, and the stream is over.
    fail(error) { close(error?.message || String(error || 'the stream ended')); },
  });
  return pipe;
}

module.exports = { create, WINDOW, PIECE, BUFFER, MAX_STREAMS, HALF_GRACE_MS };
