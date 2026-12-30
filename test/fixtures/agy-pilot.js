// The operator's pilot (ADR 352, ADR 355) as the tests of `agy` run it: a real server with one bot that answers its owner's chat through
// the pinned `agy`, whose model is a fake Gemini server (test/fixtures/fake-gemini-gateway.js).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, makeBot, waitFor } = require('../helpers');
const { gateway } = require('./fake-gemini-gateway');
const { agyBinary } = require('./agy-binary');

const BROKER = process.env.BOT_DOT_TEST_AGY_BROKER === '1';
const MODEL = 'agy-fixture';
const ANSWER = 'The pilot found exactly zero scheduled jobs.';
const PLANTED = ['AGENTS.md', 'GEMINI.md'];
const INERT = ['manage_task', 'list_resources', 'read_resource'];

// Which tool results the model got, as the text agy sent it.
const textOf = (response) => JSON.stringify(response?.response ?? response ?? '');

// `app`: a stand-in connected app (helpers fakeConnectedApp) the bot is connected to. `botOptions`: more of the bot. `models`: what the
// account lists (the first is the one the pilot runs). `start(env)` starts the server of this folder again, as it was started, once `srv` has been stopped.
async function pilot(t, { respond, env = {}, plant = false, app = null, botOptions = {}, models = [MODEL, 'agy-other'] } = {}) {
  const found = await agyBinary();
  if (found.skip) return t.skip(found.skip) ?? null;
  const gw = await gateway({ models, respond });
  t.after(() => gw.close());
  const setup = await startServer({ broker: BROKER, env: app?.env || {} });
  let bot, other;
  try {
    if (app) await app.connect(setup);
    bot = await makeBot(setup, { name: 'Agy pilot', prompt: 'PILOT_ASSIGNMENT: Check scheduled jobs for the owner.', systemPrompt: 'PILOT_RULE: Only answer about these jobs.', ...botOptions });
    other = await makeBot(setup, { name: 'Another bot' });
  } finally { await setup.stop(); }
  if (plant) {
    // Instruction files of the places agy reads them from, and of the ones a bot or the owner has: none of them may reach the model.
    for (const folder of [setup.data, path.join(setup.data, 'workspaces', bot.id), path.join(setup.dir, 'home'), setup.dir, path.dirname(setup.dir)]) {
      for (const name of PLANTED) { try { fs.writeFileSync(path.join(folder, name), `PLANTED_${name}_RULE`); } catch { /* not ours to write */ } }
    }
  }
  const start = (more = {}) => startServer({ dir: setup.dir, broker: BROKER, env: {
    ...(app?.env || {}),
    BOT_DOT_AGY_PILOT_BOT: bot.id,
    BOT_DOT_AGY_MODEL: models[0],
    AGY_BIN: found.bin,
    BOT_DOT_AGY_TEST_GATEWAY: gw.url,
    BOT_DOT_RUNS_MAX: '1',
    ...env,
    ...more,
  } });
  const srv = await start();
  t.after(() => srv.stop());
  const run = async (prompt, who = bot) => {
    const response = await srv.api(`/bots/${who.id}/run`, { method: 'POST', body: { prompt } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    return response.data;
  };
  const finished = (id, timeout = 60_000) => waitFor(async () => {
    const { data } = await srv.api(`/runs/${id}`);
    return data.status && !['running', 'queued'].includes(data.status) ? data : null;
  }, { what: `run ${id} to finish`, timeout });
  const area = () => BROKER ? path.join(srv.data, 'agy-runs', bot.id) : path.join(srv.data, 'run-config');
  const folders = () => fs.existsSync(area()) ? fs.readdirSync(area()).filter((name) => name.startsWith('botdot-agy-')) : [];
  return { srv, bot, other, run, finished, gw, area, folders, start };
}


// What the model does for one of botdot's tools: it names the tool as `agy` declared it (`mcp_<server>_<tool>`), or, for a tool botdot
// told it of in its instructions, asks `call_mcp_tool` for it.
const useTool = (call, server, tool, args = {}) => (call.names.includes(`mcp_${server}_${tool}`)
  ? { functionCall: { name: `mcp_${server}_${tool}`, args: { ...args, toolSummary: 'using a tool' } } }
  : { functionCall: { name: 'call_mcp_tool', args: { ServerName: server, ToolName: tool, Arguments: args } } });
// The result of the tool the model called last, as the text `agy` handed it.
const resultOf = (call) => JSON.stringify(call.response?.response ?? call.response ?? '');
// The token of a run's own tools, from its private folder: the run's, and no other run's.
const tokenOf = (folder, server = 'self') => {
  const config = JSON.parse(fs.readFileSync(path.join(folder, 'gemini', 'config', 'mcp_config.json'), 'utf8'));
  return /Bearer ([0-9a-f]+)/.exec(config.mcpServers[server].headers.Authorization)[1];
};

// The user `agy` runs as for a bot under the broker (ADR 380): its tools answer that user, and no command of the bot's.
// A bot that has not run has no user yet: the last number stands for it.
const agyUid = (srv, bot) => (JSON.parse(fs.readFileSync(path.join(srv.data, 'identities.json'), 'utf8')).bots[bot.id] ?? 61999) + 1000;

module.exports = { agyUid, BROKER, MODEL, ANSWER, INERT, textOf, pilot, useTool, resultOf, tokenOf };
