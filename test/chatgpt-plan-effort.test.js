// A model of a ChatGPT plan takes the reasoning levels its catalog lists, and a run on it is given the chosen one.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startServer, makeBot, waitFor } = require('./helpers');

const reason = (effort) => ({ effort, description: 'The ' + effort + ' level.' });

test('the catalog\'s reasoning levels are kept: the ones a Codex run takes, once each, with the default if it is one of them', async (t) => {
  const catalog = [
    { slug: 'sol', display_name: 'Sol', visibility: 'list', default_reasoning_level: 'medium',
      supported_reasoning_levels: [reason('low'), reason('medium'), reason('low'), reason('high'), reason('xhigh'), reason('minimal'), reason('none'), { effort: 7 }, null] },
    { slug: 'plain', display_name: 'Plain', visibility: 'list', default_reasoning_level: 'high', supported_reasoning_levels: [] },
    { slug: 'odd', display_name: 'Odd', visibility: 'list', default_reasoning_level: 'minimal', supported_reasoning_levels: [reason('minimal'), reason('high')] },
    { slug: 'older', display_name: 'Older', visibility: 'list' },
    { slug: 'hidden', display_name: 'Hidden', visibility: 'hide', supported_reasoning_levels: [reason('low')] },
  ];
  const upstream = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ models: catalog })); });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  process.env.BOT_DOT_TEST_TICK = '1';
  process.env.BOT_DOT_TEST_CHATGPT_URL = `http://127.0.0.1:${upstream.address().port}`;
  const openai = require('../lib/chatgpt-openai');
  assert.deepEqual(await openai.listModels('token'), [
    { id: 'sol', name: 'Sol', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' },
    { id: 'plain', name: 'Plain', efforts: [] },
    { id: 'odd', name: 'Odd', efforts: ['high'] },
    { id: 'older', name: 'Older', efforts: [] },
  ]);
});

test('a ChatGPT plan model offers its levels and a run on it is given the chosen one', async (t) => {
  const turns = [];
  const upstream = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ models: [
        { slug: 'sol', display_name: 'GPT Sol', visibility: 'list', default_reasoning_level: 'medium', supported_reasoning_levels: [reason('low'), reason('medium'), reason('high')] },
        { slug: 'flat', display_name: 'GPT Flat', visibility: 'list', supported_reasoning_levels: [] },
        { slug: 'old', display_name: 'GPT Old', visibility: 'list', supported_reasoning_levels: [reason('low'), reason('xhigh')] },
      ] }));
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (body.observed) turns.push({ model: body.model, effort: body.observed.effort });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed' }, fixture: { text: 'Done.' } })}\n\n`);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => { upstream.closeAllConnections(); return new Promise((resolve) => upstream.close(resolve)); });

  // A connection saved as it was before levels were kept: `old` has none, and the server reads them on its start.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), require('./run').SCRATCH_PREFIX));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = '94c87eb6-274d-4c7f-a75b-3090fec599ae';
  const config = path.join(dir, 'config');
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'chatgpt-plan.json'), JSON.stringify({ hostId: 'urn:uuid:' + id, connections: {
    [id]: { id, status: 'ready', access: 'test-plan-access', background: false, models: [
      { id: 'sol', name: 'GPT Sol', efforts: ['low', 'medium', 'high'] }, { id: 'flat', name: 'GPT Flat', efforts: [] }, { id: 'old', name: 'GPT Old' },
    ] },
  } }), { mode: 0o600 });
  const srv = await startServer({ dir, env: {
    BOT_DOT_REACH: 'local', BOT_DOT_TEST_CHATGPT_URL: `http://127.0.0.1:${upstream.address().port}`,
    CODEX_BIN: path.join(__dirname, 'fixtures', 'fake-codex.js'),
  } });
  t.after(() => srv.stop());
  const plan = (model) => `chatgpt:${id}:${model}`;
  const listed = async () => (await srv.api('/settings')).data;
  const byId = (data, model) => data.models.find((m) => m.id === plan(model));

  await waitFor(async () => byId(await listed(), 'old').effort, { what: 'the levels of an older connection to be read' });
  const data = await listed();
  assert.deepEqual([byId(data, 'sol').effort, byId(data, 'sol').efforts], [true, ['low', 'medium', 'high']]);
  assert.deepEqual([byId(data, 'flat').effort, byId(data, 'flat').efforts], [false, []]);
  assert.deepEqual(byId(data, 'old').efforts, ['low', 'xhigh']);
  // Every level a model offers has a name in the page's list of levels, or the select would not draw it.
  for (const model of ['sol', 'old']) for (const level of byId(data, model).efforts) assert.ok(data.efforts.some((e) => e.id === level && e.label), level);

  const run = async (bot) => {
    const started = (await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'Say it.' } })).data;
    assert.equal((await srv.finished(started.id)).result, 'Done.');
    return started;
  };
  const effortOf = async (bot) => {
    const before = turns.length;
    const started = await run(bot);
    await waitFor(() => turns.length > before, { what: 'the turn to reach the model' });
    return [turns.at(-1).effort, (await srv.api(`/runs?botId=${bot.id}`)).data.find((r) => r.id === started.id).effort];
  };

  assert.equal((await srv.api('/settings', { method: 'PUT', body: { defaultModel: plan('sol'), defaultEffort: 'high' } })).status, 200);
  assert.equal((await listed()).settings.defaultEffort, 'high');
  // A bot's own level, else the account's: the one the model offers.
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Own', model: plan('sol'), effort: 'low' })), ['low', 'low']);
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Follows', model: plan('sol') })), ['high', 'high']);
  // A level the model does not offer is dropped, and the account's follows; where that is not offered either, the model's own runs.
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Beyond', model: plan('sol'), effort: 'xhigh' })), ['high', 'high']);
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Dropped', model: plan('old'), effort: 'medium' })), [undefined, null]);
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Flat', model: plan('flat'), effort: 'low' })), [undefined, null]);
  assert.deepEqual(await effortOf(await makeBot(srv, { name: 'Extra', model: plan('old'), effort: 'xhigh' })), ['xhigh', 'xhigh']);
});
