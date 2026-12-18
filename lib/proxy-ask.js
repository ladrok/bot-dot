// A bot whose proxy doesn't answer asks the owner to go on without it (ADR 367, #2321). Its card is a changed bot that
// asks for a setting (lib/asks.js SETTING_ASKS, `asked: 'proxy'`): the owner's yes is the same update the bot's settings
// make, `proxy: 'none'` on this bot, which stays until the owner or the Chief sets a proxy again, and the run that waited
// carries on (Milestone 6 and 8). A no keeps the proxy. Nothing goes out directly before that yes (ADR 171).
// On the Boat PC the proxy is the account's, shared by its one browser and forwarder (ADR 262), and a bot's own choice
// does not apply there: no card, the bot tells the owner where to test the proxy, as before.
const { cleanRef } = require('./proxies');

const RECENTLY = "The owner said no to going on without your proxy this week: don't ask again. Tell them it doesn't answer and that they can test it in Settings → Proxy.";

// asks: lib/asks.js. proxies: lib/proxies.js (get: id -> its public view, never the login). accountProxy(): the
// account's choice in Settings ('' or 'none' for none). asked(runId): that run made or joined a card for the owner.
function create({ asks, proxies, accountProxy, asked = () => {} }) {
  // The proxy a bot goes out through on its own computer (ADR 171): its own choice, else the account's. Its public
  // view, or null.
  function proxyOf(bot) {
    const ref = cleanRef(bot.proxy);
    if (ref === 'none') return null;
    const id = ref || cleanRef(accountProxy());
    return id && id !== 'none' ? proxies.get(id) : null;
  }
  // The card for this bot, made or joined; throws with words for the bot when there is nothing to ask.
  function request({ bot, runId = null, reason = '' }) {
    if (bot.computer === 'boat') throw new Error("On the Boat PC your proxy is the account's, for every bot there, so the owner can't let you go on without it. Tell them it doesn't answer and that they can test or change it in Settings → Proxy. Nothing went out directly.");
    const p = proxyOf(bot);
    if (!p) throw new Error('You have no proxy: your browser and commands go out directly already. Nothing to ask.');
    if (asks.declinedRecently(bot.id, 'proxy')) throw new Error(RECENTLY);
    if (runId) asked(runId);
    return asks.add({ kind: 'bot-change', botId: bot.id, by: 'bot', asked: 'proxy', name: p.name, reason, ...(runId ? { runId } : {}), changes: { proxy: 'none' }, before: { proxy: bot.proxy ?? '' } }, { runId, bot });
  }
  return { request, proxyOf };
}

module.exports = { create, RECENTLY };
