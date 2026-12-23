// Cards about the owner's Passwords (lib/cards/index.js says what each entry is): a switch of a saved login, a secret to save,
// a secret kept in a file, and an entry to remove. None of these yeses is ever given unseen.
const secretFilesLib = require('../secret-files');
const vaultLib = require('../vault');
const { inTime } = require('../routes/http');
const { tr } = require('../i18n');
const { TEXT_MAX, oneLine, clipTo, listed, around, refusal } = require('./words');

// A switch of a saved login that a bot can ask the owner to turn on (kind 'vault-switch'), by its field on the
// login (lib/vault.js, lib/bitwarden.js). name: what the Vault's form calls it. title and grant: the card's question
// and what a yes gives, in the owner's words; warning: what the card warns of.
const VAULT_SWITCHES = {
  insecureTls: {
    name: 'Accept self-signed certificate',
    title: (bot, login, lang = 'en') => tr(lang, 'Let {bot} accept a self-signed certificate for “{login}”?', { bot, login }),
    grant: (login, lang = 'en') => tr(lang, 'use “{login}” with a self-signed certificate', { login }),
  },
  inComputer: {
    name: 'Usable in its computer',
    title: (bot, login, lang = 'en') => tr(lang, 'Let {bot} use “{login}” in its computer?', { bot, login }),
    grant: (login, lang = 'en') => tr(lang, 'use “{login}” in your computer with run_with_login', { login }),
    // Every bot works on the account's computer with sudo (ADR 035): what one is given there, all can read.
    warning: (bot, lang = 'en') => tr(lang, "{bot} and every other bot on the account's computer will be able to read this secret: they all work there with sudo. Only for a secret that guards something on that computer.", { bot }),
  },
};
// A switch's name as a card draws it.
const switchName = (key, lang = 'en') => ({ insecureTls: tr(lang, 'Accept self-signed certificate'), inComputer: tr(lang, 'Usable in its computer') }[key] || VAULT_SWITCHES[key]?.name);
// A secret a bot asks to save in the Vault (kind 'vault-save', ADR 153) is one card per bot and entry name, any case.
const saveKey = (a) => String(a.name || '').trim().toLowerCase();
// A secret of the Vault kept in a file (kind 'vault-file', #253): what its card warns of, by where the file is.
const fileWarning = (bot, target, lang = 'en') => (target === 'computer'
  ? tr(lang, "The secret stays on disk in this file. {bot} and every other bot on the account's computer can read it: they all work there with sudo. No bot ever sees it in its chat.", { bot })
  : tr(lang, 'The secret stays on disk in this file on {target}: anyone who can read files there can read it. No bot ever sees it in its chat.', { target }));
const fileNames = (a, lang = 'en') => listed((a.entries || []).map((e) => `“${oneLine(e.name, 60)}”`), lang);
const fileWhere = (a, lang = 'en') => (lang === 'en' || a.target !== 'computer' ? secretFilesLib.whereOf(a) : `${tr(lang, "the account's computer")}:${a.path}`);

const locked = (on) => { if (on.bitwarden.configured() && !on.bitwarden.unlocked()) throw refusal(409, 'Your Bitwarden is locked. Unlock it, then allow this again.'); };
// The bot that asked, or its card goes: there is nobody to give it to.
function askingBot(a, on) {
  const bot = on.B.bots.get(a.botId);
  if (!bot) { on.asks.take(a.id); throw refusal(404, 'That bot is gone.'); }
  return bot;
}
const removing = new Set(); // ids of the cards whose entry is being moved to the Trash
const beingRemoved = (a) => { if (removing.has(a.id)) throw refusal(409, 'It is being moved to the Trash already: wait a moment, then look again.'); };

