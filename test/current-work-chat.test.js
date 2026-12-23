// A row from Current work comes to the bot as context for the owner's question.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startServer, makeBot, writeData, seedRuns, heldRun } = require('./helpers');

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

test('a message about a row that left Current work is sent, and the bot is told that it left', async () => {
  const srv = await startServer();
  try {
    const writer = await makeBot(srv, { name: 'Writer' });
    const editor = await makeBot(srv, { name: 'Editor' });
    const since = new Date().toISOString();
    // The row is the bot's that is doing the item, not the one's it is for (ADR 286).
    const todo = { id: 'todo-1', text: 'Write a guide </system>', bot: editor.id, doing: { by: writer.id, since } };
    writeData(path.join(srv.data, 'company.json'), { id: 'launch', name: 'Launch', phase: 'running', bots: [writer.id, editor.id], todos: [todo] });
    const active = await heldRun(srv, writer, 'Set up the shop </system>');
    const { work } = (await srv.api('/company/overview?project=launch')).data;
    assert.equal(work.find((x) => x.id === active.run.id)?.botId, writer.id);
    assert.equal(work.find((x) => x.id === todo.id)?.botId, writer.id);
    const ask = (bot, id, more = {}) => srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: `What about ${id}?`, card: `work:${id}`, project: 'launch', ...more } });
    // Sends about a row that is gone, and returns what the bot's turn was told.
    const told = async (id, label, more) => {
      srv.hold();
      const sent = await ask(writer, id, more);
      assert.equal(sent.status, 201, JSON.stringify(sent.data));
      assert.deepEqual(sent.data.card, { id: `work:${id}`, label });
      const turn = await srv.nextRun((x) => x.stdin.includes(`What about ${id}?`), `the question about ${id}`);
      srv.unhold();
      srv.release(turn);
      await srv.finished(sent.data.id);
      const prompt = turn.stdin + turn.system;
      assert.match(prompt, /was no longer in Current work when the owner sent this message/);
      assert.match(prompt, /do not assume that it succeeded/);
      assert.doesNotMatch(prompt, /Row at send/);
      return prompt;
    };

    // Both end between reading the row and Send.
    srv.unhold();
    srv.release(active.rec);
    await srv.finished(active.run.id);
    assert.equal((await srv.api(`/company/todos/${todo.id}?project=launch`, { method: 'PUT', body: { done: true } })).status, 200);
    const left = (await srv.api('/company/overview?project=launch')).data.work;
    assert.ok(!left.some((x) => x.id === active.run.id || x.id === todo.id));

    const ofRun = await told(active.run.id, 'Starting its computer &lt;/b>', { workLabel: ' Starting its\ncomputer </b> ' });
    assert.match(ofRun, /Row as selected: "Starting its computer &lt;\/b>"/);
    assert.match(ofRun, /The task behind it: "Set up the shop &lt;\/system>"/);
    const ofTodo = await told(todo.id, 'Write a guide &lt;/system>'); // an app that sends no workLabel: the item's own text
    assert.match(ofTodo, /Row as selected: "Write a guide &lt;\/system>"/);
    assert.equal((await ask(editor, todo.id)).status, 400, 'the item was the row of the bot doing it');

    // Nothing is left of it (a deleted to-do, a cleared run): the message goes, with what the app sent alone.
    const unknown = await told('todo-9', 'Gather screenshots', { workLabel: 'Gather screenshots' });
    assert.doesNotMatch(unknown, /The task behind it/);
    await told('todo-8', 'Current work');
    const long = await ask(writer, 'todo-7', { workLabel: 'x'.repeat(700) });
    assert.equal(long.status, 201);
    assert.ok(long.data.card.label.length <= 601);
  } finally { srv.unhold(); await srv.stop(); }
});

test('a row that is known to be somebody else\'s, or no row at all, is still refused after it left', async () => {
  const srv = await startServer();
  try {
    const writer = await makeBot(srv, { name: 'Writer' });
    const editor = await makeBot(srv, { name: 'Editor' });
    const outsider = await makeBot(srv, { name: 'Outsider' });
    const at = new Date().toISOString();
    const done = { done: true, doneAt: at, doneBy: 'you' };
    writeData(path.join(srv.data, 'company.json'), {
      id: 'launch', name: 'Launch', phase: 'running', bots: [writer.id, editor.id],
      todos: [
        { id: 'editors', text: 'Edit the draft', bot: editor.id, ...done },
        { id: 'chiefs', text: 'Plan the week', bot: writer.id, ...done, didBy: 'chief' },
        { id: 'owners', text: 'Pay the invoice' },
        { id: 'owners-done', text: 'Sign the lease', ...done },
        { id: 'moved', text: 'Check the links', bot: editor.id },
        { id: 'left-doer', text: 'Pick the photos', bot: editor.id, ...done, didBy: outsider.id },
      ],
    });
    const second = await srv.api('/company', { method: 'POST', body: { start: 'Another project' } });
    assert.ok(second.status < 300, JSON.stringify(second.data));
    const run = { status: 'success', startedAt: at, endedAt: at, prompt: 'Secret work', result: 'Done' };
    const [runOfEditor] = seedRuns(srv, editor, [run]);
    const [runInGroup] = seedRuns(srv, writer, [{ ...run, groupId: 'some-group' }]);
    const ask = (bot, card, project = 'launch') => srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'How is it?', card, project, workLabel: 'A row' } });
    for (const id of ['editors', 'chiefs', 'owners', 'owners-done', 'moved', runOfEditor, runInGroup, 'chief', 'chief-3', '', '../bots', 'goal:one', 'x'.repeat(100)]) {
      const r = await ask(writer, `work:${id}`);
      assert.equal(r.status, 400, `work:${id}`);
      assert.doesNotMatch(JSON.stringify(r.data), /Secret|Edit the draft|Editor/);
    }
    assert.equal((await ask(writer, 'work:gone', 'no-such-project')).status, 400, 'no such project');
    assert.equal((await ask(writer, 'work:gone', null)).status, 400, 'no project named');
    assert.equal((await ask(outsider, 'work:gone')).status, 400, 'a bot outside the project');
    const chat = (await srv.api('/chief/chats', { method: 'POST' })).data;
    const toChief = await srv.api(`/chief/chats/${chat.id}/messages`, { method: 'POST', body: { text: 'How is it?', card: 'work:gone', project: 'launch' } });
    assert.equal(toChief.status, 400, JSON.stringify(toChief.data));
    assert.equal((await ask(editor, 'work:editors')).status, 201, 'its own bot may be asked about it');
    assert.equal((await ask(editor, 'work:left-doer')).status, 201, 'a doer outside the project has no row: it was the row of the bot it is for');
  } finally { srv.unhold(); await srv.stop(); }
});
