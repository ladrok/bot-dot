// Whether a reply holds a form for the owner to answer (#2082, ADR 264, ADR 265): a ```ui fence, read by the validator the
// apps use, with an input (`text-input`, `radio`, ...) or a `quiz` or a `poll` in it. A button sends words and a chart asks
// nothing, so they are no form. Read from the reply itself, so that nothing about it is stored and a reply from before
// this is read the same.
const AnswerView = require('../public/answer-view');
const catalog = require('./ui-catalog.json');

const view = AnswerView.of(catalog);
const ASKS = new Set([...Object.entries(catalog.components).filter(([, c]) => c.group === 'inputs').map(([name]) => name), 'quiz', 'poll']);

const holdsInput = (n) => !!n && typeof n === 'object' && (ASKS.has(n.type) || (n.children || []).some(holdsInput));

// reply: a run's text → true when a view that was drawn in it asks the owner for an answer.
function holdsForm(reply) {
  const text = String(reply || '');
  if (!text.includes('```ui')) return false;
  return view.split(text, { done: true }).some((p) => p.view && holdsInput(p.view.root));
}

module.exports = { holdsForm };
