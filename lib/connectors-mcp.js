#!/usr/bin/env node
// MCP server (over stdio, or served by botdot itself over HTTP, ADR 270) that lets a bot use its connected apps (Gmail, Slack, GitHub… through Composio), and the Chief
// in a turn the owner started (ADR 047). It only relays to botdot, which checks the caller may use the app and makes
// the call itself, so the Composio key and the app tokens never reach the bot or the Chief.

const { serveStdio, respond, within } = require('./mcp-rpc');

// What the server reads from `env` is what its script is started with (stdio), or what botdot keeps for the run (ADR 270).
// The body is not indented, so that every line of it stays as it was; `create` ends at `return` below.
function create(env = process.env, { signal } = {}) {
const API = env.CONNECTORS_URL;
const TOKEN = env.RUN_TOKEN;
const APPS = String(env.CONNECTOR_APPS || '').split(',').filter(Boolean);
// 'chief': the Chief's turn, which has no workspace: a file it hands an app is one the user attached in its chat.
// 'look': a look of the Chief's that reads the owner's mail and calendar (ADR 070): botdot lets only reads through.
const CHIEF = env.CONNECTOR_CALLER === 'chief';
const LOOK = env.CONNECTOR_CALLER === 'look';
// 'replay': a replay of a bot's past task (ADR 102): reads go, and botdot answers any other action with what it would
// have sent, without doing it.
const REPLAY = env.CONNECTOR_CALLER === 'replay';

// What botdot answers, also when it says no: { ok: false, error, … }.
async function post(pathname, body) {
  const res = await fetch(`${API}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bot-Dot': '1', 'X-Run-Token': TOKEN },
    body: JSON.stringify(body || {}),
    signal: within(signal, 120_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && data.ok !== false) return { ok: false, error: data.error || `HTTP ${res.status}` };
  return data;
}
async function call(pathname, body) {
  const data = await post(pathname, body);
  if (data.ok === false) throw new Error(data.error || 'botdot did not answer');
  return data;
}

// A write needs the owner's OK (ADR 010). botdot makes its card and says that the call waits; the call is then
// left unanswered while botdot is asked for the owner's answer, in slices of a long poll, as for a missing login
// (vault-mcp.js). A yes: the same call is sent again and goes through. A no, or ten minutes without an answer:
// the bot is told in botdot's own words. botdot keeps the ten minutes; this loop only gives up after 14, inside
// the 15 that Claude Code allows a tool call.
const GIVE_UP_MS = 14 * 60_000;
const NO_ANSWER = "The owner has not answered yet, so this action was not done. Don't call it again in this run and don't try it another way. Say in your reply that it is not done yet and waits for the owner's OK.";
async function runAction(args) {
  const until = Date.now() + GIVE_UP_MS;
  let r = await post('/run', args);
  while (r.ok === false && r.waits && r.requestId && Date.now() < until) {
    const w = await post('/wait', { id: r.requestId });
    if (w.ok === false) throw new Error(w.error || NO_ANSWER);
    if (w.status === 'waiting') continue;
    if (w.status !== 'allowed') throw new Error(w.text || NO_ANSWER);
    r = await post('/run', args); // the owner said yes: this call is the one that goes through
  }
  if (r.ok === false) throw new Error(r.waits ? NO_ANSWER : r.error || 'botdot did not answer');
  return r.result;
}

const text = (t) => [{ type: 'text', text: t }];
const appSchema = { type: 'string', enum: APPS, description: 'The app' };

const TOOLS = [
  {
    name: 'connector_actions',
    description: `Find actions of a connected app (${APPS.join(', ')}). Without "action" it lists the app's actions (optionally filtered by "search", e.g. "send email"). With "action" (its slug) it returns that action's full input schema. Always get the schema before running an action.`,
    inputSchema: { type: 'object', properties: { app: appSchema, search: { type: 'string' }, action: { type: 'string', description: 'Action slug, e.g. GMAIL_FETCH_EMAILS' } }, required: ['app'] },
    run: async (args) => text(JSON.stringify((await call('/actions', args)).actions, null, 1)),
  },
  {
    name: 'connector_run',
    description: REPLAY ? 'Run an action of a connected app that only reads (fetch emails, list events), with arguments that match its input schema. This is a replay: an action that sends, posts, changes or deletes is not done, and answers "dry run: not done" with what it would have sent. No file can go.' : LOOK ? "Run an action of a connected app on the owner's account that only reads (fetch emails, list events), with arguments that match its input schema. botdot refuses every action that sends, posts, changes or deletes, and hands an app no file." : "Run an action of a connected app on the owner's account, with arguments that match its input schema. " +
      "An action that sends, posts, changes or deletes waits for the owner's OK on a card: this call then takes up to ten minutes to answer, which is expected. Wait with it, and its answer says whether it was done. " +
      (CHIEF ? 'For a file (an email attachment, a file to upload), write {"$file": "<the name of a file the user attached in this chat>"} as that argument\'s value; botdot puts the file in. No other file can go. '
        : 'For a file (an email attachment, a file to upload), write {"$file": "<path in your workspace, or the name of a file you attached>"} as that argument\'s value; botdot puts the file in. ') +
      'Never type out file contents or base64 yourself. ' +
      (REPLAY || LOOK ? '' : 'Several calls of the same action in one go (delete these 4 events, archive these 10 mails): send "items" instead of "arguments", each { "label", "arguments" }, label being what the owner reads on the card (its title and date). It asks once, on one card that lists every item, then runs each, and answers with each item\'s result. Never split such a series into separate calls.'),
    // An app with two or more accounts: the Chief or a bot names the one to act through (ADR 174, ADR 221).
    inputSchema: { type: 'object', properties: { app: appSchema, action: { type: 'string', description: 'Action slug' }, arguments: { type: 'object' }, items: { type: 'array', minItems: 2, maxItems: 50, description: 'Instead of arguments: the same action on each item (2 to 50), each with its own arguments', items: { type: 'object', properties: { label: { type: 'string', description: "The item as the owner reads it: its title and date, e.g. 'Team lunch, Thu 14 Nov 12:00'" }, arguments: { type: 'object' } }, required: ['label', 'arguments'] } }, ...(LOOK || REPLAY ? {} : { account: { type: 'string', description: CHIEF ? 'Only for an app with two or more accounts: its address or the account id list_connectors gives. Without it, the newest.' : 'Only for an app with two or more accounts: the address of the one to act through, as your connected apps list it. Without it, yours.' } }) }, required: ['app', 'action'] },
    run: async (args) => text(await runAction(args)),
  },
];

const send = respond;

async function handle({ id, method, params }) {
  if (id === undefined) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'connectors', version: '0.1.0' } } });
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return send({ id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
    try { return send({ id, result: { content: await tool.run(params.arguments || {}) } }); } catch (e) { return send({ id, result: { content: text(`Error: ${e.message}`), isError: true } }); }
  }
  return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}

return { name: 'connectors', handle, tools: TOOLS.map((tool) => tool.name) };
}

module.exports = { create };
if (require.main === module) serveStdio(create(process.env));