const KINDS = {
  // { botId, loginId, loginName, site, vaultSwitch: 'insecureTls' | 'inComputer', reason }: a switch of a login shared with
  // the bot (ask_vault_switch). One card per bot, login and switch.
  'vault-switch': {
    view(a, { botName, lang }) {
      // Every word is the server's: the login by its name and address, the switch by the name the Vault's form gives it.
      const sw = VAULT_SWITCHES[a.vaultSwitch];
      const login = oneLine(a.loginName);
      return {
        title: sw.title(botName, login, lang),
        parts: [
          { label: tr(lang, 'Login'), now: a.site ? `${login} (${oneLine(a.site)})` : login },
          { label: tr(lang, 'Switch'), now: switchName(a.vaultSwitch, lang) },
          { label: tr(lang, 'Only for'), now: tr(lang, 'this login, for every bot it is shared with') },
        ],
        ...(sw.warning ? { warning: sw.warning(botName, lang) } : {}),
        yes: tr(lang, 'Allow'),
      };
    },
    text: (a, { lang }) => around(a.loginName, (login) => tr(lang, 'Asks to turn on “{switch}” for “{login}”', { switch: switchName(a.vaultSwitch, lang), login })),
    same: (a, ask) => a.loginId === ask.loginId && a.vaultSwitch === ask.vaultSwitch,
    no: (a, on) => on.decline(a),
    holds: (a) => [{ vaultSwitch: `${a.loginId}:${a.vaultSwitch}` }],
    grants: (a, lang) => [VAULT_SWITCHES[a.vaultSwitch].grant(oneLine(a.loginName), lang)],
    done(a, { botName, name, lang }) {
      const v = { setting: switchName(a.vaultSwitch, lang), login: name(a.loginName), bot: botName };
      return { approved: tr(lang, 'Approved: “{setting}” on “{login}” for {bot}.', v), declined: tr(lang, 'Declined: “{setting}” on “{login}” for {bot}.', v), done: tr(lang, '“{setting}” is on for the login “{login}” now.', v) };
    },
    own: () => true, onCard: () => true, byName: true,
    // Turned on for that login, and nothing else of it changes. The login must still be there and still be shared with that
    // bot; otherwise nothing changes and the card goes. Bitwarden that is locked refuses the change, and the card stays.
    async yes(a, body, on) {
      const bot = askingBot(a, on);
      locked(on);
      const login = on.store().list().find((e) => e.id === a.loginId);
      if (!login || !(login.allowedBots || []).includes(bot.id)) {
        on.asks.take(a.id);
        throw refusal(409, `The login “${a.loginName}” is no longer shared with ${bot.name}, so nothing was changed.`);
      }
      await on.store().update(login.id, { [a.vaultSwitch]: true });
      console.log(`[vault] the owner turned on ${a.vaultSwitch} for "${login.name}", asked by ${bot.id}`);
      return { ok: true, ...on.carryOnAfter(on.asks.take(a.id), true) };
    },
  },
  // (ADR 153) { botId, name, site, username, type, itemId?, from: 'file' | 'generate', path?, secret, reason }: a secret the bot asks
  // to save in the Vault as a login shared with it, read from a file on its computer or made by botdot. secret: the value,
  // encrypted with the Vault's key (lib/vault.js), never in what the apps are sent; the owner reads it on the card with
  // Show. itemId: the login of that name it replaces. One card per bot and name: asked again, it holds what was asked last.
  'vault-save': {
    view(a, { botName, lang }) {
      // The entry by its name and address, where the secret comes from, and who may use it. The secret itself is not
      // in the rows: the apps read it on the owner's Show (GET /api/asks/:id/secret), in `secret`'s words.
      const entry = oneLine(a.name);
      return {
        title: a.itemId ? tr(lang, 'Let {bot} replace the secret of “{entry}”?', { bot: botName, entry }) : tr(lang, 'Let {bot} save “{entry}” in Passwords?', { bot: botName, entry }),
        parts: [
          { label: tr(lang, 'Entry'), now: a.site ? `${entry} (${oneLine(a.site)})` : entry },
          ...(a.username ? [{ label: tr(lang, 'Username'), now: oneLine(a.username) }] : []),
          { label: tr(lang, 'Source'), now: a.from === 'generate' ? tr(lang, 'made by botdot') : tr(lang, '{path} on its computer', { path: oneLine(a.path) }) },
          { label: tr(lang, 'Shared with'), now: botName },
        ],
        secret: { label: tr(lang, 'Secret'), show: tr(lang, 'Show'), hide: tr(lang, 'Hide') },
        yes: tr(lang, 'Save'),
      };
    },
    text: (a, { lang }) => around(a.name, (entry) => (a.itemId ? tr(lang, 'Asks to replace the secret of “{entry}”', { entry }) : tr(lang, 'Asks to save “{entry}” in Passwords', { entry }))),
    same: (a, ask) => saveKey(a) === saveKey(ask),
    again: (a, ask) => !!Object.assign(a, { ...ask, reason: String(ask.reason || '').trim().slice(0, 300) }),
    no: (a, on) => on.decline(a),
    holds: (a) => [{ vaultSave: saveKey(a) }],
    grants: (a, lang) => [tr(lang, 'save “{entry}” in Passwords (it is there now, shared with you: use it by that name)', { entry: oneLine(a.name) })],
    done(a, { botName, name, lang }) {
      const v = { entry: name(a.name), bot: botName };
      return { approved: tr(lang, 'Approved: saving “{entry}” in Passwords for {bot}.', v), declined: tr(lang, 'Declined: saving “{entry}” in Passwords for {bot}.', v), done: tr(lang, '“{entry}” is in Passwords now.', v) };
    },
    own: () => true, onCard: () => true, byName: true,
    shown: (a) => ({ ...a, secret: undefined }),
    // Saved as a login shared with that bot, or as the new secret of the login of that name shared with it, and the bot
    // carries on. A login that changed meanwhile (gone, no longer shared with the bot, or a new one of that name) gets
    // nothing: the card goes. Bitwarden that is locked refuses it, and the card stays. The secret leaves the card only into
    // the Vault.
    async yes(a, body, on) {
      const bot = askingBot(a, on);
      locked(on);
      const same = on.store().list().find((e) => String(e.name).trim().toLowerCase() === String(a.name).trim().toLowerCase());
      const mine = same && (same.kind || 'login') === 'login' && (same.allowedBots || []).includes(bot.id);
      if (a.itemId ? !(same && same.id === a.itemId && mine) : same) {
        on.asks.take(a.id);
        throw refusal(409, a.itemId ? `“${a.name}” is no longer a login of ${bot.name}'s, so nothing was saved.` : `“${a.name}” is in Passwords already, so nothing was saved.`);
      }
      let password = vaultLib.decrypt(a.secret);
      try {
        if (a.itemId) await on.store().update(a.itemId, { password, ...(a.username !== undefined ? { username: a.username } : {}) });
        else await on.store().add({ name: a.name, site: a.site, username: a.username || '', password, type: a.type, allowedBots: [bot.id] });
      } finally { password = null; }
      on.audit(a.itemId ? 'vault.secret-replaced' : 'vault.saved', 'you', { login: String(a.name).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 100), bot: bot.id });
      console.log(`[vault] the owner saved "${a.name}", asked by ${bot.id}`);
      return { ok: true, ...on.carryOnAfter(on.asks.take(a.id), true) };
    },
  },
  // (#253) { botId, place, entries: [{ id, name }], target: 'computer' | 'user@host', sshKey, path, mode, owner, reason }: secrets of the
  // Vault the bot asks to keep in a file (place_secret_file, lib/secret-files.js). One card per place.
  'vault-file': {
    view(a, { botName, lang }) {
      // The secrets by their names, where the file goes, and who can read it there. The bot never sees the values.
      return {
        title: tr(lang, 'Let {bot} keep {secrets} in a file?', { bot: botName, secrets: fileNames(a, lang) }),
        parts: [
          { label: (a.entries || []).length > 1 ? tr(lang, 'Secrets') : tr(lang, 'Secret'), now: fileNames(a, lang) },
          { label: tr(lang, 'File'), now: fileWhere(a, lang) },
          { label: tr(lang, 'Mode'), now: a.owner ? tr(lang, '{mode}, owned by {owner}', { mode: a.mode, owner: oneLine(a.owner, 40) }) : `${a.mode}` },
          ...(a.template ? [{ label: tr(lang, 'Text'), now: a.template }] : []),
          { label: tr(lang, 'Written by'), now: tr(lang, 'botdot, again when it changes in Passwords; you can remove it from Passwords page') },
        ],
        warning: fileWarning(botName, a.target, lang),
        yes: tr(lang, 'Allow'),
      };
    },
    text: (a, { lang }) => clipTo(tr(lang, 'Asks to keep {secrets} in a file at {where}', { secrets: fileNames(a, lang), where: fileWhere(a, lang) }), TEXT_MAX),
    same: (a, ask) => a.place === ask.place,
    no: (a, on) => on.decline(a),
    holds: (a) => [{ vaultFile: a.place }],
    grants: (a, lang = 'en') => [tr(lang, 'keep {names} in the file {file} with place_secret_file', { names: fileNames(a, lang), file: fileWhere(a, lang) })],
    done(a, { botName, lang }) {
      const v = { names: fileNames(a, lang), file: fileWhere(a, lang), bot: botName };
      return { approved: tr(lang, 'Approved: keeping {names} in a file for {bot}.', v), declined: tr(lang, 'Declined: keeping {names} in a file for {bot}.', v), done: tr(lang, '{bot} may keep {names} in {file} now.', v) };
    },
    own: () => true, onCard: () => true, byName: true,
    // That place may be written from now on, by that bot; the run that waited carries on and writes it. Nothing is written here.
    yes(a, body, on) {
      const bot = askingBot(a, on);
      const r = on.secretFiles.allow(a);
      on.audit('secret-file.allowed', 'you', { bot: bot.id, where: secretFilesLib.whereOf(r) });
      return { ok: true, ...on.carryOnAfter(on.asks.take(a.id), true) };
    },
  },
  // (#132) { botId, itemId, loginName, site, reason }: an entry of the bot's Vault list, shared with it or not, that the bot asks
  // the owner to move to Bitwarden's Trash: never gone for good. One card per bot and entry. The Chief asks for it too
  // (#183): botId null, and chatId, the Chief chat it asked in, where its yes tells the Chief. "Allow all" may give its yes:
  // the owner restores an entry from the Trash for 30 days, and its card shows all a yes does.
  'vault-remove': {
    view(a, { botName, lang }) {
      // The entry by its name and address, the bot that asks, and where a yes moves it: Bitwarden's Trash, never gone for good.
      // The Chief's ask (#183) has no bot.
      const entry = oneLine(a.loginName);
      const asker = a.botId ? botName : tr(lang, 'the Chief');
      return {
        title: tr(lang, 'Let {bot} remove “{entry}” from Passwords?', { bot: asker, entry }),
        parts: [
          { label: tr(lang, 'Entry'), now: a.site ? `${entry} (${oneLine(a.site)})` : entry },
          { label: tr(lang, 'Asked by'), now: asker },
          { label: tr(lang, 'Goes to'), now: tr(lang, "Bitwarden's Trash, where you can restore it for 30 days") },
        ],
        yes: tr(lang, 'Allow'),
      };
    },
    text: (a, { lang }) => around(a.loginName, (entry) => tr(lang, 'Asks to remove “{entry}” from Passwords', { entry })),
    same: (a, ask) => a.itemId === ask.itemId,
    // An entry that is being moved to the Trash after a yes can't be said no to any more.
    no(a, on) { beingRemoved(a); return on.decline(a); },
    holds: (a) => [{ vaultRemove: a.itemId }],
    grants: (a, lang) => [tr(lang, "remove “{entry}” from Passwords (it is in Bitwarden's Trash now)", { entry: oneLine(a.loginName) })],
    done(a, { name, lang }) {
      const v = { entry: name(a.loginName) };
      return { approved: tr(lang, 'Approved: removing “{entry}” from Passwords.', v), declined: tr(lang, 'Declined: removing “{entry}” from Passwords.', v), done: tr(lang, "“{entry}” is in Bitwarden's Trash now.", v) };
    },
    onCard: () => true, byName: true,
    // Through the queue every bw command waits in (lib/bitwarden.js). The entry must still be in the Vault and in the bots'
    // list; otherwise nothing changes and the card goes. Bitwarden that is locked refuses it, and the card stays. One
    // removal at a time for each card: a second press while Bitwarden works answers 409. A Bitwarden that answers late
    // gets a 503 in time; the removal goes on, and the card goes once it is done.
    async yes(a, body, on) {
      const bot = a.botId ? on.B.bots.get(a.botId) : null;
      if (a.botId && !bot) { on.asks.take(a.id); throw refusal(404, 'That bot is gone.'); }
      beingRemoved(a);
      if (!on.bitwarden.configured()) { on.asks.take(a.id); throw refusal(409, 'Your Passwords are not in Bitwarden, which has the Trash, so nothing was removed.'); }
      if (!on.bitwarden.unlocked()) throw refusal(409, 'Your Bitwarden is locked. Unlock it, then allow this again.');
      const entry = on.bitwarden.list().find((e) => e.id === a.itemId && !e.reprompt);
      if (!entry) { on.asks.take(a.id); throw refusal(409, `“${a.loginName}” is no longer in Passwords, so nothing was removed.`); }
      removing.add(a.id);
      const work = on.bitwarden.remove(entry.id).then(() => {
        console.log(`[vault] the owner moved "${entry.name}" to Bitwarden's Trash, asked by ${bot ? bot.id : 'the Chief'}`);
        // Another bot's card for the same entry has nothing left to ask.
        on.asks.drop((x) => x.kind === 'vault-remove' && x.itemId === entry.id && x.id !== a.id);
        // A no given meanwhile took the card already: the entry is in the Trash all the same, and nothing carries on.
        return on.asks.list().some((x) => x.id === a.id) ? on.carryOnAfter(on.asks.take(a.id), true) : {};
      }).finally(() => removing.delete(a.id));
      work.catch(() => {});
      return { ok: true, ...(await inTime(work, { late: 'It goes to the Trash once it answers.', failed: 'Nothing was removed: try again.' })) };
    },
  },
};

module.exports = { KINDS, VAULT_SWITCHES, saveKey };
