// A reply as speech (#2091, ADR 328; public/speech-text.js): what a voice conversation reads aloud and in which pieces.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/speech-text');

test('speakable: code, Markdown marks, addresses, tables, ui fences and markers are left out; links keep their words', () => {
  const reply = [
    '# Today', '', 'You have **two** meetings, see [the calendar](https://cal.example/x) or https://cal.example/y now.', '',
    '- Standup at 9', '- Review at 14.', '', '| a | b |', '|---|---|', '| 1 | 2 |', '',
    '```js', 'const x = 1;', '```', '```ui', '{"type":"chart"}', '```', 'Run `npm test` after _that_ 😀', '[[choices: Yes | No]]',
  ].join('\n');
  assert.equal(S.speakable(reply), 'Today.\nYou have two meetings, see the calendar or now.\nStandup at 9.\nReview at 14.\nRun npm test after that');
});

test('speakable: a code fence or a marker still being written, and a link still being written, say nothing of themselves', () => {
  assert.equal(S.speakable('Here it is.\n```py\nprint(1)\nprint('), 'Here it is.');
  assert.equal(S.speakable('Shall I go?\n[[ask: Which acc'), 'Shall I go?');
  assert.equal(S.speakable('Read [the guide](https://exa'), 'Read the guide');
  assert.equal(S.speakable('![chart](a.png) and snake_case stays'), 'chart and snake_case stays');
  assert.equal(S.speakable(null), '');
});

test('pieces: sentences end at a stop followed by more text; abbreviations, initials, decimals and Polish ones do not end one', () => {
  const { pieces, rest } = S.pieces('Dr. Kowalski paid 3.5 zł, np. za bilet. J. Smith came at godz. 10 rano. Is it done? Yes! The last');
  assert.deepEqual(pieces, ['Dr. Kowalski paid 3.5 zł, np. za bilet.', 'J. Smith came at godz. 10 rano.', 'Is it done?', 'Yes!']);
  assert.equal(rest, 'The last');
  assert.deepEqual(S.pieces('Etc. and so on. Next', {}).pieces, ['Etc. and so on.'], 'a lower case word after a stop goes on');
  assert.deepEqual(S.pieces('Hello.').pieces, [], 'the last stop waits: more may follow');
  assert.deepEqual(S.pieces('Hello.', { final: true }).pieces, ['Hello.']);
  assert.deepEqual(S.pieces('Line one\nLine two', {}).pieces, ['Line one'], 'a line that ended is complete');
});

test('pieces: the first piece is short, cut at a clause; later ones may be longer', () => {
  const long = 'Well, this is a rather long opening sentence that keeps on going, with a clause here, and another clause there, until it finally stops. After';
  const lead = S.pieces(long, { lead: true }).pieces;
  assert.ok(lead[0].length <= S.FIRST_MAX && lead[0].length >= 25, lead[0]);
  assert.ok(lead[0].endsWith(','), 'at a clause');
  assert.equal(lead.join(' '), 'Well, this is a rather long opening sentence that keeps on going, with a clause here, and another clause there, until it finally stops.');
  assert.equal(S.pieces(long, {}).pieces.length, 1, 'later pieces are whole sentences up to the longer limit');
  const huge = `${'word '.repeat(80)}end. Next`;
  for (const p of S.pieces(huge, {}).pieces) assert.ok(p.length <= S.LATER_MAX, `${p.length}`);
});

test('the planner: a growing draft gives each piece once, in order', () => {
  const p = S.planner();
  const full = 'First thing here. Second thing here! Third thing, which is longer? And the end';
  const said = [];
  for (let i = 1; i <= full.length; i++) said.push(...p.draft(full.slice(0, i)));
  assert.deepEqual(said, ['First thing here.', 'Second thing here!', 'Third thing, which is longer?']);
  assert.deepEqual(p.end(`${full}.`), ['And the end.'], 'the end gives what is left');
});

test('the planner: a draft that shrinks says nothing twice, and a cleared one starts the next message again', () => {
  const p = S.planner();
  assert.deepEqual(p.draft('One. Two. Three'), ['One.', 'Two.']);
  assert.deepEqual(p.draft('One. Two'), [], 'a held line came back: nothing again');
  assert.deepEqual(p.draft('One. Two. Three. Four'), ['Three.']);
  assert.deepEqual(p.draft(''), [], 'a tool call cleared it');
  assert.deepEqual(p.draft('Back with news. More'), ['Back with news.'], 'the next message is said from its first piece');
  assert.deepEqual(p.draft('Back with news. More'), [], 'the same draft sent again');
  assert.deepEqual(p.end('Back with news. More follows.'), ['More follows.']);
});

test('the planner: a reply that came whole, or one with nothing to say, at the run\'s end', () => {
  assert.deepEqual(S.planner().end('Short answer. Two parts.'), ['Short answer.', 'Two parts.']);
  assert.deepEqual(S.planner().end('```js\ncode\n```\n[[choices: Yes | No]]'), []);
  assert.deepEqual(S.planner().end(''), []);
});

test('the planner: the first piece is short only for the reply\'s first message', () => {
  const long = 'Well, this is a rather long opening sentence that keeps on going, with a clause here, and another clause there, until it finally stops. After';
  const p = S.planner();
  assert.ok(p.draft(long)[0].length <= S.FIRST_MAX);
  p.draft('');
  assert.equal(p.draft(long).length, 1, 'after a tool call it is a later piece');
});

test('the planner: what was spoken over is not said, from the draft or the end, and the next message is', () => {
  const p = S.planner();
  assert.deepEqual(p.draft('One. Two. Th'), ['One.', 'Two.']);
  p.drop();
  assert.deepEqual(p.draft('One. Two. Three. Four. Fi'), []);
  assert.deepEqual(p.end('One. Two. Three. Four. Five.'), []);
  const q = S.planner();
  q.draft('One. Two. Th');
  q.drop();
  q.draft('');
  assert.deepEqual(q.draft('A new answer. More'), ['A new answer.']);
});

test('isInterruption: three letters of words the voice is not saying are the owner', () => {
  const saying = 'Your next meeting is at nine with Anna';
  assert.equal(S.isInterruption('meeting is at nine', saying), false, 'the voice heard again');
  assert.equal(S.isInterruption('your next', saying), false);
  assert.equal(S.isInterruption('stop', saying), true);
  assert.equal(S.isInterruption('no', saying), false, 'two letters are not enough');
  assert.equal(S.isInterruption('meeting is a b', saying), false, 'two one-letter words');
  assert.equal(S.isInterruption('meeting is at ok', saying), false);
  assert.equal(S.isInterruption('wait a moment', saying), true);
  assert.equal(S.isInterruption('zaczekaj', 'Twoje następne spotkanie'), true);
  assert.equal(S.isInterruption('następne spotkanie', 'Twoje następne spotkanie jest o dziewiątej'), false);
  assert.equal(S.isInterruption('', saying), false);
});
