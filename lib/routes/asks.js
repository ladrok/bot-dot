// What a bot or the Chief asks the owner for (lib/asks.js), and the owner's yes or no on it, which each kind of card takes
// itself (lib/cards/).
const { NEXT, send, httpError, readBody } = require('./http');
const B = require('../bots');
const crypto = require('crypto');
const asksLib = require('../asks');
const { kindOf } = require('../cards');
const vaultLib = require('../vault');
const { connectRefusal } = require('./connectors');
const mcpClient = require('../mcp-client');

// What the apps may have of a card, by its kind. Of one this botdot does not know, only what every card has: the rest may be
// a secret that only the botdot that made it knows to hide.
const shownOf = (a, lang) => {
  const kind = kindOf(a);
  if (!kind) return { id: a.id, kind: a.kind, botId: a.botId, reason: a.reason, at: a.at, ...(a.chatId ? { chatId: a.chatId } : {}) };
  return kind.shown?.(a, lang) || a;
};

function create(ctx) {
  const { asks, connectorApprovals, tools, askText, yesOn, thenField, groupOfCard, runOfAsk, batchOf, askSkill, connectAsks } = ctx;
  const carryOnAfter = (ask, yes) => ctx.carryOnAfter(ask, yes, { byOwner: yes });
  // What a card's own yes and no (lib/cards/index.js) reach. decline(a): a no as most cards take it; it starts nothing by
  // itself, but for a run that waited for several asks and was allowed another, it is the last answer. close: how the card
  // is closed, where its kind does that itself.
  const on = { ...ctx, B, carryOnAfter,
    decline(a, close = () => carryOnAfter(asks.take(a.id, { declined: true }), false)) {
      // A refused action is not completion of the approved assignment, even if its model exits normally.
      require('./company').refuseDispatchRuns(a);
      close();
      return { ok: true, declined: true };
    },
  };
  // The owner's answer on one ask, as `POST /api/asks/:id` takes it ({ yes, always }): the answer's body, or an error
  // with its status. Each card's own buttons and "Allow all" and "Decline all" on a card of several (#277) send it.
  // A card of a kind this botdot does not know can only be declined: its yes does nothing at all.
  async function answer(a, body) {
    const kind = kindOf(a);
    if (body.yes === true) {
      if (!kind) throw httpError(409, "This botdot doesn't know this kind of card, so nothing was done. Decline it.");
      return kind.yes(a, body, on);
    }
    return kind ? kind.no(a, on) : on.decline(a);
  }
  // "Allow all" or "Decline all" on the card of everything one run, or the Chief in one chat, waits on (#277, ADR
  // 056): each ask of it answered in turn, oldest first, as its own buttons answer it, so that a run that waits for
  // several carries on once, after the last. Allow all gives no yes that needs the owner's own (`own`, a Vault
  // secret or an action too long to show in full): those stay, as `left`. An ask that can't be answered keeps its
  // card and says why in `answers`; the others are answered all the same.
  // ids: the asks the card shows, where the app sends them: an app that leaves some kinds out of its list (GET
  // /api/asks without ?override=1) answers only what it drew. One answer per card at a time.
  const answering = new Set(); // ids of the cards being answered
  async function answerBatch(id, yes, ids = null) {
    const list = asks.list();
    const mine = list.filter((a) => batchOf(a, list).batch?.id === id && (!ids || ids.includes(a.id)));
    if (!mine.length) throw httpError(404, 'That card was already answered.');
    if (answering.has(id)) throw httpError(409, 'That card is being answered already: wait a moment, then look again.');
    answering.add(id);
    const answers = [];
    const left = [];
    try {
      for (const a of mine) {
        if (yes && batchOf(a, list).batch.own) { left.push(a.id); continue; }
        if (!asks.list().some((x) => x.id === a.id)) continue; // answered meanwhile, on its own card
        try {
          answers.push({ id: a.id, ...(await answer(a, { yes })) });
        } catch (e) {
          if (!e.status) console.error(`[asks] ${a.id} of the card ${id}: ${e.stack || e.message}`);
          answers.push({ id: a.id, ok: false, status: e.status || 500, error: e.status ? e.message : 'Something went wrong' });
        }
      }
    } finally { answering.delete(id); }
    return { ok: true, answers, left };
  }
  return async function routes(req, res, url, { parts, m, by, chiefChat, standing }) {
    // What bots and the Chief asked for: the owner's yes or no (Needs you). The Chief may only ask for a skill or a tool.
    if (parts[0] === 'asks') {
      // What the apps may have of a card, by its kind: never a secret a bot asks to save, nor a tool's pinned list.
      // The runs that wait for an ask stay on the server, with the moments they and the Chief's chat count from: its
      // card gets `then`, what a yes would start.
      // In the language of whoever asks (ADR 108): what a bot or the Chief wrote in it stays as they wrote it.
      const lang = req.lang;
      const view = (a, list = null) => { const b = a.botId && B.bots.get(a.botId); return { ...shownOf(a, lang), runs: undefined, runsAt: undefined, chatAt: undefined, ...asksLib.proposalView(a, b?.name, { appName: B.appName, lang, botNameOf: (id) => B.bots.get(id)?.name || null }), text: askText(a, lang), ...yesOn(a), ...thenField(a, lang), ...groupOfCard(runOfAsk(a)), ...batchOf(a, list, lang), bot: b ? { id: b.id, name: b.name, color: b.color } : null, forBots: (a.forBots || []).map((id) => B.bots.get(id)).filter(Boolean).map((b) => ({ id: b.id, name: b.name, color: b.color })) }; };
      // Read for the cards: an action in a connected app that nobody waits for, and whose yes could start nothing
      // any more, goes now and is not drawn (ADR 010).
      // A kind that an app from before it would draw as a skill to install, with a yes that does it unseen, is listed only
      // for an app that asks for it by name (`byName`, lib/cards/index.js): vault-switch=1, chief-action=1, update=1.
      if (!parts[1] && m === 'GET') {
        connectorApprovals.look();
        const list = asks.list().filter((a) => !kindOf(a)?.byName || url.searchParams.get(a.kind) === '1');
        return send(res, 200, list.map((a) => view(a, list)));
      }
      // Show on the card of a secret a bot asks to save (ADR 153): the owner reads what a yes would save. Only the
      // owner: the Chief is refused, and a bot's run never reaches this route.
      if (parts[1] && parts[2] === 'secret' && !parts[3] && m === 'GET') {
        if (by === 'chief') return send(res, 403, { error: 'Only the owner sees it.' });
        const a = asks.list().find((x) => x.id === parts[1] && x.kind === 'vault-save');
        if (!a) return send(res, 404, { error: 'That request was already answered.' });
        return send(res, 200, { value: vaultLib.decrypt(a.secret) });
      }
      // A missing app's card (ADR 168): whether the sign-in its Connect opened is done, asked by the app as the owner
      // comes back from that page; an ACTIVE connection settles the card. Only the owner.
      if (parts[1] && parts[2] === 'connect' && !parts[3] && m === 'GET') {
        if (by === 'chief') return send(res, 403, { error: 'Only the owner connects an app.' });
        const a = asks.list().find((x) => x.id === parts[1] && x.kind === 'connect-app');
        if (!a) return send(res, 404, { error: 'That request was already answered.' });
        try { return send(res, 200, await connectAsks.check(a)); } catch (e) { return send(res, 502, { error: e.message }); }
      }
      const body = await readBody(req);
      // Its Connect: the app's sign-in page, as the Connectors page's Connect opens it, and the card keeps the connection
      // it makes. Before POST /asks/:id, which would take it for a no. Only the owner. Composio's refusal turns the card
      // to setup, with Composio's words in plain ones.
      if (parts[1] && parts[2] === 'connect' && !parts[3] && m === 'POST') {
        if (by === 'chief') return send(res, 403, { error: 'Only the owner connects an app.' });
        const a = asks.list().find((x) => x.id === parts[1] && x.kind === 'connect-app');
        if (!a) return send(res, 404, { error: 'That request was already answered.' });
        const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        try {
          return send(res, 200, await connectAsks.connect(a, `${proto}://${req.headers.host}/connectors/done`));
        } catch (e) {
          // A Connect pressed again meanwhile: the newer one has the card, and this one only answers its own press.
          if (e.superseded || !connectAsks.current(a.id, e.attempt)) return send(res, 502, { error: e.message });
          // The key refused meanwhile, or gone: the card asks for the key.
          if (e.status === 401 || e.code === 'not-configured') connectAsks.toSetup(a, { key: true });
          if (e.setup || e.status === 401 || e.code === 'not-configured') return send(res, 409, { error: e.message, mode: 'setup' });
          // Our own words (an app that signs in only through the owner's developer app) stand as they are.
          if (!e.composio && (e.constructor !== Error || e.status)) throw e;
          const err = e.composio ? await connectRefusal(e, a.app) : e;
          // Asked again while Composio's refusal was put in words: the card may be a newer Connect's by now.
          if (!connectAsks.current(a.id, e.attempt)) return send(res, 502, { error: err.message, ...(err.code ? { code: err.code } : {}) });
          connectAsks.toSetup(a, { error: err.message });
          return send(res, 502, { error: err.message, ...(err.code ? { code: err.code } : {}), mode: 'setup' });
        }
      }
      if (!parts[1] && m === 'POST') {
        // A tool for one bot: resolved into a pinned list now (or, from a link, downloaded for its checksum), installed only on the owner's Install.
        const text = (value) => (typeof value === 'string' ? value : null);
        if (body.kind === 'tool') {
          const { ask, already } = await tools.ask({ botId: body.bot, name: body.name, reason: body.reason, chatId: text(body.chatId), run: text(body.run), link: text(body.link), command: text(body.command), version: text(body.version), what: text(body.what) });
          // A tool from the registry the owner asked the Chief for, in a turn of theirs that read nothing from outside,
          // is installed now (ADR 176): their message is the OK. A link, or a bot's request, still waits for Install.
          const turn = by === 'chief' ? standing?.() : null;
          const owners = !already && ask.tool.source?.type === 'registry' && ask.askedBy === 'chief' && turn?.startedBy === 'owner' && !turn.web && !turn.read.length;
          if (owners) { tools.approve(ask); return send(res, 201, { ...view(ask), installing: true }); }
          return send(res, 201, view(ask));
        }
        // A remote MCP server of the owner's (ADR 266): the Chief proposes it by name and address, in its chat. The card
        // only opens the Apps page: the owner adds the server there and pastes its key, never in a chat.
        if (body.kind === 'mcp-server') {
          if (by !== 'chief') return send(res, 403, { error: "Only the Chief's tools offer an MCP server's card." });
          let address;
          try { address = mcpClient.parseAddress(body.url); } catch (e) { return send(res, 400, { error: e.message }); }
          const label = (text(body.name) || '').replace(/\s+/g, ' ').slice(0, 60);
          if (!label) return send(res, 400, { error: 'Say what the server is called.' });
          if (B.customServers.list().some((s) => B.customServers.sameAddress(s.url, address.href))) return send(res, 409, { error: `${label} is already added: use it with remote_tools and remote_call.` });
          const app = `new-mcp-${crypto.createHash('sha256').update(address.href).digest('hex').slice(0, 8)}`;
          // Not now on its card holds the next one for the same address, as for any Connect card (CONNECT_HOLD_HOURS).
          if (asks.connectDeclined(null, app)) return send(res, 200, { notNow: true, name: label }); // not `held`: that word means held for the owner's OK
          const joined = asks.list().some((x) => x.kind === 'connect-app' && x.app === app);
          const ask = asks.add({ kind: 'connect-app', botId: null, app, name: label, mode: 'server', serverUrl: address.href, reason: text(body.reason) || '', chatId: chiefChat });
          return send(res, joined ? 200 : 201, { ...view(ask), joined });
        }
        // A missing app (ADR 168): the Chief offers its Connect card, in its chat, for itself or for a bot (`bot`), with
        // the bot's run that waits for it (`run`). Only the Chief's tools. Composio is asked first (connectAsks.chiefNeed).
        if (body.kind === 'connect-app') {
          if (by !== 'chief') return send(res, 403, { error: "Only the Chief's tools offer a Connect card." });
          const botId = text(body.bot) || text(body.botId);
          if (botId && !B.bots.get(botId)) return send(res, 404, { error: `No bot with id ${botId}. Use list_bots to see the ids.` });
          let r;
          try { r = await connectAsks.chiefNeed({ botId, app: body.app, reason: text(body.reason) || '', runId: text(body.run), chatId: chiefChat, another: body.another === true }); } catch (e) { return send(res, 400, { error: e.message }); }
          // An app that works already gets no card: the Chief uses it, or gives it to the bot (a card of its own, ADR 047).
          if (r.connected) return send(res, 409, { error: `${r.name} is connected already: use it. Every bot has it unless the owner took it away.`, connected: true });
          if (r.held) return send(res, 409, { error: `The owner said not now to ${r.name} today. Say in one line what you couldn't do without it.`, held: true });
          return send(res, r.joined ? 200 : 201, { ...view(r.ask), joined: r.joined });
        }
        if (body.kind !== 'skill') return send(res, 400, { error: 'Only a skill, a tool or a Connect card can be asked for here.' });
        const a = await askSkill({ url: body.url, botId: null, forBots: Array.isArray(body.bots) ? body.bots.filter((id) => B.bots.get(id)) : [], reason: body.reason, chatId: chiefChat });
        return send(res, 201, view(a));
      }
      if (parts[1] === 'batch' && parts[2] && !parts[3] && m === 'POST') {
        if (by === 'chief') return send(res, 403, { error: 'Only the owner answers these.' });
        return send(res, 200, await answerBatch(parts[2], body.yes === true, Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : null));
      }
      if (parts[1] && m === 'POST') {
        if (by === 'chief') return send(res, 403, { error: 'Only the owner answers these.' });
        const a = asks.list().find((x) => x.id === parts[1]);
        if (!a) return send(res, 404, { error: 'That request was already answered.' });
        return send(res, 200, await answer(a, body));
      }
    }
    return NEXT;
  };
}

module.exports = { create };
