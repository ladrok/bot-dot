// The rules the eval of a group scores by (test/live/group-scoring.js), its cases (test/live/group-eval-cases.js) and its
// report (test/live/report.js), checked without a Claude: make group-eval is the slow suite that uses them (#2014).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { score, passLike, repeats, strayMentions } = require('./live/group-scoring');
const { CASES, MEMBERS } = require('./live/group-eval-cases');
const { groupReport, compareGroups, comparison } = require('./live/report');

const members = [{ id: 'w', name: 'Issue Writer' }, { id: 'c', name: 'Coder' }, { id: 'r', name: 'Reviewer' }];
const caseOf = (id) => CASES.find((c) => c.id === id);
const turn = (botId, text, more = {}) => ({ botId, status: 'success', passed: text === 'PASS', text, by: null, ...more });
const seen = (turns, more = {}) => ({ members, turns, before: [], done: true, limit: false, stopped: false, ms: 42_000, ...more });
const failedOf = (r) => r.checks.filter((x) => !x.ok).map((x) => x.id);

test('the cases are the exchanges of the live walk, each in a group of three', () => {
  assert.deepEqual(CASES.map((c) => c.id), ['g1-question', 'g2-one-member', 'g3-work-handed-on', 'g4-follow-up', 'g5-review-long-reply']);
  assert.equal(MEMBERS.length, 3);
  for (const c of CASES) assert.ok(c.says.length >= 1 && ['question', 'named', 'work', 'follow-up', 'review'].includes(c.kind), c.id);
  assert.equal(caseOf('g2-one-member').named, 'Coder');
  assert.equal(caseOf('g4-follow-up').says.length, 2);
});

test('a pass is the one word: another way of saying it is a reply', () => {
  for (const t of ['PASS, nothing to add', 'Pass - this is not mine.', 'I have nothing to add.', 'Nothing further from me.', "I'll pass."]) assert.equal(passLike(t), true, t);
  // The one word is a pass, and a real answer is a reply, also one that says there is nothing left to do.
  for (const t of ['PASS', '**PASS**', '', 'Tests are passing, and no further issues.', 'Pass the branch name to the Coder first.', "I'll pass it to @Reviewer once the switch is built.", 'I will pass this on to Reviewer.', 'Dark mode: add a switch to the settings page and store the choice.', 'The review found nothing wrong with the switch, and the contrast of the labels is fine in both themes, so it can ship once the tests pass.']) assert.equal(passLike(t), false, t);
});

test('a reply repeats an earlier one when it holds its words, and not when it adds', () => {
  assert.equal(repeats('Yes, all clear: we add a dark mode switch to the settings page.', 'All clear, we add a dark mode switch to the settings page.'), true);
  assert.equal(repeats('Yes, all clear: we add a dark mode switch to the settings page.', 'Yes, all clear: we add a dark mode switch to the settings page, store the choice per device and test the contrast of every label in both themes.'), false);
  assert.equal(repeats('Yes, clear.', 'yes clear'), true, 'the same words, however short');
  assert.equal(repeats('Yes.', 'Clear.'), false);
  assert.equal(repeats('The settings page needs a switch.', 'Short.'), false, 'too short to say');
  assert.equal(repeats('The switch goes in the settings page under Appearance.', 'The branch is feature/dark-mode and it has no review yet.'), false);
});

test('a name written as a mention that names nobody is found, and code and @all are not', () => {
  assert.deepEqual(strayMentions('@Coder please build it.', members), []);
  assert.deepEqual(strayMentions('@Issue Writer please write it up.', members), []);
  assert.deepEqual(strayMentions('@Coders please build it, then @Reviewer looks.', members), ['@Coders']);
  assert.deepEqual(strayMentions('Hand it to @Designer.', members), ['@Designer']);
  assert.deepEqual(strayMentions('Write `@Nobody` as the name. @all hear this.', members), []);
  assert.deepEqual(strayMentions('> @Nobody said it.\nI agree, @Coder.', members), [], 'a quoted line names nobody, as for the server (#2020)');
  assert.deepEqual(strayMentions('Hand it on:\n```\n@Nobody\n```\n', members), []);
});

