// The catch-up line (ADR 298, docs/api.md "The catch-up line"): the one line the Chief's row on Home says after hours away, written by
// the server's rules from what it holds, without a model. In this order, the first that holds: cards a run waits on, other cards in
// Needs you, a job that failed, a report that is ready and unread, else none. It names up to two bots, never counts, and is gone for an
// hour after a brief. Its words are in every language.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const catchUp = require('../lib/catch-up');
const i18n = require('../lib/i18n');

const card = (id, botName, more = {}) => ({ id, botId: botName ? botName.toLowerCase().replace(/\s/g, '-') : null, botName: botName || 'Chief of Staff', ...more });
const job = (botName, more = {}) => ({ botId: botName.toLowerCase(), botName, jobId: `j-${botName}`, runId: `r-${botName}`, status: 'error', ...more });
const report = (botName) => ({ botId: botName.toLowerCase(), botName, runId: `rep-${botName}` });
const line = (input) => catchUp.line({ language: 'en', ...input });

test('nothing holds: no line', () => {
  assert.equal(line({}), null);
});

test('the order: a card a run waits on, then another card, then a failed job, then a report', () => {
  const waits = card('a1', 'Web Surfer');
  const later = card('a2', 'Coder', { waitsForBrief: true });
  assert.equal(line({ asks: [later, waits], jobs: [job('Mail')], reports: [report('Research')] }).text, 'Web Surfer waits for your OK');
  assert.equal(line({ asks: [later], jobs: [job('Mail')], reports: [report('Research')] }).text, 'Coder has a card in Needs you');
  assert.equal(line({ jobs: [job('Mail')], reports: [report('Research')] }).text, "Mail's job failed");
  assert.equal(line({ reports: [report('Research')] }).text, "Research's report is ready");
});

test('it names up to two bots, then "and others", and holds no digit', () => {
  const asks = (...names) => names.map((n, i) => card(`a${i}`, n));
  assert.equal(line({ asks: asks('Web Surfer', 'Coder') }).text, 'Web Surfer and Coder wait for your OK');
  assert.equal(line({ asks: asks('Web Surfer', 'Coder', 'Mail', 'Research') }).text, 'Web Surfer, Coder and others wait for your OK');
  // Two cards of one bot are one bot.
  assert.equal(line({ asks: [card('a1', 'Coder'), card('a2', 'Coder')] }).text, 'Coder waits for your OK');
  for (const r of [{ asks: asks('A', 'B', 'C', 'D', 'E') }, { jobs: ['A', 'B', 'C'].map((n) => job(n)) }, { reports: ['A', 'B', 'C'].map(report) }, { asks: [card('x', 'A', { waitsForBrief: true }), card('y', 'B', { waitsForBrief: true })] }]) {
    assert.doesNotMatch(line(r).text.replace(/[A-E]/g, ''), /\d/);
  }
  assert.equal(line({ jobs: [job('Mail'), job('Coder')] }).text, 'Jobs of Mail and Coder failed');
  assert.equal(line({ reports: [report('Research'), report('News')] }).text, 'Reports from Research and News are ready');
});

test('the Chief\'s own card is named by the Chief\'s name', () => {
  assert.equal(line({ asks: [card('a1', null, { botName: 'Alfred' })] }).text, 'Alfred waits for your OK');
});

test('a job that did not run is not a failure', () => {
  assert.equal(line({ jobs: [job('Mail', { status: 'missed' })] }), null);
});

test('where a tap leads: the cards to Needs you, a failure or a report to its bot', () => {
  assert.deepEqual(line({ asks: [card('a1', 'Coder')] }).target, { kind: 'needs' });
  assert.deepEqual(line({ asks: [card('a1', 'Coder', { waitsForBrief: true })] }).target, { kind: 'needs' });
  assert.deepEqual(line({ jobs: [job('Mail'), job('Coder')] }).target, { kind: 'bot', id: 'mail' });
  assert.deepEqual(line({ reports: [report('Research')] }).target, { kind: 'bot', id: 'research' });
});

test('its key is the same for the same thing and another for another, and says nothing of it', () => {
  const a = line({ asks: [card('a1', 'Coder'), card('a2', 'Mail')] });
  assert.equal(line({ asks: [card('a2', 'Mail'), card('a1', 'Coder')] }).key, a.key, 'in any order');
  assert.notEqual(line({ asks: [card('a1', 'Coder'), card('a3', 'Mail')] }).key, a.key);
  assert.notEqual(line({ asks: [card('a1', 'Coder')] }).key, line({ jobs: [job('Coder')] }).key);
  assert.match(a.key, /^[0-9a-f]{12}$/);
});

test('a brief said it: no line in the hour after one', () => {
  const now = new Date('2026-12-07T09:00:00Z');
  const brief = (min) => ({ kind: 'brief', at: new Date(now - min * 60000).toISOString() });
  assert.equal(catchUp.briefed([brief(59)], now), true);
  assert.equal(catchUp.briefed([brief(61)], now), false);
  assert.equal(catchUp.briefed([{ at: now.toISOString() }, { kind: 'wrap', at: now.toISOString() }], now), false, 'only a brief');
  assert.equal(catchUp.briefed([], now), false);
});

test('its words are in every language the interface offers', () => {
  const three = ['A', 'B', 'C'];
  for (const language of i18n.offered()) {
    const ask = (...n) => n.map((x, i) => card(`a${i}`, x));
    const texts = [
      catchUp.line({ language, asks: ask('Ann') }), catchUp.line({ language, asks: ask(...three) }),
      catchUp.line({ language, asks: ask('Ann').map((a) => ({ ...a, waitsForBrief: true })) }), catchUp.line({ language, asks: ask(...three).map((a) => ({ ...a, waitsForBrief: true })) }),
      catchUp.line({ language, jobs: [job('Ann')] }), catchUp.line({ language, jobs: three.map((n) => job(n)) }),
      catchUp.line({ language, reports: [report('Ann')] }), catchUp.line({ language, reports: three.map(report) }),
    ].map((l) => l.text);
    assert.equal(new Set(texts).size, texts.length, `${language}: each line reads differently`);
    for (const t of texts) assert.doesNotMatch(t, /[{}]/, `${language}: a placeholder is left in "${t}"`);
    if (language !== 'en') assert.ok(texts.some((t) => !/waits? for your OK|Needs you|failed|ready/.test(t)), `${language} is translated`);
  }
});
