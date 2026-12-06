// A project's view does not crowd the feed's replay (lib/events.js; docs/api.md, "On a reconnect"). A `project` event
// carries the whole project, and a card build sends one for every step, so of a project's events only the newest is kept,
// as a run's working line is (line-events.test.js): the newest says it all. The same for `company`, the first project's
// whole view, of which there is only one.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('of a project\'s views only the newest is replayed, a deletion included, and the 500 hold for the others', () => {
  const events = require('../lib/events');
  const heard = [];
  const off = events.subscribe((ev) => heard.push(ev));
  const first = events.emit('run_started', { id: 'r1', botId: 'b1' });
  for (let i = 0; i < 50; i++) {
    events.emit('project', { id: 'p1', project: { id: 'p1', name: `One ${i}` } });
    events.emit('project', { id: 'p2', project: { id: 'p2', name: `Two ${i}` } });
    events.emit('company', { company: { id: 'p1', name: `One ${i}` } });
  }
  off();
  // Who listens hears all 150, each with its id.
  assert.equal(heard.filter((e) => e.type === 'project' || e.type === 'company').length, 150);
  assert.equal(new Set(heard.map((e) => e.id)).size, 151);
  // An app that was away since the run started is replayed one view of each project, its newest, and one `company`.
  const replay = events.since(first.id);
  assert.deepEqual(replay.map((e) => [e.type, e.data.id || e.data.company.id, (e.data.project || e.data.company).name]), [
    ['project', 'p1', 'One 49'], ['project', 'p2', 'Two 49'], ['company', 'p1', 'One 49'],
  ]);
  // One that had an earlier view, which is kept no more, is replayed what came after it.
  assert.deepEqual(events.since(heard[10].id).map((e) => e.type), ['project', 'project', 'company']);
  assert.deepEqual(events.since(replay.at(-1).id), []);
  // A deletion replaces the earlier views of its project and is replayed itself, so an app learns of it.
  events.emit('project', { id: 'p1', project: null });
  const gone = events.since(first.id).filter((e) => e.type === 'project');
  assert.deepEqual(gone.map((e) => [e.data.id, e.data.project && e.data.project.name]), [['p2', 'Two 49'], ['p1', null]]);
  // A project that is made again after it was deleted replaces that deletion, as it is its newest event.
  events.emit('project', { id: 'p1', project: { id: 'p1', name: 'Back' } });
  assert.deepEqual(events.since(first.id).filter((e) => e.type === 'project').map((e) => [e.data.id, e.data.project.name]), [['p2', 'Two 49'], ['p1', 'Back']]);
  // Of the others, the last 500 are kept as before: 4 events were kept (run, p2, company, p1) and nothing went yet.
  for (let i = 0; i < 496; i++) events.emit('bots', {});
  assert.equal(events.since(first.id).length, 3 + 496, 'the 500 are full, and nothing went yet');
  events.emit('bots', {}); // the run's start goes: who had it misses nothing
  assert.equal(events.since(first.id).length, 500);
  events.emit('bots', {}); // the newest view of p2 goes
  assert.equal(events.since(first.id), null, 'something after it went: an app from before is told to reload');
  assert.equal(events.since(replay[1].id).length, 500, 'who had that view is replayed all that is kept');
});
