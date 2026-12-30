// Cards for one thing that waits to be done (lib/cards/index.js says what each entry is): an action in a connected app, a step
// that cannot be undone, what the Chief changes after it read the web, a rule lifted, and a shared room's tool and post.
const crypto = require('crypto');
const cronWords = require('../cron-words');
const { isCustomApp } = require('../custom-app');
const { tr, upper } = require('../i18n');
const { TEXT_MAX, oneLine, clipTo, around, appWord, actionRows, fitRows, CARD_ROWS, ROWS_MAX, byName, refusal } = require('./words');

// ---------- what the Chief changes after it read the web ----------

// What the Chief changes after it read the web that the owner may let through for good, by type (#280): a yes with
// "Always allow" on such a card lets every later request of that type through after the web too, until the owner
// asks the Chief to take it back (remove_after_web_grant). Never a removal, a bot's task, a bot, a job, a skill, a
// key, the checkup or anything that reaches out: a Board change whose body names an
// address or a saved login (an http read sends a request out) is no such type, and waits on its card as before.
// A reminder is none either: it needs no card at all (ADR 249).
const AFTER_WEB_TYPES = {
  board: { label: 'changes to your Board', does: 'arrange and change tiles on your Board', routes: [['PUT', /^dashboard\/layout$/], ['POST', /^dashboard\/tiles$/], ['PUT', /^dashboard\/tiles\/[^/]+(\/value)?$/]], checkBody: true },
  'quiet-hours': { label: 'changes to your quiet hours', does: 'change your quiet hours', routes: [['PUT', /^settings\/quiet-hours$/]] },
  'writing-first': { label: 'changes to when the Chief writes first', does: 'change how often it writes first', routes: [['PUT', /^settings\/writing-first$/]] },
};
// Whether a request's body reaches out: an address or a saved login anywhere in it.
const reachesOut = (v, depth = 0) => {
  if (typeof v === 'string') return /\b[a-z][a-z0-9+.-]*:\/\//i.test(v);
  if (!v || typeof v !== 'object' || depth > 50) return depth > 50;
  return Object.entries(v).some(([k, x]) => (!Array.isArray(v) && /^(url|login|logins)$/i.test(k)) || reachesOut(x, depth + 1));
};
// The type of a request of the Chief's, by its method, path and body, or null when it is none that may be always allowed.
function afterWebType(method, path, body) {
  const found = Object.entries(AFTER_WEB_TYPES).find(([, t]) => t.routes.some(([m, re]) => m === method && re.test(path)));
  if (!found || (found[1].checkBody && reachesOut(body))) return null;
  return found[0];
}
const afterWebAlways = (type, lang = 'en') => tr(lang, 'Always allow {what}', { what: afterWebWords(type, lang).label });
// Such a type as a card draws it.
const afterWebWords = (type, lang) => ({
  board: { label: tr(lang, 'changes to your Board'), does: tr(lang, 'arrange and change tiles on your Board') },
  'quiet-hours': { label: tr(lang, 'changes to your quiet hours'), does: tr(lang, 'change your quiet hours') },
  'writing-first': { label: tr(lang, 'changes to when the Chief writes first'), does: tr(lang, 'change how often it writes first') },
}[type]);
// A job the Chief adds or changes, as its card's rows read it (#710): its schedule in words, not the expression, and
// its kind as what it does. Its other fields as they were sent. null for a request that is no job's.
const JOB_PATH = /^(bots\/[^/]+|chief)\/jobs(\/[^/]+)?$/;
function jobFields(where, body, lang = 'en') {
  if (!JOB_PATH.test(String(where || '')) || !body || typeof body !== 'object') return null;
  // A one-time job's local date and time ("2026-10-02T09:00") in the words of its day: "2 Oct at 09:00".
  const once = (at) => { const m = String(at).match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? cronWords.describe(`${+m[4]} ${+m[3]} ${+m[2]} ${+m[1]} *`, lang) : String(at); };
  const shown = {
    name: (v) => [tr(lang, 'Name'), v],
    kind: (v) => [tr(lang, 'Kind'), v === 'script' ? tr(lang, 'A script, no AI') : v === 'ai' ? tr(lang, 'A run of the bot, with AI') : v],
    cron: (v) => [tr(lang, 'When'), cronWords.describe(String(v), lang, { around: body.around === true })],
    at: (v) => [tr(lang, 'When'), v ? once(v) : v],
    // A job that starts when a file arrives (ADR 302): its folder and names, in the words its line has.
    folder: (v) => [tr(lang, 'When'), require('../jobs').scheduleWords({ folder: String(v), names: body.names, root: body.root }, lang)],
    prompt: (v) => [tr(lang, 'Task'), v],
    task: (v) => [tr(lang, 'Task'), v],
    script: (v) => [tr(lang, 'Script'), v],
    aiWhen: (v) => [tr(lang, 'Then ask the AI'), { output: tr(lang, 'Only when it prints something'), failed: tr(lang, 'Only when it fails'), always: tr(lang, 'Every time it runs'), never: tr(lang, 'Never, just show its output') }[v] ?? v],
    timeoutSeconds: (v) => [tr(lang, 'Script time limit (seconds)'), v],
    assessment: (v) => [tr(lang, 'Why this kind'), v],
    enabled: (v) => [tr(lang, 'Turned on'), v],
  };
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'around' || ((k === 'names' || k === 'root') && body.folder) || (k === 'folder' && !v)) continue; // said in the words of its When
    const [label, value] = shown[k] ? shown[k](v) : [k, v];
    out[label in out ? k : label] = value;
  }
  return out;
}

