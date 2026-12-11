// Connected apps (lib/connectors.js): the catalog, connecting one, and the side of their actions a bot's run and a
// Chief turn use (ADR 010, ADR 047).
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const chief = require('../chief');
const { APPS } = require('../connected-apps'); // the names of the apps people connect most
const { forBot, appError, explain, sentence } = require('../app-errors');
const { notDone } = require('../replay'); // what a replay's write answers (ADR 102)
const { grantView } = require('../asks');
const { seriesItems } = require('../connector-approvals');
const invitations = require('../invitations'); // the invitations a look's calendar read handed it (ADR 308)
const mailTodos = require('../mail-todos'); // the mails a look's Gmail or Outlook read handed it (ADR 317)
const timeBlocks = require('../time-blocks'); // and what it read of the calendar, for a time block (ADR 318)

// Composio refused a sign-in link: its words in one plain sentence for the owner who pressed Connect or Reconnect
// (#464), on the Connectors page or on a missing app's card (ADR 168). An Error with `code`.
async function connectRefusal(e, slug) {
  const name = B.connectors.SLUG_RE.test(slug) ? B.appName(slug) : 'The app';
  const err = appError(e.message, { app: slug, name, fallback: sentence(e.message) || `Couldn't connect ${name}.` });
  await explain(err, { doing: `connect ${name} to botdot`, ask: (p, o) => require('../dresser').askClaude(p, o), ms: 15_000 });
  return err;
}

