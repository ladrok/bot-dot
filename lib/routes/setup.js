// The setup page (/api/setup, lib/setup.js): where setup stands, and signing Claude in or out from the browser.
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const chief = require('../chief');
const fs = require('../principal-fs');
const { tr } = require('../i18n');
const { signedIn } = require('../setup');
const chatgpt = require('../chatgpt-plan');
const { canManage } = require('./chatgpt');
const { isConnection } = require('../custom-responses');
const mistral = require('../mistral-api-key');
const vibeRuntime = require('../vibe-runtime');
const vibePlan = require('../vibe-plan');
const vibe = require('../vibe-run');
const agyGoogle = require('../agy-google');
const agyRuntime = require('../agy-runtime');

// The address a phone opens this botdot at, when the page came through the front door on a public domain over https
// (BOT_DOT_REACH=public), or null: a tailnet name, the loopback and a bare IP address are not one.
/** @param {string} host @param {unknown} proto */
function publicHost(host, proto) {
  if (proto !== 'https' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  if (host.endsWith('.ts.net') || /^[0-9.]+$/.test(host) || host.endsWith('.localhost')) return null;
  return host;
}

const claudeReady = (claude) => !!((claude.loggedIn || claude.providers?.length) && !claude.error);

// The model that "Meet your Chief of Staff" gives the account when Claude is not signed in: the one the owner connected instead,
// else ''. Until then the account default stays on Claude, so server.js asks it too, to tell the apps nothing of a Claude that
// nothing is going to run on (#2610).
const connectedModel = () => B.settings.projectKey.preferred() || B.settings.customResponses.preferred() || (B.settings.vibePlan.ready() && vibePlan.MODEL)
  || (vibeRuntime.available() && B.settings.mistralKey.preferred()) || (agyRuntime.accountAvailable() && B.settings.googleSignIn.preferred()) || '';

function checkInterview() {
  try { chief.interview.tick(); } catch (e) { console.error(`[interview] ${e.message}`); }
}

function create(ctx) {
  const { bitwarden, setup, claudeStatus, ALLOWED_HOSTS, PORT, sawClaude, saysHeld, nameChief, projectKeyChanged, projectKeyStatus,
    customResponsesChanged, customResponsesStatus, mistralChanged, mistralStatus, googleChanged, googleStatus } = ctx;
  return async function routes(req, res, url, { parts, m, by }) {
    // First-run setup: what's ready, what's left, and signing in to Claude from the browser.
    if (parts[0] === 'setup') {
      if (parts[1] === 'custom-responses' && parts.length <= 3) {
        if (by !== 'you' || req.headers['x-botdot-room'] === '1') return send(res, 403, { error: tr(req.lang, 'Only the owner can manage model connections.') });
        const connections = B.settings.customResponses;
        const id = parts[2];
        if (!id && m === 'GET') return send(res, 200, { connections: customResponsesStatus() });
        if (id === 'models' && m === 'POST') return send(res, 200, { models: await connections.discover(await readBody(req, 16384), req.lang) });
        if ((!id && m === 'POST') || (isConnection(id) && m === 'PUT')) {
          const saved = await connections.save(id, await readBody(req, 16384), req.lang);
          customResponsesChanged(saved.id, { revoke: saved.replaced, reset: true });
          return send(res, id ? 200 : 201, { connections: customResponsesStatus() });
        }
        if (isConnection(id) && m === 'DELETE') {
          await connections.remove(id, req.lang);
          customResponsesChanged(id, { remove: true, reset: true });
          return send(res, 200, { connections: customResponsesStatus() });
        }
        return send(res, 405, { error: 'Method not supported' });
      }
      if (parts[1] === vibePlan.CONNECTION && parts.length <= 3 && vibeRuntime.planAvailable()) {
        if (by !== 'you' || req.headers['x-botdot-room'] === '1' || req.headers['x-botdot-sandbox']) {
          return send(res, 403, { error: tr(req.lang, 'Only the owner can manage model connections.') });
        }
        const plan = B.settings.vibePlan;
        if (parts[2] === 'login' && m === 'POST') {
          await plan.begin(req.lang, (credential, signal) => vibe.verifyPlan(B.identity, req.lang, credential, signal), ctx.vibePlanChanged);
        } else if (!parts[2] && m === 'DELETE') await plan.signOut(ctx.vibePlanChanged);
        else if (parts[2] === 'login' && m === 'DELETE') plan.cancel();
        else if (parts[2] || m !== 'GET') return send(res, 405, { error: 'Method not supported' });
        return send(res, 200, plan.status());
      }
      if (parts[1] === mistral.CONNECTION && !parts[2]) {
        if (!vibeRuntime.available()) return send(res, 404, { error: 'Unknown endpoint' });
        if (by !== 'you' || req.headers['x-botdot-room'] === '1') return send(res, 403, { error: tr(req.lang, 'Only the owner can manage model connections.') });
        const key = B.settings.mistralKey;
        if (m === 'PUT') {
          const saved = await key.save((await readBody(req, 8192))?.key, req.lang);
          mistralChanged({ revoke: saved.replaced, reset: true });
        } else if (m === 'POST') {
          try { await key.verify(req.lang); }
          catch (error) {
            if (error.invalid) mistralChanged({ revoke: error.keyVersion });
            throw error;
          }
          mistralChanged({ reset: true });
        } else if (m === 'DELETE') {
          const result = await key.remove();
          mistralChanged({ revoke: result.removed, remove: true, reset: true });
        } else if (m !== 'GET') return send(res, 405, { error: 'Method not supported' });
        return send(res, 200, mistralStatus());
      }
      // The owner's Google sign-in for the Antigravity CLI (ADR 356): start it for a link, finish it with the code, check it, end it.
      if (parts[1] === agyGoogle.CONNECTION && parts.length <= 4) {
        if (by !== 'you' || req.headers['x-botdot-room'] === '1' || req.headers['x-botdot-sandbox']) return send(res, 403, { error: tr(req.lang, 'Only the owner can manage model connections.') });
        // On every account (ADR 359); where the pinned CLI can't run, the status says why and nothing can be started.
        if (!agyRuntime.accountAvailable()) {
          if (!parts[2] && m === 'GET') return send(res, 200, agyGoogle.notHere(req.lang));
          return send(res, 409, { error: agyGoogle.whyNot(req.lang) });
        }
        const google = B.settings.googleSignIn;
        const login = parts[2] === 'login';
        if (!parts[2]) {
          if (m === 'POST') {
            try { await google.verify(req.lang); }
            catch (error) {
              if (error.invalid) googleChanged({ revoke: error.keyVersion });
              throw error;
            }
            googleChanged({ reset: true });
          } else if (m === 'DELETE') {
            const result = await google.signOut();
            googleChanged({ revoke: result.removed, remove: true, reset: true });
          } else if (m !== 'GET') return send(res, 405, { error: 'Method not supported' });
          return send(res, 200, googleStatus());
        }
        if (login && !parts[3] && m === 'POST') { await google.begin(req.lang); return send(res, 200, googleStatus()); }
        if (login && !parts[3] && m === 'DELETE') { google.cancel(); return send(res, 200, googleStatus()); }
        if (login && parts[3] === 'paste' && !parts[4] && m === 'POST') {
          const saved = await google.paste((await readBody(req, 8192))?.code, req.lang);
          googleChanged({ revoke: saved.replaced, reset: true });
          return send(res, 200, googleStatus());
        }
        return send(res, 404, { error: 'Unknown endpoint' });
      }
      if (parts[1] === 'openai-project-key' && !parts[2]) {
        if (by !== 'you' || req.headers['x-botdot-room'] === '1') return send(res, 403, { error: tr(req.lang, 'Only the owner can manage the OpenAI project key.') });
        const key = B.settings.projectKey;
        if (m === 'GET') return send(res, 200, projectKeyStatus());
        if (m === 'PUT') {
          await key.save((await readBody(req, 8192))?.key, req.lang);
          projectKeyChanged({ replace: true });
        } else if (m === 'POST') {
          const before = key.status().status;
          try { await key.verify(req.lang); } catch (error) {
            if (before !== key.status().status) projectKeyChanged();
            throw error;
          }
          projectKeyChanged({ replace: true });
        } else if (m === 'DELETE') {
          await key.remove();
          projectKeyChanged({ remove: true });
        } else return send(res, 405, { error: 'Method not supported' });
        return send(res, 200, projectKeyStatus());
      }
      if (!parts[1] && m === 'GET') {
        const host = (req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
        const docker = await B.computers.dockerStatus();
        const bw = await bitwarden.status();
        const meaning = await B.memory.semanticStatus().catch(() => null);
        const pub = publicHost(host, req.headers['x-forwarded-proto']);
        const tailnet = !!req.headers['tailscale-user-login'] || host.endsWith('.ts.net');
        const tailnetHost = [...ALLOWED_HOSTS].find((h) => h.endsWith('.ts.net')) || null;
        // The address a phone opens, as a QR code botdot drew (lib/routes/drops.js): scanned, not typed (ADR 200).
        const phoneHost = tailnet ? host : pub || tailnetHost;
        const claude = await claudeStatus(url.searchParams.has('fresh'));
        const openaiProjectKey = projectKeyStatus();
        const showsChatgpt = by === 'you' && canManage(req, ctx.fromFrontDoor(req));
        const chiefModel = B.settings.forChief().model;
        const plan = showsChatgpt ? chatgpt.selection(chiefModel) : null;
        const chatgptReady = !!plan && !chatgpt.problem(plan.registration, plan.model, 'owner', req.lang);
        const owner = by === 'you' && req.headers['x-botdot-room'] !== '1';
        const customResponses = owner ? customResponsesStatus() : undefined;
        const mistralApiKey = owner && vibeRuntime.available() ? mistralStatus() : undefined;
        const agyGoogleStatus = owner && !req.headers['x-botdot-sandbox'] ? agyRuntime.accountAvailable() ? googleStatus() : agyGoogle.notHere(req.lang) : undefined;
        return send(res, 200, {
          ...setup.get(),
          chiefName: B.settings.chiefName(),
          claude,
          openaiProjectKey,
          mistralApiKey,
          vibePlan: owner && !req.headers['x-botdot-sandbox'] && vibeRuntime.planAvailable() ? B.settings.vibePlan.status() : undefined,
          agyGoogle: agyGoogleStatus,
          customResponses,
          modelReady: claudeReady(claude) || B.settings.projectKey.ready() || !!B.settings.customResponses.preferred() || B.settings.vibePlan.ready() || (vibeRuntime.available() && B.settings.mistralKey.ready()) || (agyRuntime.accountAvailable() && B.settings.googleSignIn.ready()) || chatgptReady,
          ...(showsChatgpt ? {
            chatgpt: chatgpt.status(),
            chatgptModel: plan ? chiefModel : '',
            chatgptReady,
          } : {}),
          providers: setup.providers(), // the model providers Claude Code can run on (ADR 255): what an app offers
          running: B.activeCount() + chief.activeCount(),
          docker: { ok: docker.ok, error: docker.error, image: docker.image },
          access: {
            host,
            tailnet,
            public: pub,
            tailnetHost,
            qr: phoneHost ? require('./drops').qrSvg(`https://${phoneHost}`) : null,
            port: PORT,
            docker: fs.existsSync('/.dockerenv'),
          },
          bitwarden: { installed: bw.installed, configured: bw.configured, unlocked: bw.unlocked },
          connectors: { configured: B.connectors.configured() },
          meaning: meaning ? { enabled: !!meaning.enabled, available: meaning.server !== 'built-in' || !!(meaning.binary && meaning.modelFile) } : null,
        });
      }
      if (!parts[1] && m === 'PUT') {
        const b = await readBody(req);
        if (b.chatgptModel !== undefined) {
          if (by !== 'you' || !canManage(req, ctx.fromFrontDoor(req))) return send(res, 404, { error: 'Unknown endpoint' });
          if (!chatgpt.choices().some(({ id }) => id === b.chatgptModel)) {
            return send(res, 400, { error: tr(req.lang, 'This model is unavailable on your ChatGPT connection.') });
          }
          B.settings.update({ defaultModel: b.chatgptModel, chiefModel: b.chatgptModel });
        }
        // The answer to the question for the Chief's name (#41): '' keeps "Chief of Staff". It counts as asked either way.
        if (b.chiefName !== undefined) {
          try { nameChief(b.chiefName); } catch (e) { return send(res, 400, { error: e.message }); }
        }
        if (b.done && !setup.get().done && B.defaultConnection() === 'claude') {
          const claude = await claudeStatus();
          const model = connectedModel();
          if (model && !claude.error && !claudeReady(claude) && !setup.get().done && B.defaultConnection() === 'claude') {
            B.settings.update({ defaultModel: model });
            projectKeyChanged();
          }
        }
        // A fast first sign-in can beat the interview's first timer. Take stock before
        // marking Setup done, then make the question available to the first chat read.
        const first = b.done && !setup.get().done;
        if (first) checkInterview();
        const saved = setup.update({ done: b.done, timezone: b.timezone, deviceTimezone: b.deviceTimezone, ...(b.chiefName !== undefined ? { chiefNameAsked: true } : {}) });
        if (first) checkInterview();
        return send(res, 200, { ...saved, chiefName: B.settings.chiefName() });
      }
      if (parts[1] === 'claude' && parts[2] === 'login' && m === 'POST') return send(res, 200, await setup.startLogin());
      if (parts[1] === 'claude' && parts[2] === 'login' && m === 'DELETE') { setup.cancelLogin(); return send(res, 200, { ok: true }); }
      // Sign out of Claude: stop what's running first, since nothing can go on without it.
      if (parts[1] === 'claude' && !parts[2] && m === 'DELETE') {
        if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return send(res, 409, { error: "Claude is signed in with a token from the server's settings, so it can't be signed out here." });
        // Nothing to sign out of: nothing is held or stopped for it (a hold would stand for good, with no check that can tell).
        if (!B.CLAUDE_BIN) return send(res, 409, { error: "Claude Code isn't installed on this machine." });
        // On an API key, runs of Claude don't use the subscription, and a run on a provider never does: signing it out stops and holds nothing.
        if (setup.onOwnCredential()) return send(res, 200, { claude: sawClaude(await setup.logout()), stopped: 0 });
        B.claudeIs(false); // before the runs end: what waits for a bot stays waiting, where its turn would fail as not signed in
        const stopped = B.stopAllRuns('signout', 'claude') + chief.stopAll('signout', 'claude'); // the runs on Claude only; each keeps who ended it (ADR 012)
        try {
          const claude = sawClaude(await setup.logout());
          if (signedIn(claude) === null) saysHeld(); // it could not tell, and botdot holds: the apps that are open hear it
          return send(res, 200, { claude, stopped });
        } catch (e) {
          // It could not sign out: its own check said Claude is signed in, so what waits goes on, also when the check
          // made here cannot tell. Decided by the subscription's own state: the account default's sign-in (`loggedIn`)
          // is always true while it is a provider, and says nothing of Claude (#1668).
          const after = await claudeStatus(true).catch(() => null);
          if (!after || after.subscription == null) B.claudeIs(true);
          throw e;
        }
      }
      // An Anthropic API key instead of the subscription (#35): saved (and picked), which one runs use, removed.
      if (parts[1] === 'claude' && parts[2] === 'key' && m === 'PUT') return send(res, 200, { claude: sawClaude(await setup.saveApiKey((await readBody(req)).key)) });
      if (parts[1] === 'claude' && parts[2] === 'key' && m === 'DELETE') return send(res, 200, { claude: sawClaude(await setup.removeApiKey()) });
      // Another model provider beside Claude (ADR 255, ADR 267): saved or replaced (checked with it, and picking nothing), removed.
      if (parts[1] === 'claude' && parts[2] === 'provider' && parts[3] === 'models' && m === 'POST') return send(res, 200, await setup.providerCatalog(await readBody(req)));
      if (parts[1] === 'claude' && parts[2] === 'provider' && !parts[3] && m === 'PUT') return send(res, 200, { claude: sawClaude(await setup.saveProvider(await readBody(req))) });
      if (parts[1] === 'claude' && parts[2] === 'provider' && m === 'DELETE') {
        // A preset that is not saved (or a segment that is none) is 404, and nothing is written.
        if (parts[3] && !setup.providerSaved(parts[3])) return send(res, 404, { error: "That provider isn't connected." });
        return send(res, 200, { claude: sawClaude(await setup.removeProvider(parts[3])) });
      }
      if (parts[1] === 'claude' && parts[2] === 'use' && m === 'PUT') return send(res, 200, { claude: sawClaude(await setup.useClaude((await readBody(req)).use)) });
      if (parts[1] === 'claude' && parts[2] === 'code' && m === 'POST') {
        const { code } = await readBody(req);
        const claude = sawClaude(await setup.submitCode(code));
        // A sign-in starts without the hold of the usage limit (#2623): it can be another account, and where the limit still
        // stands the next refusal sets it again. Not while Claude runs on an API key, whose limit is another.
        if (claude.connection !== 'api-key') B.clearLimit();
        return send(res, 200, { claude });
      }
    }
    return NEXT;
  };
}

module.exports = { create, publicHost, connectedModel };
