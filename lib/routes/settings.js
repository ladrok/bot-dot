// Settings (/api/settings): the defaults and the Chief's skills, quiet hours, writing first, the standing orders, the checkup, the Chief's
// name, the size of the account's boat.dev machines and the list of models.
const { NEXT, send, readBody } = require('./http');
const B = require('../bots');
const chief = require('../chief');
const feed = require('../events');
const { tr, languages } = require('../i18n'); // languages: the ones the account may choose (ADR 280)

function create(ctx) {
  const { nameChief, fromFrontDoor } = ctx;
  // Who may choose where the account's computer is and how big its Boat PC is (ADR 146, ADR 163, ADR 263): the
  // admin, on the admin page, while the machine's boat.dev key pays; the owner, in Settings, while the account's own
  // key does (the front door sets x-botdot-room on its own requests and strips it from everyone's). Never the Chief or a bot.
  const adminAsks = (req) => fromFrontDoor(req) && req.headers['x-botdot-room'] === '1';
  const mayChoose = (req, by) => (B.boatOwnKey() ? by === 'you' && req.headers['x-botdot-room'] !== '1' : by !== 'chief' && by !== 'bot' && adminAsks(req));
  const NOT_YOURS = (what) => (B.boatOwnKey()
    ? `Not done: the account pays for its Boat PC with its own boat.dev key, so its owner chooses ${what}, in Settings → Computer. Nothing was changed.`
    : `Not done: the admin chooses ${what}, on the admin page. Nothing was changed.`);
  const OWN_NOT_YOURS = "Not done: the owner moves the account's computer to their own PC or away from it, in Settings → Computer. Nothing was changed.";
  // The library skills of a list, in its order (what the owner may give the Chief).
  const librarySkills = (names) => (Array.isArray(names) ? names.map((n) => String(n).trim().toLowerCase()).filter((n) => B.skills.NAME_RE.test(n) && B.skills.read(n)) : names);
  return async function routes(req, res, url, { parts, m, by, standing }) {
    if (parts[0] === 'settings') {
      if (parts[1] === 'refresh-models' && m === 'POST') {
        if (url.searchParams.has('catalog')) await B.settings.refreshModelCatalog();
        else if (!(await B.settings.refreshChoices())) return send(res, 502, { error: tr(req.lang, "Couldn't refresh the provider's reasoning levels.") });
        return send(res, 200, { settings: B.settings.get(), ...B.settings.choices(req.lang), languages: languages() });
      }
      // What each bot, the Chief, the account default and the background calls run on now (#1684): read only, for the Chief.
      if (parts[1] === 'models-in-use' && !parts[2]) {
        if (m !== 'GET') return send(res, 405, { error: 'What runs on which model is read with a GET.' });
        return send(res, 200, require('../models-in-use').build({ settings: B.settings, bots: B.bots.list(), reviewModel: B.memory.reviewSettings().model, lang: req.lang,
          googleOnly: B.shortCallsStranded }));
      }
      // When scheduled AI reports wait till morning: the Chief may read and change just this.
      if (parts[1] === 'quiet-hours') {
        if (m === 'PUT') B.settings.update({ quietHours: { ...B.settings.get().quietHours, ...(await readBody(req)) } });
        return send(res, 200, { quietHours: B.settings.get().quietHours });
      }
      // How often and when the Chief may write first (its unasked messages, #416): the Chief may read and change just
      // this too, and whether it worries about the owner (ADR 212). Only what is passed changes; a body with none is
      // refused, as a wrong value is.
      if (parts[1] === 'writing-first') {
        if (m === 'PUT') {
          const b = await readBody(req);
          const any = ['perDay', 'times', 'weekAhead', 'care', 'careQuiet', 'questions'].some((k) => k in b);
          B.settings.update({ ...('perDay' in b || !any ? { unaskedPerDay: b.perDay ?? null } : {}), ...('times' in b ? { lookTimes: b.times } : {}), ...('weekAhead' in b ? { weekAhead: b.weekAhead } : {}), ...('care' in b ? { care: b.care } : {}), ...('careQuiet' in b ? { careQuiet: b.careQuiet } : {}), ...('questions' in b ? { questions: b.questions } : {}) });
        }
        return send(res, 200, { writingFirst: chief.looks.status() });
      }
      // The Chief's name (#41). The owner names it in setup; later they ask the Chief, whose set_your_name tool changes
      // it here, only in a turn the owner started: a bot's reply or a page must not rename it.
      if (parts[1] === 'chief-name') {
        if (m === 'PUT') {
          if (by === 'chief' && standing()?.startedBy !== 'owner') return send(res, 403, { error: 'Not done: you change your name only in a turn the user started by writing to you. Nothing was changed.' });
          try { nameChief((await readBody(req)).name); } catch (e) { return send(res, 400, { error: e.message }); }
        }
        return send(res, 200, { name: B.settings.chiefName() });
      }
      // The standing orders (ADR 322): the kinds of step botdot takes by itself, in place of a card, because the owner said it may. GET lists them; PUT { allow: kind }
      // gives one and DELETE /:kind ends it, the owner's or the Chief's in a turn the owner started. Only a kind that reaches no one can stand (lib/standing-orders.js):
      // any other is refused with 400 whatever is asked.
      if (parts[1] === 'standing-orders' && parts.length <= 3) {
        const orders = chief.standingOrders;
        const view = () => ({ standingOrders: orders.list().map((o) => ({ ...o, what: require('../prepared-actions').KINDS[o.kind].standing.label(req.lang) })), stepsToday: orders.stepsToday(), limit: require('../standing-orders').MAX_A_DAY });
        if (m === 'GET' && !parts[2]) return send(res, 200, view());
        if (by === 'bot') return send(res, 403, { error: 'Only the owner and the Chief change what botdot does by itself.' });
        if (by === 'chief' && standing()?.startedBy !== 'owner') return send(res, 403, { error: 'Not done: you change what botdot does by itself only in a turn the user started by writing to you. Nothing was changed. Say what you would have changed; the user can tell you to.' });
        if (m === 'PUT' && !parts[2]) {
          try { orders.allow(String((await readBody(req))?.allow ?? '')); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
          return send(res, 200, view());
        }
        if (m === 'DELETE' && parts[2]) {
          if (!orders.end(decodeURIComponent(parts[2]))) return send(res, 404, { error: 'There is no standing order for that kind.' });
          return send(res, 200, view());
        }
        return send(res, 405, { error: 'GET, PUT { allow } or DELETE /:kind' });
      }
      // The checkup (ADR 023): on which days and at what time it runs. It always runs and always may search the web, so
      // `on` and `webSearch` are answered as true and refused as changes (an older app's switch is told so). The owner
      // and the Chief's checkup_settings tool both change it here; a change is announced.
      if (parts[1] === 'checkup') {
        if (m === 'PUT') {
          const b = await readBody(req);
          // The Chief changes it only in a turn the owner started by writing to it.
          if (by === 'chief' && standing()?.startedBy !== 'owner') return send(res, 403, { error: 'Not done: you change the checkup only in a turn the user started by writing to you. Nothing was changed. Say what you would have changed; the user can tell you to.' });
          try { B.settings.update({ checkup: Object.fromEntries(['on', 'days', 'time', 'webSearch'].filter((k) => b[k] !== undefined).map((k) => [k, b[k]])) }); } catch (e) { return send(res, 400, { error: e.message }); }
        }
        return send(res, 200, { checkup: chief.checkups.status(req.lang) });
      }
      // The size of the account's boat.dev machines (#539): the choice and the sizes, each with whether boat.dev makes
      // it now. Only while boat.dev is set up here. Only the admin chooses it, on the admin page (ADR 163), as where the
      // computer is (ADR 146): the front door itself asks, with the header it alone sets. The owner and the Chief read it.
      // The account's own boat.dev key (#1617, ADR 263) wins over the machine's, and then the owner chooses both.
      if (parts[1] === 'boat-size') {
        if (!B.boatReady()) return send(res, 404, { error: 'boat.dev is not set up on this machine.' });
        if (m === 'PUT') {
          if (!mayChoose(req, by)) return send(res, 403, { error: NOT_YOURS("the size of the account's Boat PC") });
          try { B.settings.update({ boatSize: (await readBody(req)).size }); } catch (e) { return send(res, 400, { error: e.message }); }
        }
        return send(res, 200, { size: B.settings.get().boatSize, sizes: await B.boatSizes(), ownKey: B.boatOwnKey() });
      }
      // The account's own boat.dev key (#1617, ADR 263): checked with boat.dev, kept encrypted with the account's Vault key
      // and never answered: the apps see that one is set, what boat.dev said of it and how many machines it made. The
      // owner's alone to set, replace or remove (the Chief and a bot get 403): it makes the account's boat.dev cost the
      // owner. Removing it needs ?machines=delete or ?machines=keep when it made machines (409 says how many).
      if (parts[1] === 'boat-key' && !parts[2]) {
        if (m === 'GET') return send(res, 200, await B.boatKeyStatus({ fresh: url.searchParams.get('fresh') === '1' }));
        if (m !== 'PUT' && m !== 'DELETE') return send(res, 405, { error: 'GET, PUT or DELETE' });
        if (by !== 'you' || req.headers['x-botdot-room'] === '1') return send(res, 403, { error: 'Not done: the owner adds, replaces or removes their own boat.dev key, in Settings → Computer. Nothing was changed.' });
        try {
          if (m === 'PUT') return send(res, 200, await B.setBoatKey((await readBody(req, 4e3))?.key));
          const answer = url.searchParams.get('machines');
          const gone = await B.removeBoatKey({ deleteMachines: answer === 'delete' ? true : answer === 'keep' ? false : undefined });
          feed.emit('bots', {});
          return send(res, 200, gone);
        } catch (e) { return send(res, e.status || 400, { error: e.message, ...(e.check ? { check: e.check } : {}), ...(e.machines !== undefined ? { machines: e.machines } : {}) }); }
      }
      // Where the account's computer is (#579, ADR 098): this machine ('linux') or its Boat PC on boat.dev
      // ('boat'), for every bot with a computer. A switch moves them all there, their files copied with moveFiles.
      // Only the admin switches it, on the admin page (ADR 146): the front door itself asks, with the header it alone
      // sets and strips from every request a person sends. The owner and the Chief only read it.
      if (parts[1] === 'computer' && !parts[2]) {
        if (m === 'PUT') {
          const body = (await readBody(req)) || {};
          // The owner's own PC (ADR 331): only the owner moves the account's computer to it or away from it, in Settings;
          // the admin's page, the console, the Chief and a bot get 403. From it to boat.dev needs the account's own key.
          if (body.place === 'own' || B.computerPlace() === 'own') {
            if (by !== 'you' || req.headers['x-botdot-room'] === '1') return send(res, 403, { error: OWN_NOT_YOURS });
            if (body.place === 'boat' && !B.boatOwnKey()) return send(res, 403, { error: NOT_YOURS("where the account's computer is") });
          } else if (!mayChoose(req, by)) return send(res, 403, { error: NOT_YOURS("where the account's computer is") });
          try { B.setComputerPlace(body.place, { moveFiles: body.moveFiles === true }); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
          feed.emit('bots', {});
        } else if (m !== 'GET') return send(res, 405, { error: 'GET or PUT' });
        return send(res, 200, { place: B.computerPlace(), boat: B.boatReady(), ownKey: B.boatOwnKey(), ...(B.ownPc.status().linked ? { ownPc: true } : {}) });
      }
      if (m === 'GET') return send(res, 200, { settings: B.settings.get(), ...B.settings.choices(req.lang), languages: languages() });
      if (m === 'PUT') { // the checkup, the boat.dev size, the computer's place and the proxy have their own routes
        const { checkup: _ownRoute, boatSize: _sizeRoute, computerPlace: _placeRoute, proxy: _proxyRoute, standingOrders: _standingRoute, ...body } = await readBody(req);
        if (body.chiefSkills !== undefined) body.chiefSkills = librarySkills(body.chiefSkills); // only skills of the library
        const { chiefName, ...rest } = body;
        try { if (chiefName !== undefined) nameChief(chiefName); } catch (e) { return send(res, 400, { error: e.message }); }
        const before = B.settings.get();
        const prior = [B.settings.forHelper().model, B.settings.forChief().model];
        let settings;
        try { settings = B.settings.update(rest); } catch (e) { return send(res, 400, { error: e.message }); }
        const models = [B.settings.forHelper().model, B.settings.forChief().model];
        const changed = models.filter((model, i) => model !== prior[i]);
        // Bots can inherit the default even when the Chief and background calls both have their own models.
        const newDefault = settings.defaultModel !== before.defaultModel;
        if (newDefault) changed.push(settings.defaultModel);
        for (const connection of new Set(changed.map(B.connectionOfModel))) B.connectionBack(connection);
        if (changed.length) ctx.modelHoldsChanged();
        if (settings.language !== before.language) feed.emit('language', { language: settings.language }); // the other app follows
        return send(res, 200, { settings, ...B.settings.choices(req.lang), languages: languages() });
      }
    }
    return NEXT;
  };
}

module.exports = { create };