function create(ctx) {
  const { connectorApprovals, fromFrontDoor, connectAsks } = ctx;
  return async function routes(req, res, url, { parts, m }) {
    // The lasting grants for every bot, "Always allow" for all bots on an action's card (ADR 201): the owner lists them
    // in Settings and revokes one; only a card's yes adds one. Not the Chief's to touch.
    if (parts[0] === 'connector-actions' && !parts[1]) {
      const listed = () => ({ grants: connectorApprovals.list(connectorApprovals.ALL).map((action) => grantView(action, B.appName)) });
      if (m === 'GET') return send(res, 200, listed());
      if (m === 'DELETE') {
        const action = String((await readBody(req)).action || '');
        const had = connectorApprovals.list(connectorApprovals.ALL).includes(action);
        if (had) connectorApprovals.revoke(connectorApprovals.ALL, action);
        return send(res, had ? 200 : 404, had ? { ok: true, ...listed() } : { error: 'There is no such grant.' });
      }
    }
    // Connectors (apps through Composio). The bot side is /api/connectors/session/*, with the run token.
    if (parts[0] === 'connectors') {
      const C = B.connectors;
      if (parts[1] === 'session' && m === 'POST') {
        // A bot's run, by its token, or a Chief turn the owner started, by its own (ADR 047). The Chief's key alone
        // opens none of these.
        // A replay of a bot's past task has a key of its own (ADR 102): its reads go, the rest is a dry run.
        const token = req.headers['x-run-token'];
        const run = B.runSession(token) || B.replaySession(token);
        const replay = run?.replay ? run : null;
        const bot = run && B.bots.get(run.botId);
        const turn = run ? null : connectorApprovals.chiefSession(token);
        if (!bot && !turn) return send(res, 403, { ok: false, error: 'This run may not use connectors.' });
        const session = turn || run;
        const request = new AbortController();
        res.once('close', () => request.abort());
        const { signal } = request;
        const body = await readBody(req);
        // One slice of this run's wait for the owner's answer on an ask it made (ADR 010): its own token, its own ask.
        if (parts[2] === 'wait') {
          const answer = await connectorApprovals.wait(session, body.id);
          return answer ? send(res, 200, { ok: true, ...answer }) : send(res, 404, { ok: false, error: 'This run has no such request.' });
        }
        const app = String(body.app || '').toLowerCase();
        try {
          // The Chief has every app that is connected, asked of Composio when it runs an action: one disconnected since
          // the turn started is refused. Finding an action reads what is known. It cannot connect one: the owner signs
          // in, from the Connect card this makes.
          if (turn) {
            // A look reads only the apps its session names (ADR 070).
            if (turn.apps && !turn.apps.includes(app)) return send(res, 200, { ok: false, error: `This look may not read ${C.SLUG_RE.test(app) ? APPS[app]?.name || B.appName(app) : 'that app'}. It reads ${turn.apps.map((a) => B.appName(a)).join(', ')} only.` });
            if (!(parts[2] === 'run' ? await C.connectedApps() : C.knownApps() || []).includes(app)) {
              const name = C.SLUG_RE.test(app) ? APPS[app]?.name || B.appName(app) : 'That app';
              // The owner gets the Connect card in this chat, and the Chief a turn here once it is connected (ADR 168).
              // A look has no chat to put it in; an app Composio doesn't know gets none.
              let r = null;
              if (C.SLUG_RE.test(app) && turn.chatId && !turn.readOnly) try { r = await connectAsks.chiefNeed({ app, chatId: turn.chatId, reason: `Your chat needed ${name}.` }); } catch (err) { console.error(`[connectors] no card for ${app}: ${err.message}`); }
              if (r?.held) return send(res, 200, { ok: false, error: `The user said not now to ${name} today, so nothing was done. Say in one line what you couldn't do without it.`, code: 'needs-connect' });
              if (r?.ask) return send(res, 200, { ok: false, error: `${name} isn't connected, so nothing was done. The user now has a card in this chat to connect it, and you get a new turn here once it is connected: say so in one line and end your reply.`, code: 'needs-connect', card: r.ask.id });
              return send(res, 200, { ok: false, error: `${name} isn't connected, so nothing was done. Call offer_connect_app for it and say in one line that its card waits; you can't connect it yourself.` });
            }
          } else if (!(bot.connectors || []).includes(app)) return send(res, 200, { ok: false, error: `You don't have the ${app} connector. Yours: ${(bot.connectors || []).join(', ') || 'none'}.` });
          if (parts[2] === 'actions') return send(res, 200, { ok: true, actions: await C.tools(app, { search: body.search, tool: body.action }) });
          if (parts[2] === 'run') {
            // A file is one in the bot's workspace or of its run; for the Chief, only one the owner attached in that chat.
            // A look has no chat and hands an app no file.
            // A replay hands none either.
            const open = turn?.readOnly ? () => { throw new Error('A look hands an app no file.'); } : replay ? () => { throw new Error('A replay hands an app no file.'); }
              : turn ? (p) => chief.attachedFile(turn.chatId, p) : (p) => B.runFile(session.runId, bot.id, p);
            // The account (ADR 174, ADR 221): the one named, by its address or id, by the Chief or a bot; else a bot's own
            // of that app, and the Chief's the newest. A look and a replay name none.
            let account = turn ? null : bot.accounts?.[app] || null;
            const named = typeof body.account === 'string' && !replay && !turn?.readOnly ? body.account.trim() : '';
            if (named) {
              const list = await C.connections();
              const c = C.accountNamed(list, app, named);
              if (!c) return send(res, 200, { ok: false, error: `${B.appName(app)} has no account "${named.slice(0, 80)}". Its accounts: ${accountsSaid(list, app, account)}.` });
              account = c.id;
            }
            // An app with two or more accounts: the card of a write says which one it goes through.
            // A Chief turn's Gmail connections are kept, for the account its draft comes from (ADR 291).
            const approvalAccount = (used) => {
              if (turn && app === 'gmail' && used?.account) (turn.gmailThrough ||= new Set()).add(used.account.id);
              return {
                account: used?.many ? used.account.label || used.account.id : null,
                accountId: session.pinConnectorAccount ? used?.account?.id : null,
              };
            };
            // A series (ADR 220): the same action on each item, asked for on one card before the first runs. The answer
            // says each item's result in the bot's order; one item's failure stops none of the others.
            if (body.items !== undefined) {
              const items = seriesItems(body.items); // throws for a list that is no series
              const results = [];
              for (const [i, it] of items.entries()) {
                try {
                  const data = await C.execute(app, String(body.action || ''), it.arguments, open, (tool, used) => connectorApprovals.authorize(session, app, tool, it.arguments, { ...(i === 0 ? { series: items } : {}), ...approvalAccount(used) }), { account, signal });
                  results.push({ label: it.label, ok: true, result: data });
                } catch (e) {
                  if (signal.aborted) return;
                  // A replay's write: not done, and it says what it would have sent (ADR 102).
                  if (e.dryRun) { results.push({ label: it.label, ok: true, result: notDone({ app, action: String(body.action || ''), arguments: it.arguments }) }); continue; }
                  if (i === 0) throw e; // nothing ran yet: the answer is the one of a single call (below)
                  // An item that asks on its own after the series' yes (none should): the items before it ran, so it
                  // is not run again with them; its card stays.
                  results.push({ label: it.label, ok: false, error: e.requestId ? "Not done: this item waits for the owner's OK on a card of its own. Don't call it again in this run." : e.appError ? forBot(e) : e.message });
                }
              }
              if (!turn && !replay) B.noteLearned(session.runId, { kind: 'connector', text: `Used ${app}: ${String(body.action).toLowerCase().replace(/_/g, ' ')} (${items.length})` });
              let out = JSON.stringify(results);
              if (out.length > 40000) out = `${out.slice(0, 40000)}… [cut off; ask for less, e.g. fewer results]`;
              return send(res, 200, { ok: true, result: out });
            }
            const data = await C.execute(app, String(body.action || ''), body.arguments || {}, open, (tool, used) => connectorApprovals.authorize(session, app, tool, body.arguments || {}, approvalAccount(used)), { account, signal });
            // A look's calendar read: the invitations in it are the only ones its message may offer an answer to (ADR 308); a mail read: the
            // mails in it are the only ones a to-do or a reminder may come from (ADR 317).
            if (turn?.readOnly) { invitations.note(token, app, body.arguments, data); mailTodos.note(token, app, data); timeBlocks.note(token, app, body.action, body.arguments, data); }
            // What the call did shows as a row under the reply: a bot's in its run; the Chief's from its turn (chief.js).
            if (!turn && !replay) B.noteLearned(session.runId, { kind: 'connector', text: `Used ${app}: ${String(body.action).toLowerCase().replace(/_/g, ' ')}` });
            let out = JSON.stringify(data);
            if (out.length > 40000) out = `${out.slice(0, 40000)}… [cut off; ask for less, e.g. fewer results]`;
            return send(res, 200, { ok: true, result: out });
          }
        } catch (e) {
          if (signal.aborted) return;
          // A replay's write: not done, and it says what it would have sent (ADR 102).
          if (e.dryRun) return send(res, 200, { ok: true, result: notDone({ app, action: String(body.action || ''), arguments: body.arguments || {} }) });
          // A write without a grant: its card is made, and the run waits for the answer on it (the wait above).
          if (e.requestId) return send(res, 200, { ok: false, needsApproval: true, waits: true, requestId: e.requestId, error: e.message });
          // A bot's run found the app not connected, signed out or without a permission it needs: the owner gets one
          // card to connect it, and the run carries on once it is (ADR 168). Not a replay's (ADR 102), nor a run a shared
          // room started, whose every step is on a card already (ADR 067). An older app draws only the Reconnect card
          // under a job's reply (#431), which a job's run still gets, once a day.
          // An account of an app with several is named by its label wherever it is said (ADR 221).
          const list = C.knownConnections();
          const many = list.filter((c) => c.toolkit === app).length > 1;
          const which = many && (e.account || e.through) ? C.labelFor(e.account || e.through) : null;
          if (e.notConnected && !turn && !replay && !B.readMeta(session.runId)?.room) {
            const old = B.noteReconnect(session.runId, e.notConnected);
            const mode = e.listed || C.reconnect().includes(e.notConnected) ? 'reconnect' : 'connect';
            let r = null;
            try { r = connectAsks.offer({ botId: bot.id, app: e.notConnected, exact: true, runId: session.runId, mode, replaces: e.account || null, reason: `Its run needed ${B.appName(e.notConnected)}${which ? ` (${which})` : ''}: ${String(body.action || '').toLowerCase().replace(/_/g, ' ')}.` }); } catch (err) { console.error(`[connectors] no card for ${e.notConnected}: ${err.message}`); }
            const name = `${r?.name || r?.ask?.name || B.appName(e.notConnected)}${which ? ` ${which}` : ''}`;
            if (r?.held) return send(res, 200, { ok: false, error: `The owner said not now to ${name} today. Say in one line what you couldn't do without it.`, code: 'needs-connect' });
            if (r?.ask) return send(res, 200, { ok: false, error: `${name} isn't connected, so nothing was done. The owner now has a card to ${r.ask.mode === 'reconnect' ? 'reconnect' : 'connect'} it; botdot starts you again on this work once it is connected. Say so in one line, stop the work that needs it and don't try it another way.`, code: 'needs-connect', card: r.ask.id });
            if (old) return send(res, 200, { ok: false, error: `${name} is signed out, so nothing was done. The owner now has a Reconnect card for it under your reply: say in one line that ${name} needs reconnecting, and don't try it again in this run.` });
          }
          // An app's own failure: in plain words, what helps, and the app's words (app-errors.js).
          const through = many ? ` This went through ${B.appName(app)} ${which || 'account'}; its accounts: ${accountsSaid(list, app, turn ? null : bot.accounts?.[app] || null)}. Name another in account when the task is about it.` : '';
          if (e.appError) return send(res, 200, { ok: false, error: `${forBot(e)}${through}`, code: e.code, action: e.action });
          return send(res, 200, { ok: false, error: `${e.message}${e.through ? through : ''}` });
        }
        return send(res, 404, { ok: false, error: 'Unknown endpoint' });
      }
      // An app's accounts as a bot or the Chief is told them: "ann@example.com (yours), bob@example.com (signed out)".
      function accountsSaid(list, slug, mine) {
        return list.filter((c) => c.toolkit === slug).map((c) => `${c.label || c.id}${[c.id === mine ? 'yours' : '', c.status === 'ACTIVE' ? '' : 'signed out'].filter(Boolean).map((x) => ` (${x})`).join('')}`).join(', ') || 'none';
      }
      const usedBy = (slug) => B.bots.list().filter((b) => (b.connectors || []).includes(slug)).map((b) => b.id);
      // The bots that act through this connection (ADR 174): the ones set to it, and those set to no account of the
      // app when it is the one their actions take (the newest working one, or the only one listed).
      const usedVia = (c, list) => {
        const fallback = C.accountFor(list, c.toolkit) || list.find((x) => x.toolkit === c.toolkit);
        return B.bots.list().filter((b) => (b.connectors || []).includes(c.toolkit) && (b.accounts?.[c.toolkit] ? b.accounts[c.toolkit] === c.id : fallback?.id === c.id)).map((b) => b.id);
      };
      // Each connection's label, and "Gmail 2" for one of two without one: the owner tells them apart.
      const labelled = (list) => list.map((c) => {
        const same = list.filter((x) => x.toolkit === c.toolkit).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        return { ...c, label: c.label || (same.length > 1 ? `${B.appName(c.toolkit)} ${same.indexOf(c) + 1}` : null), accounts: same.length };
      });
      if (!parts[1] && m === 'GET') {
        // No key yet: the apps draw the one field that takes the owner's own (botdot makes no Composio account).
        if (!C.status().configured) return send(res, 200, { ...C.status(), error: C.installKeyError() ? `The key botdot was given was refused: ${C.installKeyError()}` : null, connections: [], reconnect: [] });
        let list = [];
        let error = null;
        try { list = await C.connections(); } catch (e) { error = e.message; }
        if (C.status().keyRejected) return send(res, 200, { ...C.status(), error, connections: [] });
        const again = C.reconnect().filter((s) => !list.some((c) => c.toolkit === s));
        const apps = await Promise.all([...new Set([...list.map((c) => c.toolkit), ...again])].map((s) => C.toolkit(s).catch(() => ({ slug: s, name: s }))));
        const app = (slug) => apps.find((a) => a.slug === slug);
        return send(res, 200, {
          ...C.status(),
          error,
          connections: labelled(list).map((c) => ({ ...c, app: app(c.toolkit), usedBy: usedVia(c, list) })),
          // Connected before a switch to another Composio account (#409): offered with "Connect again".
          reconnect: again.map((s) => ({ slug: s, name: app(s)?.name || s, logo: app(s)?.logo || null, usedBy: usedBy(s) })),
        });
      }
      // The machine's Composio key (ADR 160, ADR 206), from the front door only: from the admin page, the installer or
      // the fleet console. Taken while the account has no key, never over one the owner pasted, and never again once
      // the owner removed it; a key taken from the machine follows it (a new one replaces it, null removes it). 502
      // when Composio gave no answer: the front door tries again.
      if (parts[1] === 'install-key' && m === 'POST') {
        if (!fromFrontDoor(req) || req.headers['x-botdot-room'] !== '1') return send(res, 403, { error: "Only the front door hands the machine's Composio key." });
        const body = (await readBody(req, 4e3)) || {};
        const key = body.key === null ? null : String(body.key || '').trim();
        if (key === '') return send(res, 400, { error: 'No Composio key.' });
        if (C.configured() && !C.fromMachine()) return send(res, 200, { ...C.status(), kept: true });
        if (key === null) {
          const had = C.configured();
          if (had) C.removeKey({ byMachine: true });
          return send(res, 200, { ...C.status(), removed: had });
        }
        if (C.machineDeclined() || (C.configured() && C.isKey(key))) return send(res, 200, { ...C.status(), kept: true });
        try {
          const status = await C.setKey(key, { machine: true });
          await C.connections().catch(() => {});
          return send(res, 200, { ...status, taken: true });
        } catch (e) {
          const down = ['TypeError', 'TimeoutError', 'AbortError'].includes(e.name) || (e.composio && e.status >= 500);
          if (!down) C.refuseInstallKey(e.message);
          return send(res, down ? 502 : 400, { error: e.message });
        }
      }
      if (parts[1] === 'key' && m === 'PUT') {
        const status = await C.setKey((await readBody(req)).key);
        await C.connections().catch(() => {}); // the apps a Chief turn is given, known from now (ADR 047)
        return send(res, 200, status);
      }
      if (parts[1] === 'key' && m === 'DELETE') { C.removeKey(); return send(res, 200, C.status()); }
      // Not connecting an app again after a switch: it leaves the list, and the bots lose it.
      if (parts[1] === 'reconnect' && parts[2] && m === 'DELETE') {
        const slug = String(parts[2]).toLowerCase();
        C.forgetReconnect(slug);
        for (const b of B.bots.list()) if ((b.connectors || []).includes(slug)) B.bots.update(b.id, { connectors: b.connectors.filter((x) => x !== slug) });
        return send(res, 200, { ok: true });
      }
      // botdot no longer makes or claims Composio accounts: an older app's "New Composio account" and Claim say so.
      if ((parts[1] === 'renew' || parts[1] === 'claim') && m === 'POST') return send(res, 400, { error: 'botdot no longer makes Composio accounts. Paste your own Composio API key on the Apps page.' });
      // Without a working key nothing else of Connectors is offered: the apps draw only the key field.
      if (['catalog', 'categories', 'connect'].includes(parts[1])) {
        if (!C.status().configured) return send(res, 409, { error: 'Apps need a Composio key. Add yours on this page.' });
        if (C.status().keyRejected) return send(res, 409, { error: C.rejectedError().message });
      }
      if (parts[1] === 'catalog' && m === 'GET') return send(res, 200, await C.catalog({ search: url.searchParams.get('search'), category: url.searchParams.get('category'), offset: url.searchParams.get('offset') }));
      if (parts[1] === 'categories' && m === 'GET') return send(res, 200, await C.categories());
      if (parts[1] === 'connect' && m === 'POST') {
        const body = await readBody(req);
        const slug = String(body.app || '').toLowerCase();
        // One more account (ADR 174): the bots that use the app keep the account they use now.
        if (body.another === true && C.SLUG_RE.test(slug)) await connectAsks.keepAccounts(slug);
        const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
        try {
          return send(res, 200, await C.connect(slug, `${proto}://${req.headers.host}/connectors/done`));
        } catch (e) {
          if (!e.composio) throw e;
          const err = await connectRefusal(e, slug);
          return send(res, 502, { error: err.message, code: err.code });
        }
      }
      if (parts[1] === 'connections' && parts[2]) {
        if (m === 'GET') return send(res, 200, await C.connection(parts[2]));
        // Its label (ADR 174): what the owner or the Chief calls this account. Empty clears it.
        if (m === 'PUT') {
          const body = await readBody(req, 4e3);
          try { await C.connection(parts[2]); } catch (e) { return send(res, e.code === 'not-yours' ? 403 : e.status || 400, { error: e.message }); }
          return send(res, 200, { ok: true, label: await C.setLabel(parts[2], body.label) });
        }
        if (m === 'DELETE') {
          let r;
          try { r = await C.disconnect(parts[2]); } catch (e) { return send(res, 403, { error: e.message }); }
          // Bots lose the app unless another connection of it is still there. A bot set to this account loses it all the
          // same: another account is not the one it was given (ADR 174).
          if (r.toolkit) for (const b of B.bots.list()) if ((b.connectors || []).includes(r.toolkit) && (!r.left || b.accounts?.[r.toolkit] === parts[2])) B.bots.update(b.id, { connectors: b.connectors.filter((x) => x !== r.toolkit) });
          return send(res, 200, { ok: true, note: r.note });
        }
      }
      // Which bots may use an app.
      if (parts[1] === 'apps' && parts[2] && parts[3] === 'bots' && m === 'PUT') {
        const slug = String(parts[2]).toLowerCase();
        if (!C.SLUG_RE.test(slug)) return send(res, 400, { error: 'Unknown app' });
        const body = await readBody(req);
        const want = Array.isArray(body.bots) ? body.bots : [];
        // account: the bots of one account (ADR 174). A bot picked moves to it; one left out that was on it loses the app.
        const account = typeof body.account === 'string' && body.account ? body.account : null;
        if (account) {
          const list = await C.connections();
          const c = list.find((x) => x.id === account && x.toolkit === slug);
          if (!c) return send(res, 404, { error: 'No such account of that app.' });
          const via = usedVia(c, list);
          for (const b of B.bots.list()) {
            if (want.includes(b.id) && (!via.includes(b.id) || b.accounts?.[slug] !== account)) B.bots.update(b.id, { connectors: [...new Set([...(b.connectors || []), slug])], accounts: { ...(b.accounts || {}), [slug]: account } });
            if (!want.includes(b.id) && via.includes(b.id)) B.bots.update(b.id, { connectors: b.connectors.filter((x) => x !== slug) });
          }
          return send(res, 200, { ok: true, usedBy: usedVia(c, list) });
        }
        for (const b of B.bots.list()) {
          const has = (b.connectors || []).includes(slug);
          if (want.includes(b.id) && !has) { B.bots.update(b.id, { connectors: [...(b.connectors || []), slug] }); }
          if (!want.includes(b.id) && has) { B.bots.update(b.id, { connectors: b.connectors.filter((x) => x !== slug) }); }
        }
        return send(res, 200, { ok: true, usedBy: usedBy(slug) });
      }
      return send(res, 404, { error: 'Unknown endpoint' });
    }
    return NEXT;
  };
}

module.exports = { create, connectRefusal };
