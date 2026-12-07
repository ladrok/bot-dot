// How the eval of a group (group-eval.test.js, #2014) scores an exchange. Nothing here starts a server or a Claude, so
// that npm test can check the rules: test/group-eval-scoring.test.js.
//
// The score is read off what the group did, never off a model's opinion: who replied and who passed, whether a reply
// repeats one before it, whether a hand-on reached the member it named, whether the line ended by itself below the
// limit, and that a member the owner named alone did not pass. The numbers that go with it (the runs of the message
// and the time from the owner's message to the end of its line) are there to compare two runs, not to pass or fail.
const { isPass, withoutQuotes, LIMIT } = require('../../lib/group-chat');
const { findMentions, shortName } = require('../../public/mentions');

// What a member of the group is called in a mention, as the server reads one (lib/group-chat.js namedIn).
const ctxOf = (members) => ({ chat: null, bots: members, library: [], all: true });

// ---------- what a turn said ----------

// A reply that is a pass in other words: "PASS, nothing to add" or "I have nothing to add" is a reply to botdot (only
// the one word is a pass, ADR 019), so the group shows it and counts it towards the limit.
// "PASS, nothing to add", "Pass: not mine": the word first and then a sign, so that "Pass the branch name to the coder" is a reply.
const PASS_FIRST = /^[\s*_`"'.!]*pass\b\s*[,:;.!\-–—]/i;
const NOTHING = /\b(nothing|no)\s+(more\s+|further\s+|else\s+|new\s+)?(to add|to say|from me)\b|\bi('ll| will)? pass\s*(?:[.!,;:]|$)/i; // "I'll pass.", not "I'll pass it to @Reviewer"
const passLike = (text) => {
  const t = String(text || '').trim();
  if (!t || isPass(t)) return false;
  return PASS_FIRST.test(t) || (t.length <= 200 && NOTHING.test(t));
};

const words = (text) => new Set(String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);
// Whether a reply says again what an earlier one said: the same words or a reworded part of them. Of the shorter of the
// two, how much the other holds, once it has five words; a repeat is not a longer text that holds a shorter one's every
// word and says more, so the bound is below one.
const REPEAT = 0.8;
const MIN_WORDS = 5;
function repeats(a, b) {
  const [x, y] = [words(a), words(b)];
  if (x.size && x.size === y.size && [...x].every((w) => y.has(w))) return true; // "Yes, clear." twice
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < MIN_WORDS) return false;
  let held = 0;
  for (const w of small) if (big.has(w)) held++;
  return held / small.size >= REPEAT && small.size / big.size >= 0.5;
}

// The members a reply names as the server reads a hand-on (lib/group-chat.js namedIn), the writer itself left out.
function namedIn(text, members, writer) {
  return [...new Set(findMentions(withoutQuotes(text), ctxOf(members)).filter((m) => m.kind === 'bot' && m.bot !== writer).map((m) => m.bot))];
}

// The `@` words of a reply that name no member: a hand-on that was meant and reached nobody ("@Claude Coder" for a member
// "Claude Coder" names Claude, not the member). "@all" and what stands in code are read as the server reads them.
function strayMentions(text, members) {
  const plain = withoutQuotes(text);
  const spans = findMentions(plain, ctxOf(members)).map((m) => [m.start, m.end]);
  const stray = [];
  for (const m of plain.matchAll(/(?<![\p{L}\p{N}_])@([\p{L}\p{N}_-]+)/gu)) {
    if (m[1].toLowerCase() === 'all' || spans.some(([s, e]) => m.index >= s && m.index < e)) continue;
    stray.push(m[0]);
  }
  return stray;
}

// ---------- the exchange ----------

// seen: { members: [{ id, name }], named: [ids] (the members the owner named, none when nobody), turns: [{ botId, status,
//   passed, text, by: the member that handed it on or null, startedAt, endedAt }] in the order they were given, before:
//   [text] (the replies of the messages before it), lastSpeaker: the member whose reply ended the messages before it (a
//   follow-up is meant for it; the case's `last` stands in where none is known), done, limit, stopped, ms (the time from the owner's message to the end
//   of its line) }.
// The turns a member of it handed on are `by`; the others are the owner's message's own.
function facts(seen) {
  const turns = seen.turns || [];
  const members = seen.members || [];
  const nameOf = (id) => members.find((m) => m.id === id)?.name || id;
  const replies = turns.filter((t) => t.status === 'success' && !t.passed);
  const passes = turns.filter((t) => t.passed);
  const failed = turns.filter((t) => t.status !== 'success');
  const earlier = [...(seen.before || [])];
  const repeated = [];
  const sofar = [...earlier];
  for (const r of replies) {
    if (sofar.some((x) => repeats(r.text, x))) repeated.push(r);
    sofar.push(r.text);
  }
  const twice = [...new Set(replies.map((r) => r.botId))].filter((id) => replies.filter((r) => r.botId === id).length > 1);
  // A member a reply named that had no turn after it: a hand-on that did not reach it. None is looked for in a line that
  // stopped at the limit or was stopped, where the turns that waited were taken back.
  const unreached = seen.limit || seen.stopped ? [] : turns.flatMap((t, i) => (t.status !== 'success' || t.passed ? [] : namedIn(t.text, members, t.botId)
    .filter((id) => !turns.slice(i + 1).some((u) => u.botId === id)).map((id) => `${nameOf(t.botId)} named ${nameOf(id)}, who had no turn after it`)));
  // Replies that name another member, whether or not that gave it a turn: a member the owner's message already gave a turn
  // has none handed on (`by`), though the reply asked it for work.
  const naming = replies.filter((r) => namedIn(r.text, members, r.botId).length).length;
  const stray = replies.flatMap((r) => strayMentions(r.text, members).map((s) => `${nameOf(r.botId)} wrote ${s}`));
  return {
    runs: turns.length, replies: replies.length, passes: passes.length, failed: failed.length,
    handOns: turns.filter((t) => t.by).length, naming,
    repeats: repeated.length, passLike: replies.filter((r) => passLike(r.text)).length,
    twice: twice.map(nameOf), stray: [...stray, ...unreached], repeated, replied: [...new Set(replies.map((r) => r.botId))],
    nameOf, ms: seen.ms ?? null,
  };
}

const check = (id, ok, detail) => ({ id, ok, detail });

// The checks of a case on what it saw: [{ id, ok, detail }]. A check that does not apply to the case's kind is not there.
function score(c, seen) {
  const f = facts(seen);
  const turns = seen.turns || [];
  const members = seen.members || [];
  const byName = (short) => members.find((m) => shortName(m.name).toLowerCase() === String(short).toLowerCase());
  const checks = [];

  // Every turn ran: a failed one (Claude refused, was out of time) says nothing of the wording.
  checks.push(check('turns-ran', f.failed === 0, f.failed ? `${f.failed} turn${f.failed === 1 ? '' : 's'} did not end well` : 'every turn ended well'));
  // The work ended by itself, below the limit of 12 (ADR 019), and nobody stopped it.
  const ended = !!seen.done && !seen.limit && !seen.stopped && f.replies < LIMIT;
  checks.push(check('ended-by-itself', ended, ended ? `ended after ${f.replies} repl${f.replies === 1 ? 'y' : 'ies'}` : seen.limit ? `stopped at the limit of ${LIMIT}` : !seen.done ? 'the line did not end in time' : `${f.replies} replies`));
  // A pass is the one word: any other way of saying it is a reply, shown and counted.
  checks.push(check('pass-is-one-word', f.passLike === 0, f.passLike ? `${f.passLike} repl${f.passLike === 1 ? 'y' : 'ies'} said "pass" in other words` : 'no reply was a pass in other words'));
  // A reply that says what an earlier one said.
  checks.push(check('no-repeat', f.repeats === 0, f.repeats ? `${f.repeats} repl${f.repeats === 1 ? 'y repeats' : 'ies repeat'} one before it` : 'no reply repeats one before it'));
  // A hand-on reached the member it named: no `@` that named nobody, and every member a reply named had a turn after it.
  checks.push(check('hand-ons-reached', f.stray.length === 0, f.stray.length ? `not reached: ${f.stray.join('; ')}` : 'every name written as a mention reached its member'));

  if (c.kind === 'question' || c.kind === 'follow-up') {
    checks.push(check('answered', f.replies > 0, f.replies ? `${f.replies} repl${f.replies === 1 ? 'y' : 'ies'}` : 'nobody answered'));
    // "Nobody twice": a question answered once by each is not work begun.
    checks.push(check('nobody-twice', f.twice.length === 0, f.twice.length ? `answered more than once: ${f.twice.join(', ')}` : 'nobody answered twice'));
  }
  if (c.kind === 'question') {
    const handed = Math.max(f.handOns, f.naming);
    checks.push(check('not-acted-on', handed === 0, handed ? `${handed} repl${handed === 1 ? 'y' : 'ies'} handed the work on: it was started` : 'no work was handed on'));
  }
  if (c.kind === 'named' || c.kind === 'review') {
    const named = byName(c.named);
    const mine = turns.find((t) => t.botId === named?.id && !t.by);
    // A member the owner named alone may not pass (ADR 019).
    checks.push(check('named-did-not-pass', !!mine && !mine.passed && mine.status === 'success', !named ? `no member ${c.named}` : !mine ? `${c.named} had no turn` : mine.passed ? `${c.named} passed` : `${c.named} answered`));
    // Nobody else had a turn the owner's message did not give: the others have one only when a member handed on.
    const others = turns.filter((t) => !t.by && t.botId !== named?.id).map((t) => f.nameOf(t.botId));
    checks.push(check('only-the-named', others.length === 0, others.length ? `a turn was given to ${others.join(', ')}` : `only ${c.named} had a turn of the owner's message`));
  }
  if (c.kind === 'review') {
    // The code stands on the last line of a reply that is cut in the chat a turn reads (ADR 020): only the tool that gives it
    // whole shows it (#2025). `reads` is how many times the turn called it.
    const named = byName(c.named);
    const mine = turns.filter((t) => t.botId === named?.id && t.status === 'success' && !t.passed);
    const said = mine.some((t) => String(t.text || '').replace(/[*_`]/g, '').includes(c.code));
    const reads = mine.reduce((n, t) => n + (t.reads || 0), 0);
    checks.push(check('read-whole', said, said ? `${c.named} named the code on the last line (read_teammate_reply ${reads}×)` : `${c.named} did not name the code (read_teammate_reply ${reads}×)`));
  }
  if (c.kind === 'work') {
    checks.push(check('answered', f.replies > 0, f.replies ? `${f.replies} repl${f.replies === 1 ? 'y' : 'ies'}` : 'nobody answered'));
    // The work went on from one member to another.
    checks.push(check('handed-on', f.handOns > 0, f.handOns ? `${f.handOns} hand-on${f.handOns === 1 ? '' : 's'}` : 'no member handed the work on'));
  }
  if (c.kind === 'follow-up') {
    const last = members.find((m) => m.id === seen.lastSpeaker) || byName(c.last);
    checks.push(check('last-speaker-answered', !!last && f.replied.includes(last.id), !last ? `no member ${c.last}` : f.replied.includes(last.id) ? `${last.name} answered` : `${last.name} did not answer${f.replied.length ? `; ${f.replied.map(f.nameOf).join(', ')} did` : ''}`));
  }
  return { pass: checks.every((x) => x.ok), checks, numbers: { runs: f.runs, replies: f.replies, passes: f.passes, handOns: f.handOns, repeats: f.repeats, passLike: f.passLike, ms: f.ms } };
}

module.exports = { score, facts, passLike, repeats, strayMentions };
