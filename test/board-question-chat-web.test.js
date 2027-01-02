// The Board's delayed question reply (#2169), through the chat's draw path with a stand-in DOM and fetch.
// test/browser/board-question-chat.cjs also checks the navigation and highlighting in a browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { answer, cut, element, finders, read, words } = require('./web-page');

const question = { id: 'question', botId: 'b1', status: 'success', startedAt: '2026-12-09T12:00:00Z' };
const jump = () => ({ runId: question.id, bot: { id: question.botId }, boardQuestion: true });
const settle = () => new Promise((done) => setImmediate(done));

function chat(runs = []) {
  const paths = [], opened = [], highlighted = [];
  const { promise, resolve, reject } = Promise.withResolvers();
  const row = element({}, { scrollIntoView: () => highlighted.push(question.id) });
  const composer = element({}, { text: { value: 'A draft' } });
  const replyButton = element({}, { closest: () => row });
  const thread = element({}, {
    querySelector: (sel) => sel === `[data-details="${question.id}"]` && thread.innerHTML.split(' ').includes(question.id) ? replyButton : null,
  });
  const parts = { '.chat-thread': thread, 'form.composer': composer };
  for (const name of ['bot-avatar', 'bot-name', 'bot-screen', 'bot-files', 'bot-add-to-chat', 'job-chips']) parts[`.${name}`] = element();
  const root = element(parts, { dataset: { bot: 'b1' } });
  const ctx = vm.createContext({
    AiNotice: { allow: async () => {} }, ...words, ...finders(element({ '#view-bot': root })),
    state: { view: 'bot', botId: 'b1', bots: [{ id: 'b1', name: 'Writer' }], jump: jump(), runs, features: [], inbox: {}, watches: {} },
    document: { addEventListener() {} }, CSS: { escape: (id) => id },
    fetch: (path) => { paths.push(path); return promise; },
    openRun: (id) => { opened.push(id); ctx.state.view = 'activity'; },
    setAway() {}, setTimeout() {}, newLine: { first: () => null }, botFigure: () => '',
    screenOffered: () => false, canMakeGroup: () => false, drawJobChips() {}, startableJobs: () => [],
    mentionSig: () => '', holdChatEnd() {}, redrawChat: (_thread, _atBottom, draw) => draw(), scrollToNew() {},
    foldLongReplies() {}, wireChoices() {}, markSearch() {}, arrivals: {}, repliesArrive: () => [], botReplyIds: () => [],
    updateChatNeeds() {}, setSendBusy() {}, placeStatusLines() {},
  });
  vm.runInContext(read('unread.js'), ctx);
  vm.runInContext(cut('const statusWords = ', '// A message box grows with its text'), ctx);
  vm.runInContext(cut('function jumpTo(el)', '// ---------- categories'), ctx);
  vm.runInContext(read('bot-chat.js'), ctx);
  // The actual renderer chooses the runs. Give each finished run a reply row without parsing HTML in the stand-in.
  ctx.botThreadHTML = (_bot, drawn) => drawn.filter((r) => r.status === 'success').map((r) => r.id).join(' ');
  ctx.waitingNotesHTML = ctx.watchesHTML = () => '';
  ctx.followBotRuns = () => {};
  return { ctx, paths, opened, row, highlighted, composer, resolve, reject };
}

for (const status of ['running', 'queued']) {
  test(`web: a fetched Board question replaces the ${status} copy and is highlighted in the chat`, async () => {
    // The question sits beyond the usual 40-run window when the finished reply finally arrives.
    const newer = Array.from({ length: 40 }, (_, i) => ({ ...question, id: `new-${i}`, startedAt: '2026-12-09T13:00:00Z' }));
    const { ctx, paths, opened, row, highlighted, resolve } = chat([...newer, { ...question, status }]);
    ctx.renderBotChat();
    assert.deepEqual(opened, []);
    assert.equal(ctx.state.view, 'bot');
    assert.deepEqual(highlighted, []);
    ctx.renderBotChat();
    assert.deepEqual(paths, ['/api/runs/question?events=0']);
    resolve(await answer(200, question)());
    await settle();
    assert.deepEqual(highlighted, [question.id]);
    assert.equal(row.classList.contains('found'), true);
    assert.equal(ctx.state.jump, null);
    assert.equal(ctx.state.view, 'bot');
    assert.deepEqual([...ctx.chatRuns('b1', null, question)].filter((r) => r.id === question.id), [question]);
    ctx.keepBoardQuestionFor('b1');
    assert.equal(vm.runInContext('boardQuestionRun', ctx).id, question.id);
    ctx.keepBoardQuestionFor('b2');
    assert.equal(vm.runInContext('boardQuestionRun', ctx), null);
  });
}

for (const [label, status, run] of [
  ['a 404', 404, { error: 'Run not found' }],
  ['a different run id', 200, { ...question, id: 'another-run' }],
  ['another bot', 200, { ...question, botId: 'b2' }],
  ['a group run', 200, { ...question, groupId: 'g1' }],
  ['a quiet run', 200, { ...question, quiet: true }],
  ['a run still working', 200, { ...question, status: 'running' }],
  ['a queued run', 200, { ...question, status: 'queued' }],
  ['a network error'],
]) {
  test(`web: ${label} ends the Board jump and leaves the chat and its draft in place`, async () => {
    const { ctx, paths, opened, highlighted, composer, resolve, reject } = chat();
    ctx.renderBotChat();
    assert.deepEqual(paths, ['/api/runs/question?events=0']);
    assert.equal(ctx.state.jump.runId, question.id);
    if (status) resolve(await answer(status, run)());
    else reject(new Error('Offline'));
    await settle();
    assert.equal(ctx.state.jump, null);
    assert.equal(vm.runInContext('boardQuestionRun', ctx), null);
    assert.equal(ctx.state.view, 'bot');
    assert.deepEqual(opened, []);
    assert.deepEqual(highlighted, []);
    assert.equal(composer.text.value, 'A draft');
  });
}

for (const [label, status, run] of [['reply', 200, question], ['404', 404, { error: 'Run not found' }]]) {
  test(`web: switching bot chats clears the pending Board jump and a late ${label} leaves the new jump alone`, async () => {
    const { ctx, opened, highlighted, resolve } = chat();
    ctx.renderBotChat();
    ctx.keepBoardQuestionFor('b2');
    assert.equal(ctx.state.jump, null);
    const nextJump = { runId: 'other', bot: { id: 'b2' } };
    ctx.state.botId = 'b2';
    ctx.state.jump = nextJump;
    resolve(await answer(status, run)());
    await settle();
    assert.equal(ctx.state.jump, nextJump);
    assert.equal(vm.runInContext('boardQuestionRun', ctx), null);
    assert.deepEqual(opened, []);
    assert.deepEqual(highlighted, []);
  });
}

test('web: a search match missing from the chat still opens the run', () => {
  const { ctx, opened, paths } = chat();
  ctx.state.jump = { runId: question.id, bot: { id: 'b1' } };
  ctx.renderBotChat();
  assert.deepEqual(opened, [question.id]);
  assert.deepEqual(paths, []);
});
