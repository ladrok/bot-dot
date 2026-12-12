const test = require('node:test');
const assert = require('node:assert/strict');
const { propose, approve, advance } = require('../lib/project-dispatch');

const steps = [
  { bot: 'scout', task: 'Find suitable options', tools: ['web'] },
  { bot: 'budget-keeper', task: 'Filter the options by budget', tools: [] },
];
const review = () => propose(null, steps, { manager: 'pm', members: ['scout', 'budget-keeper'], id: 'review' });

test('approval binds the ordered steps and cannot be reused after a change', () => {
  const first = review();
  assert.throws(() => approve(first, 'old-review'), { status: 409 });
  assert.throws(() => propose(first, [{ ...steps[0], bot: 'foreign' }], { members: ['scout'] }), { status: 400 });
  const plan = approve(first, 'review', (i) => `step-${i}`);
  assert.equal(plan.manager, 'pm');
  assert.deepEqual(plan.steps.map((s) => s.status), ['queued', 'queued']);
  assert.throws(() => propose(plan, steps, { members: ['scout', 'budget-keeper'] }), { status: 409 });
});

test('restart and duplicate completion release the next run once with its predecessor’s output', () => {
  const runs = new Map(), started = [];
  const deps = {
    read: (id) => runs.get(id),
    start: (s, previous) => { started.push([s.runId, previous]); runs.set(s.runId, { status: 'running' }); return 'started'; },
  };
  let plan = approve(review(), 'review', (i) => `step-${i}`);
  plan = advance(plan, deps);
  assert.deepEqual(started, [['step-0', undefined]]);
  runs.set('step-0', { status: 'done', output: 'The exact recorded options.' });
  plan = advance(JSON.parse(JSON.stringify(plan)), deps);
  plan = advance(plan, deps);
  plan = advance(plan, deps);
  assert.deepEqual(started, [['step-0', undefined], ['step-1', 'The exact recorded options.']]);
  assert.deepEqual(plan.steps.map((s) => s.status), ['done', 'running']);
});

test('approval blocks and failures never launch a dependent step', () => {
  for (const status of ['needs-approval', 'failed', 'stopped']) {
    const plan = advance(approve(review(), 'review', (i) => `step-${i}`), {
      read: (id) => { assert.equal(id, 'step-0'); return { status }; },
      start: () => assert.fail('No new work'),
    });
    assert.deepEqual(plan.steps.map((s) => s.status), [status, 'queued']);
  }
});
