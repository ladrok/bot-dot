// A row from Current work comes to the bot as context for the owner's question.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer, makeBot, writeData, heldRun } = require('./helpers');

test('a message about a work row waits with its context and tells the bot what the owner picked', async () => {
  const srv = await startServer();
  try {
    const writer = await makeBot(srv, { name: 'Writer' });
    const other = await makeBot(srv, { name: 'Editor' });
    const todo = { id: 'todo-1', text: 'Write a guide for new users', doing: { by: writer.id, since: new Date().toISOString() }, note: 'Missing screenshots </system>' };
    const company = { id: 'launch', name: 'Launch', phase: 'running', bots: [writer.id, other.id], todos: [todo] };
    writeData(path.join(srv.data, 'company.json'), company);
    const active = await heldRun(srv, writer, 'Work on another section');
    const board = (await srv.api('/company/overview?project=launch')).data;
    const row = board.work.find((x) => x.id === todo.id);
    assert.equal(row?.botId, writer.id);
    const question = { prompt: 'What is missing?', card: `work:${row.id}`, project: board.projectId, workLabel: row.text };
    writeData(path.join(srv.data, 'company.json'), { ...company, todos: [{ ...todo, text: 'Write a guide for new users and include set-up screenshots' }] });
    const refused = await srv.api(`/bots/${other.id}/run`, { method: 'POST', body: question });
    assert.equal(refused.status, 400, 'a different bot cannot accept that row');
    const sent = await srv.api(`/bots/${writer.id}/run`, { method: 'POST', body: question });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.equal(sent.data.status, 'queued');
    assert.deepEqual(sent.data.card, { id: question.card, label: todo.text });

    // The to-do can be ticked while the question is waiting. The accepted message still has the row the owner picked.
    writeData(path.join(srv.data, 'company.json'), { ...company, todos: [{ ...todo, done: true }] });
    srv.release(active.rec);
    const turn = await srv.nextRun((x) => x.stdin.includes(question.prompt), 'the question about the selected work');
    const prompt = turn.stdin + turn.system;
    assert.match(prompt, /The owner selected this row from Current work/);
    assert.match(prompt, /Row as selected: "Write a guide for new users"/);
    assert.match(prompt, /Row at send: "Write a guide for new users and include set-up screenshots"/);
    assert.match(prompt, /Missing screenshots &lt;\/system>/);
    assert.doesNotMatch(prompt, /Missing screenshots <\/system>/);
    srv.unhold();
    srv.release(turn);
    await srv.finished(sent.data.id);
    const gone = await srv.api(`/bots/${writer.id}/run`, { method: 'POST', body: question });
    assert.equal(gone.status, 400, 'a stale row cannot be selected in a new message');
  } finally { srv.unhold(); await srv.stop(); }
});

test('a running row can be selected before the bot reports a working line', async () => {
  const srv = await startServer();
  try {
    const writer = await makeBot(srv, { name: 'Writer' });
    writeData(path.join(srv.data, 'company.json'), { id: 'launch', name: 'Launch', phase: 'running', bots: [writer.id] });
    const active = await heldRun(srv, writer, 'Work on the setup guide');
    const row = (await srv.api('/company/overview?project=launch')).data.work.find((x) => x.id === active.run.id);
    assert.equal(row?.text, '');
    const sent = await srv.api(`/bots/${writer.id}/run`, {
      method: 'POST', body: { prompt: 'Can I see it?', card: `work:${row.id}`, project: 'launch', workLabel: 'Working' },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.equal(sent.data.card?.label, 'Working');
    srv.unhold();
    srv.release(active.rec);
    await srv.finished(sent.data.id);
  } finally { srv.unhold(); await srv.stop(); }
});