// Why a request of the Chief's waits, under its card's title.
const chiefActionMeta = (lang = 'en') => tr(lang, 'The Chief read the web in this chat, so this waits for your OK. A yes does exactly this.');
const CHIEF_ACTION_META = chiefActionMeta();

// ---------- a connected-app action, in the owner's words (docs/api.md, "An action in a connected app") ----------

// An action of a connected app in lowercase words, from its name alone: GMAIL_SEND_EMAIL of gmail is "send email".
function actionWords(action, app) {
  const words = String(action ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const own = String(app ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  // The app's own name leads the action's: one word, or several ("GOOGLE_CALENDAR_…" of googlecalendar).
  for (let n = 1; own && n < words.length; n++) if (words.slice(0, n).join('') === own) return words.slice(n).join(' ');
  return words.join(' ') || 'do something';
}

// An action that reaches people, removes or pays is always allowed bot by bot (ADR 201): the owner trusts one bot to send
// for them, not every bot they will make. Told by the words of its name, as Composio names its actions (GMAIL_SEND_EMAIL).
const REACHES = new Set(['SEND', 'SENDS', 'POST', 'POSTS', 'REPLY', 'FORWARD', 'PUBLISH', 'TWEET', 'INVITE', 'SHARE', 'COMMENT', 'MESSAGE', 'DELETE', 'REMOVE', 'TRASH', 'PAY', 'TRANSFER', 'CHARGE', 'REFUND']);
const forEveryBot = (action) => !String(action || '').toUpperCase().split(/[^A-Z0-9]+/).some((w) => REACHES.has(w));

// An action and its app as they stand after "Wants to": "send email with Gmail". The action in lowercase words
// from its name alone, the app by its name where the server knows it.
const actionPhrase = (a, appName = appWord, lang = 'en') => tr(lang, '{action} with {app}', { action: clipTo(actionWords(a.action, a.app), 80), app: clipTo(oneLine(appName(a.app) || appWord(a.app)), 60) });
// A lasting grant "<app>:<ACTION>" as the owner reads it in settings: { action, label: "Send email with Gmail" }.
const grantView = (action, appName = appWord) => {
  const at = action.indexOf(':');
  const words = actionPhrase({ app: action.slice(0, at), action: action.slice(at + 1) }, appName);
  return { action, label: words[0].toUpperCase() + words.slice(1) };
};
// Its card's title: "Send email with Gmail?".
// A series of the same action (#1254) says how many items its one card covers: "Delete event with Google Calendar, 4 times?".
const actionTitle = (a, appName, lang = 'en') => { const p = actionPhrase(a, appName, lang); const s = `${upper(lang, p[0])}${p.slice(1)}`; return a.items ? tr(lang, '{action}, {n} times?', { action: s, n: a.items.length }) : `${s}?`; };
// A series of one action (#1254): a row per item, in the bot's order: its label (what it is and its date, the bot's
// words) over all its arguments (an id among them). The same limits as one action's rows: the yes runs every item.
function seriesRows(items, { short = false, lang = 'en' } = {}) {
  const all = Array.isArray(items) ? items : [];
  const shown = all.slice(0, short ? ROWS_MAX : CARD_ROWS);
  return fitRows(all.length, shown.map((it, i) => oneLine(it?.label) || `${i + 1}`), shown.map((it) => it?.arguments), { short, lang });
}
// The rows of a card of an action in a connected app: its arguments, or the items of its series.
const actionShown = (a, opts) => (a.items ? seriesRows(a.items, opts) : actionRows(a.arguments, opts));
// `then` of such an ask once its run stopped waiting (ADR 010): one sentence, whoever started that run.
const actionThen = (lang = 'en') => ({ who: 'bot', text: tr(lang, 'It carries on when you allow it.') });
const ACTION_THEN = actionThen();

// ---------- a rule lifted ----------

// One of a bot's own rules the owner may lift for it (kind 'override', #253): the card's two yes buttons.
const OVERRIDE_ONCE = 'Allow once';
const OVERRIDE_ALWAYS = 'Allow always for this bot'; // as a card draws them: overrideOnce(lang), overrideAlways(lang)
const overrideKey = (a) => `${a.rule}\n${a.action}`;
// The two yes buttons of a card that lifts a bot's rule (#253); the first also of an irreversible step (ADR 107).
const overrideOnce = (lang = 'en') => tr(lang, 'Allow once');
const overrideAlways = (lang = 'en') => tr(lang, 'Allow always for this bot');

// What each button of a card does, in the server's own words (decision 2026-12-22-the-ask-card-says-what-each-answer-does): `answers` is { yes?, always?, no } of { label, line }, drawn as
// full-width buttons with the line under each label. Worked out from the kind of card, never taken from a bot, so that a bot can't
// soften what a yes gives; the one line a bot may add is what a no costs (override's `ifDeclined`).
const answerOf = (label, line) => ({ label, line });
// The words of a decline: "Decline", and that nothing is done.
const declineOf = (lang, line) => answerOf(tr(lang, 'Decline'), line);
// A bot's own sentence without its closing mark, for a question: "Create a free account at pricewatch.example" of "…example.".
// Only one mark that follows a letter, a digit or a closing quote or bracket goes: "Run rm -rf ." and "copy to .." keep theirs, so
// the question never says less than the action does.
const unended = (s) => oneLine(s).replace(/(?<=[\p{L}\p{N}"'”’)\]])[.!?…]$/u, '');

// ---------- a shared room ----------

// Whether a yes on it would approve more than its card can show (ADR 067): a room's ask is then declined only.
const roomTooLong = (a) => (a.kind === 'room-tool' ? !!a.input?.cut || !!actionRows(a.input).more : a.kind === 'room-post' ? !!actionRows({ room: a.room?.name, text: a.text }).more : false);
const roomBrief = (a, { title, meta, rows, more, yes }) => ({ title, meta, rows, yes, ...(more || roomTooLong(a) ? { more: true } : {}), room: a.room });

const KINDS = {
  // { botId, runId, app, action, arguments | items, fingerprint }: a write in a connected app that the run `runId` waits for, inside
  // the run (lib/connector-approvals.js, ADR 010). `stoppedAt`: since when that run no longer waits; without it the ask is
  // held. It keeps no `runs`: its yes starts the bot by itself. The Chief's (ADR 047) has `botId: null`, `chief: true`, the
  // chat it was asked in (`chatId`) and its turn as `runId`: a late yes on it gives the Chief a turn in that chat.
  'connector-action': {
    view(a, { botName, appName, short, lang }) {
      // `details` is what an app from before `rows` shows: the rule of the two answers, and the arguments as they were sent.
      // The Chief's (ADR 047) is said of its reply and of the Chief.
      const [where, starts, to] = a.chief ? ["the Chief's reply", 'the reply', 'to the Chief from now on'] : ['the run', 'the run', 'for this bot in future runs'];
      const details = `Allow once applies to this action with exactly ${a.items ? 'these items' : 'these arguments'}, once: in ${where} that waits for your answer or, when it has stopped waiting, in ${starts} your answer starts. Always allow grants this action ${to}, with any arguments.\n\n${JSON.stringify(a.items || a.arguments, null, 2)}`;
      // The second yes, `always`, and what it lets through as `warning`, a sentence to ask before it (#474): the action with
      // any arguments, for this bot or the Chief, until it is revoked in its settings.
      const [whoDoes, where2] = a.chief ? [tr(lang, 'the Chief'), tr(lang, "the Chief's settings")] : [botName, tr(lang, 'its settings')];
      const warning = tr(lang, '“{always}” lets {bot} {action} from now on, whatever the details, until you revoke it in {where}.', { always: tr(lang, 'Always allow'), bot: whoDoes, action: actionPhrase(a, appName, lang), where: where2 });
      // A bot's action that reaches no one may be always allowed for every bot too (ADR 201): "Always allow" then asks whom.
      const everyBot = !a.chief && a.botId && !isCustomApp(a.app) && forEveryBot(a.action) ? {
        question: tr(lang, 'Who may {action} from now on, whatever the details?', { action: actionPhrase(a, appName, lang) }),
        note: tr(lang, 'Only {bot}, or every bot you have and make. You can revoke it on the Apps page.', { bot: botName }),
        only: tr(lang, 'Only {bot}', { bot: botName }), all: tr(lang, 'All bots'),
      } : null;
      const answers = {
        ...(actionShown(a).more ? {} : { yes: answerOf(overrideOnce(lang), a.items ? tr(lang, 'Does all {n} once, with exactly these details.', { n: a.items.length }) : tr(lang, 'Does this once, with exactly these details.')) }),
        always: answerOf(tr(lang, 'Always allow'), a.chief ? tr(lang, 'Lets the Chief do this from now on, whatever the details, until you revoke it in the Chief’s settings.') : tr(lang, 'Lets {bot} do this from now on, whatever the details, until you revoke it in its settings.', { bot: whoDoes })),
        no: declineOf(lang, tr(lang, 'Nothing is done, and {bot} is told.', { bot: whoDoes })),
      };
      return { title: actionTitle(a, a.account ? (slug) => `${appName(slug) || slug} (${a.account})` : appName, lang), ...actionShown(a, { short, lang }), held: !a.stoppedAt, always: tr(lang, 'Always allow'), warning, answers, ...(everyBot ? { everyBot } : {}), details };
    },
    text: (a, { appName, lang }) => around(appName(a.app) || appWord(a.app, lang), (app) => (a.items ? tr(lang, 'Wants to {action} with {app}, {n} times', { action: clipTo(actionWords(a.action, a.app), 80), app, n: a.items.length }) : tr(lang, 'Wants to {action} with {app}', { action: clipTo(actionWords(a.action, a.app), 80), app }))),
    same: (a, ask) => a.runId === ask.runId && a.app === ask.app && a.action === ask.action && a.fingerprint === ask.fingerprint,
    own: (a) => !!actionShown(a).more, onCard: () => true,
    ringsNow: (a) => !a.stoppedAt, // while its run waits for the answer
    // While the run waits, a yes lets that run go on and starts nothing; after that, one sentence of its own (ADR 010).
    then: (a, on, lang) => (on.connectorApprovals.startsAgain(a) ? { then: a.chief ? on.chiefActionThen(a, lang) : actionThen(lang) } : {}),
    brief: (a, { title, rows, held, more }) => ({ title, rows, held, ...(more ? { more } : {}), ...(a.stoppedAt ? { stoppedAt: a.stoppedAt } : {}), ...(a.chief ? { chief: true, chatId: a.chatId } : {}) }),
    // While its run waits, the yes lets that run's call through and starts nothing. Once the run stopped waiting, it starts
    // the bot again, with the grant for the run it starts. An action too long to show in full (its rows have `more`) cannot
    // be allowed once: "Allow once" sends the stored arguments, and no card shows them all. Asked of the rows the card is
    // drawn from, before anything changes: the card stays, for a no or for "Always allow this action", which grants the
    // action whatever its arguments. always 'all': every bot (ADR 201).
    yes(a, body, on) {
      const always = body.always === 'all' ? 'all' : body.always === true;
      if (!always && actionShown(a).more) throw refusal(409, "This is too long to show in full, so it can't be allowed once. Decline it, or always allow this action.");
      const { carries, chief } = on.connectorApprovals.approve(a, always);
      // The Chief's card: a late yes gives it a turn in its chat, now or after the reply that is going there (ADR 047).
      const said = chief ? { who: 'chief', text: carries === 'started' ? 'the Chief does it now' : 'the Chief does it when it is free' }
        : { who: 'bot', text: carries === 'started' ? 'it carries on' : 'it carries on when it is free' };
      return { ok: true, ...(carries ? { carriesOn: said } : {}) };
    },
    no(a, on) { const answer = on.decline(a); on.connectorApprovals.declined(a); return answer; }, // a run that waits for it is told
    withdrawn: (a, on) => on.connectorApprovals.withdrawn(a),
  },
  // (ADR 107) { botId, runId, site, control, says, step }: an irreversible step on the bot's computer, which waits inside the run
  // (lib/irreversible-steps.js).
  'computer-step': {
    view(a, { botName, lang }) {
      // An irreversible step on the bot's computer (ADR 107): the site, the control and what the page says of it, in the
      // page's own words, drawn as text. Its one yes is for this step, once, in the run that waits.
      return {
        title: tr(lang, 'Let {bot} click “{control}” on {site}?', { bot: botName, control: clipTo(oneLine(a.control), 80), site: clipTo(oneLine(a.site), 80) }),
        parts: [
          { label: tr(lang, 'Site'), now: clipTo(oneLine(a.site), 200) },
          { label: tr(lang, 'It would click'), now: clipTo(oneLine(a.control), 200) },
          { label: tr(lang, 'The page says'), now: clipTo(oneLine(a.says), 300) },
        ],
        warning: tr(lang, 'The page says this cannot be undone. A yes lets this one step through once, in the run that waits for it. Taking control of its screen counts as a no.'),
        yes: overrideOnce(lang),
        lead: tr(lang, 'The page says this cannot be undone. Taking control of its screen counts as a no.'),
        answers: { yes: answerOf(overrideOnce(lang), tr(lang, 'Clicks it once, in the run that waits for it.')), no: declineOf(lang, tr(lang, 'Nothing is clicked, and {bot} is told.', { bot: botName })) },
      };
    },
    text: (a, { lang }) => around(a.control, (control) => tr(lang, 'Wants to click “{control}” on {site}, which cannot be undone', { control, site: clipTo(oneLine(a.site), 60) })),
    same: (a, ask) => a.runId === ask.runId && a.step === ask.step,
    own: () => true, onCard: () => true, byName: true, ringsNow: () => true,
    yes: (a, body, on) => ({ ok: true, ...on.irreversibleSteps.approve(a) }), // this step, once, in the run that waits
    no(a, on) { const answer = on.decline(a); on.irreversibleSteps.declined(a); return answer; }, // final for its run and the run that carries it on
    withdrawn: (a, on) => on.irreversibleSteps.withdrawn(a),
  },
  // { botId: null, chatId, method, path, body, title, startedBy }: a request of the Chief's tools that waits for the owner because its
  // chat had read the web (server.js holdAfterWeb, ADR 033). One card per chat and request: sent again while it waits, it is
  // the same card. Its yes does the request as it was sent, a change of a bot on the bot as it is then (#2626).
  'chief-action': {
    view(a, { short, lang, botNameOf }) {
      // What the Chief sent, a row per field, every field in full, as an action in a connected app shows its arguments:
      // the yes does exactly that. `meta`: why it waits, or what a card the Chief asks for by name does (#107).
      // A request of a type the owner may let through for good (#280) has a second yes, `always`, and what it means as
      // `warning`. A card the Chief asks for by name (`meta`, a reset) has none.
      const type = !a.meta && afterWebType(a.method, a.path, a.body);
      const shown = byName(a.body, botNameOf); // a bot by its name, never its id (ADR 247); the yes still sends the body as it is
      const always = type ? { always: afterWebAlways(type, lang), warning: tr(lang, '“{always}” lets the Chief {does} also after it read the web, without a card, until you ask it to stop.', { always: afterWebAlways(type, lang), does: afterWebWords(type, lang).does }) } : {};
      const tooLong = !!actionRows(a.body).more;
      const answers = {
        ...(tooLong ? {} : { yes: answerOf(tr(lang, 'Approve'), tr(lang, 'Does exactly this.')) }),
        ...(type && !tooLong ? { always: answerOf(afterWebAlways(type, lang), tr(lang, 'Lets the Chief {does} also after it read the web, without a card, until you ask it to stop.', { does: afterWebWords(type, lang).does })) } : {}),
        no: declineOf(lang, tr(lang, 'Nothing changes.')),
      };
      return { title: a.title, meta: a.meta || chiefActionMeta(lang), ...actionRows(jobFields(a.path, shown, lang) || shown, { short, lang }), ...always, answers, details: JSON.stringify(a.body, null, 2) };
    },
    // A card the Chief asks for by name (a reset of the account's computer, #107) has its own words.
    text: (a, { lang }) => (a.text ? clipTo(oneLine(a.text), TEXT_MAX) : around(a.title, (title) => tr(lang, 'After reading the web: {title}', { title }))),
    same: (a, ask) => a.chatId === ask.chatId && a.method === ask.method && a.path === ask.path && (a.query || '') === (ask.query || '') && JSON.stringify([a.body, a.was]) === JSON.stringify([ask.body, ask.was]),
    done: (a, { name, lang }) => { const what = name(a.title); return { approved: tr(lang, 'Approved: {what}.', { what }), declined: tr(lang, 'Declined: {what}.', { what }), done: tr(lang, 'Done: {what}.', { what }) }; },
    own: (a) => !!actionRows(a.body).more, onCard: () => true, byName: true, ringsNow: () => true,
    brief: (a, { title, meta, rows, more, always, warning }) => ({ title, meta, rows, ...(more ? { more } : {}), ...(always ? { always, warning } : {}), ...(a.chatId ? { chatId: a.chatId } : {}) }),
    yes: (a, body, on) => on.doHeldAction(a, body.always === true),
    no: (a, on) => on.decline(a),
  },
  // (#253) { botId, rule, action, reason }: one of the bot's own rules it asks the owner to lift for one action (ask_override). Its yes is
  // once (the run that carries on) or always (the bot's `overrides`). One card per bot, rule and action.
  override: {
    view(a, { botName, lang }) {
      // The rule and the action in the bot's own words, and the two ways to allow it.
      // The new shape (decision 2026-12-22-the-ask-card-says-what-each-answer-does): the action itself is the question, one line says the rule and why, and each answer says what it
      // does. `title`, `parts`, `warning`, `yes` and `always` stay for an app that does not read it.
      const rule = unended(a.rule);
      return {
        headline: `${unended(a.action)}?`,
        lead: [tr(lang, 'Its rule: “{rule}”.', { rule }), oneLine(a.reason)].filter(Boolean).join(' '),
        answers: {
          yes: answerOf(overrideOnce(lang), tr(lang, 'Does this once, in this run. Its rule stays.')),
          always: answerOf(tr(lang, 'Always allow'), tr(lang, 'Does this in every run without asking, until you take it back in its settings.')),
          no: declineOf(lang, a.ifDeclined ? oneLine(a.ifDeclined) : tr(lang, '{bot} won’t do it.', { bot: botName })),
        },
        title: tr(lang, 'Let {bot} do this, though its rules say no?', { bot: botName }),
        parts: [
          { label: tr(lang, 'Its rule'), now: a.rule },
          { label: tr(lang, 'What it would do'), now: a.action },
        ],
        warning: tr(lang, 'Only you can lift a rule. “{always}” lets {bot} do exactly this in every run, until you take it back in its settings.', { always: overrideAlways(lang), bot: botName }),
        yes: overrideOnce(lang),
        always: overrideAlways(lang),
      };
    },
    text: (a, { lang }) => clipTo(tr(lang, 'Asks to lift a rule: {action}', { action: oneLine(a.action) }), TEXT_MAX),
    same: (a, ask) => overrideKey(a) === overrideKey(ask),
    holds: (a) => [{ override: overrideKey(a) }],
    grants(a, lang) {
      const v = { action: oneLine(a.action), rule: oneLine(a.rule) };
      return [a.always ? tr(lang, '{action}, in this and every later run, though your rule “{rule}” says otherwise', v) : tr(lang, '{action}, once, in this run, though your rule “{rule}” says otherwise', v)];
    },
    done: (a, { botName: bot, name, lang }) => ({ approved: tr(lang, "Approved: lifting a rule of {bot}'s.", { bot }), declined: tr(lang, "Declined: lifting a rule of {bot}'s.", { bot }), done: tr(lang, '{bot} may now: {action}.', { bot, action: name(a.action) }) }),
    onCard: () => true, byName: true,
    // Once: the run that carries on is told, or, when none can, the bot's next run. Always: the bot's `overrides` get it,
    // which only this yes sets (bots.js OVERRIDES), and every later run is told; the owner takes it back in the bot's
    // settings. Both are logged.
    yes(a, body, on) {
      const always = body.always === true;
      const bot = on.B.bots.get(a.botId);
      if (!bot) { on.asks.take(a.id); throw refusal(404, 'That bot is gone.'); }
      const same = (o) => o.rule === a.rule && o.action === a.action;
      const kept = (bot.overrides || []).filter((o) => !same(o));
      if (always && kept.length >= on.B.MAX_OVERRIDES) throw refusal(409, `${bot.name} has ${on.B.MAX_OVERRIDES} lifted rules already. Take one back in its settings, or allow this once.`);
      const taken = on.asks.take(a.id); // first: a second answer to the card fails here, before anything is kept
      const grant = { id: crypto.randomUUID().slice(0, 8), rule: a.rule, action: a.action, at: new Date().toISOString() };
      if (always) on.B.bots.update(bot.id, { [on.B.OVERRIDES]: [...kept, grant] }, { by: 'you' });
      on.audit('override.allowed', 'you', { bot: bot.id, override: grant.id });
      const answer = { ok: true, ...on.carryOnAfter({ ...taken, always }, true) };
      if (!always && !answer.carriesOn) {
        const later = on.B.bots.get(bot.id);
        on.B.bots.update(bot.id, { [on.B.OVERRIDES_ONCE]: [...(later.overridesOnce || []).filter((o) => !same(o)), grant] }, { by: 'you' });
      }
      return answer;
    },
    no: (a, on) => on.decline(a),
  },
  // (ADR 067) { botId, runId, room: { id, name }, tool, input, call }: one tool call of a run its owner's mention in a shared room
  // started, which waits inside the run (lib/room-runs.js). One card per call. The yes is for that one call, kept nowhere
  // for another; one whose card can't show all a yes would approve is declined only.
  'room-tool': {
    view(a, { botName, short, lang }) {
      // A tool a run its owner's mention in a shared room started wants to use (ADR 067): the tool and its input, a row
      // per field, every field in full. A yes lets this one call through; nothing is kept for another.
      const room = oneLine(a.room?.name);
      return { title: tr(lang, 'Let {bot} use {tool}?', { bot: botName || tr(lang, 'the bot'), tool: clipTo(oneLine(a.tool), 80) }), meta: tr(lang, 'For your message in the shared room “{room}”. Every tool it uses there waits for your OK, one call at a time.', { room }), ...actionRows(a.input, { short, lang }), ...(roomTooLong(a) ? { more: true } : {}), yes: tr(lang, 'Allow') };
    },
    text: (a, { lang }) => around(a.room?.name, (room) => tr(lang, 'Wants to use {tool} for your message in “{room}”', { tool: clipTo(oneLine(a.tool), 40), room })),
    same: (a, ask) => a.call === ask.call,
    own: () => true, onCard: () => true, byName: true, ringsNow: () => true,
    brief: roomBrief,
    yes(a, body, on) {
      if (roomTooLong(a)) throw refusal(409, "This is too long to show in full, so it can't be allowed. Decline it.");
      return on.roomRuns.toolAnswered(a, true);
    },
    no: (a, on) => on.roomRuns.toolAnswered(a, false),
    withdrawn: (a, on) => on.roomRuns.withdrawn(a),
  },
  // (ADR 067) { botId, runId?, room: { id, name }, text, from: 'mention' | 'tool' }: what would go to a shared room; a yes puts it in the
  // outbox the front door collects. Neither of the two keeps `runs`: no yes starts a run.
  'room-post': {
    view(a, { botName, short, lang }) {
      // What would go to a shared room (ADR 067): its reply to the owner's mention there, or a message it wrote with
      // post_to_room. The text in full: people of other accounts read it after a yes.
      const room = oneLine(a.room?.name);
      return {
        title: a.from === 'mention' ? tr(lang, "Post {bot}'s reply in “{room}”?", { bot: botName || tr(lang, 'the bot'), room }) : tr(lang, 'Let {bot} write in “{room}”?', { bot: botName || tr(lang, 'the bot'), room }),
        meta: tr(lang, 'People of other accounts in the room read it. Nothing goes there until you post it.'),
        ...actionRows({ room, text: a.text }, { short, lang }),
        yes: tr(lang, 'Post'),
      };
    },
    text: (a, { lang }) => around(a.room?.name, (room) => (a.from === 'mention' ? tr(lang, 'Has a reply for “{room}”', { room }) : tr(lang, 'Wants to write in “{room}”', { room }))),
    same: (a, ask) => a.runId === ask.runId && a.room?.id === ask.room?.id && a.text === ask.text,
    own: () => true, onCard: () => true, byName: true, ringsNow: () => true,
    brief: roomBrief,
    yes(a, body, on) {
      if (roomTooLong(a)) throw refusal(409, "This is too long to show in full, so it can't be posted. Decline it.");
      return on.roomRuns.postAnswered(a, true);
    },
    no: (a, on) => on.roomRuns.postAnswered(a, false),
  },
};

module.exports = { KINDS, AFTER_WEB_TYPES, afterWebType, afterWebAlways, chiefActionMeta, CHIEF_ACTION_META, actionWords, actionPhrase, forEveryBot, grantView, actionShown, actionThen, ACTION_THEN, overrideOnce, overrideAlways, OVERRIDE_ONCE, OVERRIDE_ALWAYS, overrideKey, roomTooLong };
