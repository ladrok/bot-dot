// A reply as speech (#2091, ADR 328; public/speech-text.js): what a voice conversation reads aloud and in which pieces.
// The cases are one file, test/fixtures/speech-text-cases.json, which the Android app's SpeechTextTest (android/shared)
// is checked against too (#2092): the two implementations say the same words in the same pieces.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/speech-text');
const table = require('./fixtures/speech-text-cases.json');

test('the limits of a piece are the table\'s', () => {
  assert.equal(S.FIRST_MAX, table.limits.first);
  assert.equal(S.LATER_MAX, table.limits.later);
});

test('speakable: what is said of a reply, case by case', () => {
  assert.ok(table.speakable.length > 10);
  for (const c of table.speakable) assert.equal(S.speakable(c.text), c.said, c.name);
});

test('pieces: where a speakable text is cut, case by case', () => {
  assert.ok(table.pieces.length > 10);
  for (const c of table.pieces) {
    const got = S.pieces(c.text, c.options);
    assert.deepEqual(got.pieces, c.pieces, c.name);
    assert.equal(got.rest, c.rest, c.name);
    got.pieces.forEach((p, i) => assert.ok([...p].length <= (i === 0 && c.options.lead ? S.FIRST_MAX : S.LATER_MAX) + 1, `${c.name}: piece ${i} is ${p.length} long`));
  }
});

test('pieces: the first piece is short, cut at a clause; later ones may be longer', () => {
  const long = table.pieces.find((c) => c.options.lead && c.text.startsWith('Well, this')).text;
  const lead = S.pieces(long, { lead: true }).pieces;
  assert.ok(lead[0].length <= S.FIRST_MAX && lead[0].length >= 25, lead[0]);
  assert.ok(lead[0].endsWith(','), 'at a clause');
  assert.equal(S.pieces(long, {}).pieces.length, 1, 'later pieces are whole sentences up to the longer limit');
  for (const p of S.pieces(`${'word '.repeat(80)}end. Next`, {}).pieces) assert.ok(p.length <= S.LATER_MAX, `${p.length}`);
});

test('the planner: drafts and ends in order, each piece once, what was spoken over not at all', () => {
  assert.ok(table.planner.length > 8);
  for (const c of table.planner) {
    const p = S.planner();
    c.steps.forEach((st, i) => {
      const at = `${c.name}, step ${i}`;
      if (st.drop) p.drop();
      else if ('draft' in st) assert.deepEqual(p.draft(st.draft), st.say, at);
      else assert.deepEqual(p.end(st.end), st.say, at);
      if ('held' in st) assert.equal(p.held(), st.held, `${at}: held`);
    });
  }
});

test('isInterruption: three letters of words the voice is not saying are the owner', () => {
  assert.ok(table.interruption.length > 10);
  for (const c of table.interruption) assert.equal(S.isInterruption(c.heard, c.saying), c.owner, c.name);
});