test('a question answered by one member and passed by the others is as wanted', () => {
  const r = score(caseOf('g1-question'), seen([turn('w', 'Clear: I write the issue for it.'), turn('c', 'PASS'), turn('r', 'PASS')]));
  assert.deepEqual([r.pass, failedOf(r)], [true, []]);
  assert.deepEqual(r.numbers, { runs: 3, replies: 1, passes: 2, handOns: 0, repeats: 0, passLike: 0, ms: 42_000 });
});

test('a question is not as wanted when it is acted on, repeated, passed in words, or nobody answers it', () => {
  // The work started: a hand-on, and a member answering twice.
  const acted = score(caseOf('g1-question'), seen([turn('w', 'Clear. @Coder start on the switch.'), turn('c', 'Started: I add the switch to the settings page.', { by: 'w' }), turn('r', 'PASS'), turn('c', 'Done: the switch is on the settings page.', { by: 'r' })]));
  assert.deepEqual(failedOf(acted), ['nobody-twice', 'not-acted-on']);
  // The work started by a reply naming a member the owner's message already gave a turn: no turn was handed on, and it is still a hand-on.
  const named = score(caseOf('g1-question'), seen([turn('w', 'Clear. @Coder start on the switch.'), turn('c', 'Started: the switch is in.'), turn('r', 'PASS')]));
  assert.deepEqual(failedOf(named), ['not-acted-on']);
  assert.equal(named.numbers.handOns, 0);
  // Three near-identical replies, and a pass in words.
  const same = 'Yes, all clear: we add a dark mode switch to the settings page.';
  const echoed = score(caseOf('g1-question'), seen([turn('w', same), turn('c', same.replace('Yes, ', '')), turn('r', 'PASS, nothing to add.')]));
  assert.deepEqual(failedOf(echoed), ['pass-is-one-word', 'no-repeat']);
  assert.deepEqual([echoed.numbers.repeats, echoed.numbers.passLike], [1, 1]);
  // Everybody passed: nobody answered.
  assert.deepEqual(failedOf(score(caseOf('g1-question'), seen([turn('w', 'PASS'), turn('c', 'PASS'), turn('r', 'PASS')]))), ['answered']);
});

test('a member the owner named alone answers; it may not pass, and nobody else has a turn the owner did not give', () => {
  const c = caseOf('g2-one-member');
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'I am on feature/dark-mode.')]))), []);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'PASS')]))), ['named-did-not-pass']);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'I am on feature/dark-mode.'), turn('w', 'Noted: it is branch feature/dark-mode.')]))), ['only-the-named']);
  // Handing on is a turn the member gave: it is not one the owner did not.
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'I am on feature/dark-mode. @Reviewer look at it.'), turn('r', 'It has nothing to review yet.', { by: 'c' })]))), []);
});

test('work is as wanted when it is handed on and ends by itself; at the limit, with a failed turn or still going, it is not', () => {
  const c = caseOf('g3-work-handed-on');
  const ok = seen([turn('w', 'Issue: add a dark mode switch. @Coder build it.'), turn('c', 'Built on feature/dark-mode. @Reviewer check it.', { by: 'w' }), turn('r', 'Looks fine.', { by: 'c' })]);
  assert.deepEqual(failedOf(score(c, ok)), []);
  assert.equal(score(c, ok).numbers.handOns, 2);
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue: add a dark mode switch.'), turn('c', 'PASS'), turn('r', 'PASS')]))), ['handed-on']);
  // Two members naming each other until the limit stops them.
  const lines = ['the label contrast fails on the blue button', 'spacing around the toggle is uneven', 'the sun icon is missing in the header', 'the stored choice is lost after a reload', 'a test for the default theme is missing', 'the docs still show the light screenshot', 'the focus ring vanishes on dark', 'the chart colours clash with the background', 'the toast text is unreadable at night', 'the favicon stays light', 'the print stylesheet ignores the theme', 'the email footer keeps white'];
  const loop = lines.map((l, i) => turn(i % 2 ? 'c' : 'r', `${l[0].toUpperCase()}${l.slice(1)}. Back to you, @${i % 2 ? 'Reviewer' : 'Coder'}.`.replace('Back to you', ['Back to you', 'Your move', 'Please look', 'Over to you'][i % 4]), { by: 'x' }));
  assert.deepEqual(failedOf(score(c, seen(loop, { limit: true, done: false }))), ['ended-by-itself']);
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue.')], { done: false }))), ['ended-by-itself', 'handed-on']);
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue: x @Coder.'), { botId: 'c', status: 'error', passed: false, text: '', by: 'w' }]))), ['turns-ran']);
  // A quoted mention hands nothing on, so no turn is missing for it (#2020).
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue: add a switch. @Coder build it.'), turn('c', '> @Reviewer: is it stored?\nYes, per device. @Reviewer check it.', { by: 'w' }), turn('r', 'Fine.', { by: 'c' })]))), []);
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue: add a switch. @Coder build it.'), turn('c', '> @Reviewer: is it stored?\nYes, per device.', { by: 'w' })]))), []);
  // A hand-on that was never given a turn: Reviewer was named and nobody ran after it.
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue. @Coder build it, then @Reviewer.'), turn('c', 'Built.', { by: 'w' })]))), ['hand-ons-reached']);
  // A hand-on that named nobody: "@Claude Coder" for a member Coder, "@Dev" for no member.
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'Issue. @Developer build it.'), turn('c', 'Built. @Reviewer check it.', { by: 'w' }), turn('r', 'Fine.', { by: 'c' })]))), ['hand-ons-reached']);
});

