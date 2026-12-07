// Composio's trigger API, a step at a time, on a TEST project, for #1936. Not run by the research ticket (no test key).
// Node 22, no dependencies. The key is read from COMPOSIO_API_KEY and never printed.
//
//   node trial.mjs type  <TRIGGER_SLUG>                        the config and payload fields of a trigger type
//   node trial.mjs create <TRIGGER_SLUG> <user_id> [webhook|poll] [minutes]   makes one; prints type and fallback_reason
//   node trial.mjs list [connected_account_id]                 active and disabled instances (type, disabled_at)
//   node trial.mjs subscribe <https url>                       the project's one webhook subscription; prints its id
//   node trial.mjs enabled-events <subscription id> <event>...  e.g. composio.trigger.message composio.trigger.disabled
//   node trial.mjs delete <ti_...>
//
// Every request is the REST call the docs show (https://docs.composio.dev/docs/setting-up-triggers/...). A response is
// printed without any field that could hold the test account's mail or calendar text: only ids, types and times.
const BASE = process.env.COMPOSIO_API_URL || 'https://backend.composio.dev/api/v3.1';
const KEY = process.env.COMPOSIO_API_KEY;
// The key travels in a header: only to https (or a local http test server), and a redirect is never followed (fetch would resend `x-api-key` to the new host).
{ const u = new URL(BASE); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))) { console.error('COMPOSIO_API_URL must be https (or http://127.0.0.1).'); process.exit(2); } }
if (!KEY) { console.error('Set COMPOSIO_API_KEY to the key of a throwaway TEST project, never a real account\'s.'); process.exit(2); }

async function api(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'x-api-key': KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  console.error(`${method} ${path} -> ${res.status}  (rate limit left: ${res.headers.get('x-ratelimit-remaining') ?? '?'})`);
  if (!res.ok) { console.error(JSON.stringify(data).slice(0, 400)); process.exit(1); }
  return data;
}
const show = (o) => console.log(JSON.stringify(o, null, 2));
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]));

const [cmd, a, b, c, d] = process.argv.slice(2);
if (cmd === 'type') {
  const t = await api('GET', `/triggers_types/${encodeURIComponent(a)}`);
  show({ ...pick(t, ['slug', 'type', 'toolkit', 'version']), config: Object.keys(t.config?.properties || {}), payload: Object.keys(t.payload?.properties || {}) });
} else if (cmd === 'create') {
  if (!a || !b || (c && !['webhook', 'poll'].includes(c)) || (d && !(Number(d) > 0))) { console.error('create <TRIGGER_SLUG> <user_id> [webhook|poll] [minutes>0]'); process.exit(2); }
  const r = await api('POST', `/trigger_instances/${encodeURIComponent(a)}/upsert`, { user_id: b, ...(c ? { type: c } : {}), ...(d ? { polling_interval: Number(d) } : {}) });
  show(pick(r, ['trigger_id', 'type', 'fallback_reason', 'polling_interval']));
} else if (cmd === 'list') {
  const q = new URLSearchParams({ show_disabled: 'true', ...(a ? { connected_account_ids: a } : {}) });
  const r = await api('GET', `/trigger_instances/active?${q}`);
  show((r.items || []).map((t) => pick(t, ['id', 'trigger_name', 'type', 'connected_account_id', 'polling_interval', 'fallback_reason', 'disabled_at'])));
} else if (cmd === 'subscribe') {
  if (!/^https:\/\//.test(a || '')) { console.error('subscribe <https url>: deliveries carry the test account\'s events, so the address must be https.'); process.exit(2); }
  const body = { webhook_url: a, enabled_events: ['composio.trigger.message', 'composio.trigger.disabled', 'composio.connected_account.expired'], version: 'V3' };
  const r = await api('POST', '/webhook_subscriptions', body); // 409 if the project has one: use enabled-events or the dashboard
  show(pick(r, ['id', 'webhook_url', 'version', 'enabled_events'])); console.error('The signing secret is in the response\'s `secret`: read it from the dashboard or GET /webhook_subscriptions/<id>, and keep it out of logs.');
} else if (cmd === 'enabled-events') {
  show(pick(await api('PATCH', `/webhook_subscriptions/${encodeURIComponent(a)}`, { enabled_events: process.argv.slice(4) }), ['id', 'enabled_events']));
} else if (cmd === 'delete') {
  show(await api('DELETE', `/trigger_instances/manage/${encodeURIComponent(a)}`));
} else { console.error('Commands: type, create, list, subscribe, enabled-events, delete (see the top of this file).'); process.exit(2); }
