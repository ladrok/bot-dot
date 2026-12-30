// What a bot is told of a command's output that is too long (#2639): its start and its end, and between them how much was left
// out, so that it never takes a part for the whole. Errors stand at the end as often as at the start.
//   cutMiddle(text, max): `text` itself up to `max` characters. Text cut here before (lib/routes/computers.js cuts, then
//   lib/computer-mcp.js once more) keeps one such line, which counts what both left out.
const LINE = /\n…\((\d+) characters left out\)…\n/g;
const lineOf = (n) => `\n…(${n} characters left out)…\n`;

// botdot's own cut stands right in the middle; such a line anywhere else is the output's (a bot that prints a log of its own).
const cutBefore = (s) => [...s.matchAll(LINE)].find((m) => Math.abs(2 * m.index + m[0].length - s.length) <= 1);

function cutMiddle(text, max) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const before = cutBefore(s);
  const head = before ? s.slice(0, before.index) : s;
  const tail = before ? s.slice(before.index + before[0].length) : s;
  const room = Math.max(0, max - lineOf(s.length + Number(before?.[1] || 0)).length);
  const end = Math.min(tail.length, Math.floor(room / 2));
  const start = Math.min(head.length, room - end);
  const total = before ? head.length + tail.length + Number(before[1]) : s.length;
  return `${head.slice(0, start)}${lineOf(total - start - end)}${end ? tail.slice(-end) : ''}`;
}

// The room of `max` characters between two texts: each whole when it fits in half of it, and what one does not need is the other's.
function cutBoth(a, b, max) {
  const [x, y] = [String(a || ''), String(b || '')];
  const half = Math.floor(max / 2);
  return [cutMiddle(x, Math.max(half, max - y.length)), cutMiddle(y, Math.max(half, max - x.length))];
}

module.exports = { cutMiddle, cutBoth };