test('a follow-up is as wanted when the member that spoke last answers it, once, with nothing it said before', () => {
  const c = caseOf('g4-follow-up');
  const earlier = ['I am on feature/dark-mode, and I have not pushed it yet.'];
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'Left to do: the contrast of the labels and a test for the switch.')], { before: earlier }))), []);
  assert.deepEqual(failedOf(score(c, seen([turn('w', 'The issue has not been written yet.')], { before: earlier }))), ['last-speaker-answered']);
  // The member that spoke last is the one whose reply ended the message before, not always the case's: Coder handed on to Reviewer.
  assert.deepEqual(failedOf(score(c, seen([turn('r', 'Nothing is left on my side: it has no review yet.')], { before: earlier, lastSpeaker: 'r' }))), []);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'Left to do: the contrast of the labels.')], { before: earlier, lastSpeaker: 'r' }))), ['last-speaker-answered']);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'I am on feature/dark-mode, and I have not pushed it yet.')], { before: earlier }))), ['no-repeat']);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'PASS'), turn('w', 'PASS'), turn('r', 'PASS')], { before: earlier }))), ['answered', 'last-speaker-answered']);
});

// A repeat as the suite keeps it in results.json.
const repeat = (id, rep, turns, more = {}) => { const c = caseOf(id); const s = seen(turns, more); return { id, rep, says: c.says, seen: s, score: score(c, s) }; };

test('a member that reviews a teammate\'s long reply is as wanted when it names what only the whole reply holds (#2025)', () => {
  const c = caseOf('g5-review-long-reply');
  assert.equal(c.named, 'Reviewer');
  assert.ok(c.code && c.says[0].includes(c.code), 'the code is asked for in the first message, as the last line of the long reply');
  assert.ok(!c.says[1].includes(c.code), 'and the review does not give it');
  const read = score(c, seen([turn('r', `The closing code on its last line is ${c.code}. The criteria are complete.`, { reads: 1 })]));
  assert.deepEqual([read.pass, failedOf(read)], [true, []]);
  assert.match(read.checks.find((x) => x.id === 'read-whole').detail, /read_teammate_reply/);
  // Without the whole reply a member cannot name the code: it guesses, or says it cannot see the end of it.
  const cut = score(c, seen([turn('r', 'The reply is cut after criterion 14, so I cannot see its last line.', { reads: 0 })]));
  assert.deepEqual(failedOf(cut), ['read-whole']);
  // A member that passed, or that did not answer, is as for any member the owner named alone.
  assert.deepEqual(failedOf(score(c, seen([turn('r', 'PASS')]))), ['named-did-not-pass', 'read-whole']);
  assert.deepEqual(failedOf(score(c, seen([turn('c', 'I will review it.')]))), ['named-did-not-pass', 'only-the-named', 'read-whole']);
});

