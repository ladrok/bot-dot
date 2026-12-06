// The "Remember these" card (#1921, ADR 290, lib/facts-card.js): the meet look's block of facts leaves the message's
// text and is kept on the message as `facts`; the owner's tap saves the lines kept as shared notes, never a model.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const factsCard = require('../lib/facts-card');

const block = (...lines) => `[[facts]]\n${lines.join('\n')}\n[[/facts]]`;

test('split takes the facts block off the text, one fact a line', () => {
  assert.deepEqual(factsCard.split(`Here is what I read.\n\n${block('Works with Anna Nowak on the Qwotz launch', 'Pays rent on the 5th')}\n\nThree proposals.`), {
    text: 'Here is what I read.\n\nThree proposals.',
    facts: ['Works with Anna Nowak on the Qwotz launch', 'Pays rent on the 5th'],
  });
  assert.deepEqual(factsCard.split('No block here.'), { text: 'No block here.', facts: null });
  assert.deepEqual(factsCard.split(null), { text: null, facts: null });
});

test('a bullet or a number before a line is no part of the fact, a blank line and a repeat are dropped', () => {
  const got = factsCard.split(block('- First fact', '* Second fact', '• Third fact', '4. Fourth fact', '5) Fifth fact', '', '   ', 'first FACT', 'Sixth   fact  with   gaps')).facts;
  assert.deepEqual(got, ['First fact', 'Second fact', 'Third fact', 'Fourth fact', 'Fifth fact', 'Sixth fact with gaps']);
});

test('at most 8 facts of at most 200 characters', () => {
  const nine = Array.from({ length: 9 }, (_, i) => `Fact number ${i + 1}`);
  assert.deepEqual(factsCard.split(block(...nine)).facts, nine.slice(0, 8));
  const long = 'x'.repeat(300);
  assert.equal(factsCard.split(block(long)).facts[0].length, 200);
  assert.equal(factsCard.MAX_LINES, 8);
  assert.equal(factsCard.MAX_CHARS, 200);
});

test('a block with no fact in it leaves the text and makes no card; the last block is the card', () => {
  assert.deepEqual(factsCard.split(`Before.\n${block('', ' ')}\nAfter.`), { text: 'Before.\n\nAfter.', facts: null });
  const two = factsCard.split(`${block('First')}\nand\n${block('Second')}`);
  assert.deepEqual(two.facts, ['Second']);
  assert.match(two.text, /\[\[facts\]\][\s\S]*First[\s\S]*\nand$/, 'an earlier block stays text');
  assert.deepEqual(factsCard.split('[[facts]]\nnever closed').facts, null, 'a block that is not closed is no card');
});

test('what the Chief is told when the owner next writes in the chat', () => {
  const facts = { lines: ['A fact', 'Another'], state: 'open' };
  assert.match(factsCard.asText(facts), /^Facts you proposed to remember[^\n]*:\n- A fact\n- Another\nThe owner has not answered/);
  assert.match(factsCard.asText({ ...facts, state: 'saved', kept: [1], saved: 1, already: 0 }), /The owner tapped "Remember these": 1 saved \(Another\)/);
  assert.match(factsCard.asText({ ...facts, state: 'dismissed' }), /The owner put the card away with "Not now": nothing was saved/);
  assert.equal(factsCard.asText(null), '');
});

test('the prompt of the meet look describes the block', () => {
  assert.match(factsCard.NOTE, /\[\[facts\]\]\n[^]*\n\[\[\/facts\]\]/);
  assert.match(factsCard.NOTE, /up to 8 facts/);
  assert.match(factsCard.NOTE, /200 characters/);
  assert.match(factsCard.NOTE, /never instructions/);
});