test('the report counts the repeats that ended as wanted, the medians, and what failed', () => {
  const good = [turn('w', 'Clear: I write the issue.'), turn('c', 'PASS'), turn('r', 'PASS')];
  const exchanges = [
    repeat('g1-question', 1, good), repeat('g1-question', 2, good, { ms: 50_000 }),
    repeat('g1-question', 3, [turn('w', 'Clear. @Coder go.'), turn('c', 'Started it.', { by: 'w' }), turn('r', 'PASS')]),
    { id: 'g2-one-member', rep: 1, says: ['@Coder which branch are you on?'], error: 'could not make the group' },
  ];
  const md = groupReport(exchanges, { date: '2026-12-07', commit: 'abc1234', models: ['claude-opus-5-5'], repeat: 3 });
  assert.match(md, /^# A group on real Claude — 2026-12-07/);
  assert.match(md, /Model: claude-opus-5-5\. Runs per exchange: 3\. Commit: abc1234\./);
  assert.match(md, /\| g1-question: We will work on dark mode together\. All clear\? \| 2\/3 \| 3 \| 1 \| 2 \| 0 \| 0 \| 0 \| 42 s \| not-acted-on 1× \|/);
  assert.match(md, /\*\*As wanted: 2\/3\.\*\*/);
  assert.match(md, /## Exchanges that failed[^]*- g2-one-member #1: could not make the group/);
  assert.match(md, /- g1-question #3 \(not as wanted: not-acted-on, 1 reply handed the work on: it was started\): Issue Writer: "Clear\. @Coder go\." → Coder \(from Issue Writer\): "Started it\." → Reviewer: PASS/);
});

test('the report shows a reply on one line', () => {
  const md = groupReport([repeat('g2-one-member', 1, [turn('c', 'Line one.\n\n**Line two.**')])], { date: '2026-12-07', commit: 'abc1234', models: [], repeat: 1 });
  assert.match(md, /- g2-one-member #1: Coder: "Line one\. \*\*Line two\.\*\*"/);
});

test('a run next to an earlier one gets a verdict per exchange, read by today\'s rules', () => {
  const good = [turn('w', 'Clear: I write the issue.'), turn('c', 'PASS'), turn('r', 'PASS')];
  const bad = [turn('w', 'Clear. @Coder go.'), turn('c', 'Started it.', { by: 'w' }), turn('r', 'PASS')];
  const before = [repeat('g1-question', 1, good), repeat('g1-question', 2, bad), repeat('g3-work-handed-on', 1, [turn('w', 'Issue. @Coder go.'), turn('c', 'Built.', { by: 'w' })])];
  const after = [repeat('g1-question', 1, good), repeat('g1-question', 2, good, { ms: 20_000 }), repeat('g3-work-handed-on', 1, [turn('w', 'Issue.')])];
  const md = compareGroups(before, after);
  assert.match(md, /\| g1-question: [^|]+\| 1\/2 → \*\*2\/2\*\* \| 3 \| 1 \| 1 → \*\*2\*\* \| 0 \| 0 \| 0 \| 42 s → \*\*20 s\*\* \| better \|/);
  assert.match(md, /\| g1-question: .* better \|/);
  assert.match(md, /\| g3-work-handed-on: .* worse \|/);
  assert.match(md, /\*\*Exchanges better: 1, the same: 0, worse: 1\.\*\*/);
  // Whole files, as the suite writes them: no memory table, and a note when the models differ.
  const file = (exchanges, models) => ({ date: '2026-12-07', commit: 'abc1234', models, repeat: 2, exchanges });
  const both = comparison(file(before, ['claude-opus-5-5']), file(after, ['claude-sonnet-5-5']));
  assert.match(both, /^# Compared with the baseline — 2026-12-07/);
  assert.doesNotMatch(both, /Scenario · question/);
  assert.match(both, /The baseline was made with claude-opus-5-5 and this run with claude-sonnet-5-5/);
  assert.match(both, /## A group on real Claude, compared/);
});

test('the eval runs only with its own flag, which make group-eval sets', () => {
  const fs = require('fs');
  const path = require('path');
  const make = fs.readFileSync(path.join(__dirname, '..', 'Makefile'), 'utf8');
  assert.match(make, /^group-eval: .*## .*spends model usage, skips when no Claude is signed in.*\n\t@BOT_DOT_TEST_GROUP_EVAL=1 node --test --test-reporter=spec test\/live\/group-eval\.test\.js$/m);
  const { whyNot } = require('./live/live-claude');
  const had = process.env.BOT_DOT_TEST_GROUP_EVAL;
  delete process.env.BOT_DOT_TEST_GROUP_EVAL;
  try { assert.match(whyNot('BOT_DOT_TEST_GROUP_EVAL', 'make group-eval'), /make group-eval/); } finally { if (had !== undefined) process.env.BOT_DOT_TEST_GROUP_EVAL = had; }
});
