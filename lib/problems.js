const { holds } = require('./choices');
const { likeScheduled, silent } = require('./reporting');
const i18n = require('./i18n');

// Said in the account's language (ADR 108): the sentence of a run's failure is the owner's to read, on the web page and
// in the app, so it is made here in their language, with the strings of every language's server.json. A caller that
// knows the language passes it; one that does not gets the account's, which bots.js registers (`use`).
let languageOf = () => 'en';
// insteadOf(model): { name, model } when a run on `model` could go on the account's default model instead, else null (bots.js).
let insteadOf = () => null;
function use(fn, instead = () => null) { languageOf = fn; insteadOf = instead; }
function accountLanguage() {
  try { return i18n.clean(languageOf()); } catch { return 'en'; }
}
const { tr } = i18n;

// A failed or stopped run, said the way a person would: what went wrong and what to do about it.
// The web page and the phone app both show this instead of the raw error (which stays in the run's details).

// A run that was ended says who ended it (`endedBy` on the run, ADR 012; docs/api.md "Who ended it"). The limit's
// sentence is a Chief reply's too.
const LIMIT = 'I stopped after 4 hours: this took too long. Send it again, or break it into smaller pieces.';
// The silence's (ADR 043): no line from Claude Code for that long.
const IDLE = 'I stopped because nothing happened for 20 minutes: I seemed stuck. Send it again, or break it into smaller pieces.';
const ENDED = {
  owner: 'You stopped this run before it finished.',
  chief: 'The Chief stopped this run before it finished.',
  signout: 'This run was stopped because Claude was signed out.',
  'project-key-removed': 'This run was stopped because the OpenAI project key was removed.',
  'model-connection-removed': 'The model connection was removed.',
  'model-connection-changed': 'The model connection changed or became unavailable.',
  idle: IDLE,
  limit: LIMIT,
};
// A Chief reply that was ended: its `error`.
const REPLY_ENDED = {
  owner: 'You stopped this reply.',
  signout: 'This reply was stopped because Claude was signed out.',
  'project-key-removed': 'This reply was stopped because the OpenAI project key was removed.',
  'model-connection-removed': 'The model connection was removed.',
  'model-connection-changed': 'The model connection changed or became unavailable.',
  idle: IDLE,
  limit: LIMIT,
};

// A Claude Code that cannot take its appended prompt from a file (ADR 014): no run and no reply is started with
// it. One sentence, said at start, in Setup's checklist (lib/setup.js) and as the error of every run asked for.
// version: what `claude --version` said, or nothing.
function claudeTooOld(version, language = 'en') {
  const number = String(version || '').match(/\d+\.\d+\.\d+/)?.[0];
  return number
    ? tr(language, "Claude Code on this machine is too old for botdot ({number}): it cannot read a bot's instructions from a private file, and botdot never puts them on the command line. Update Claude Code and restart botdot; until then no bot can run and the Chief cannot reply.", { number })
    : tr(language, "Claude Code on this machine is too old for botdot: it cannot read a bot's instructions from a private file, and botdot never puts them on the command line. Update Claude Code and restart botdot; until then no bot can run and the Chief cannot reply.");
}
const TOO_OLD = /is too old for botdot/;
// bots.js unreadableReply: Claude Code finished, and its answer was not one botdot could read.
const UNREADABLE = /without a reply botdot could read/;
// The account's disk is full (its share of the machine, ADR 028): said as this, and nothing of a size or a limit.
const NO_SPACE = 'No space left on the server.';
const { NO_SPACE_ERROR } = require('./disk-space');
const { USAGE_LIMIT } = require('./usage-limit');
// Claude's servers refused the token a run was started with (Claude Code's "Failed to authenticate. API Error: 401",
// "Failed to authenticate: OAuth token revoked."). bots.js carries a run that met it on once with a new one (#481).
const CLAUDE_REFUSED = /Failed to authenticate|authentication_error|API Error: 401/i;
// The model's server refused the request itself, as malformed (#2319): Claude Code's "API Error: 400", such as a
// provider's model that can't take the PDF a Read made ("unknown variant `file`"). Claude Code sends the whole session
// each time, so a session that holds what was refused is refused again every turn: the Chief's chat starts a new one
// on its next turn, and a bot's run that carried on in one starts afresh. A 400 about the account's credit is not that.
const requestRefused = (text) => /API Error: 400\b/.test(String(text || '')) && !/credit balance|billing/i.test(String(text || ''));

// Claude Code's line when no prompt came on its stdin within 3 s: noise before the error it leads to, never the error.
const STDIN_WARNING = /Warning: no stdin data received in \d+s, proceeding without it\.[^\n]*?(?:or wait longer\.|$)/m;
// What that leads to: -p with no prompt, and on a resumed session a deferred tool's resume (#499).
const NO_PROMPT = /No deferred tool marker found|Provide a prompt to continue the conversation|Input must be provided either through stdin/;

// What a failed run's text says went wrong, in the words friendlyProblem and a card's failure (project-board.js, #1880) share.
const NOT_LOGGED_IN = /not logged in|\/login/i;
const MAX_TURNS = /max.?turns/i;
const NETWORK = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|reach the API server|network error|fetch failed/i;
// Not a usage limit (lib/usage-limit.js, asked first, #1093): waiting a little does not end that.
const BUSY = /overloaded|529|rate.?limit|429|temporarily limiting requests/i;
// 'signed-out' (not signed in, or Claude's servers refused the token), 'no-answer' (the message never reached Claude),
// 'max-turns', 'network', 'limit', 'busy', or null for anything else.
function problemKind(text) {
  const t = String(text || '');
  if (NOT_LOGGED_IN.test(t) || CLAUDE_REFUSED.test(t)) return 'signed-out';
  if (NO_PROMPT.test(t)) return 'no-answer';
  if (MAX_TURNS.test(t)) return 'max-turns';
  if (NETWORK.test(t)) return 'network';
  if (USAGE_LIMIT.test(t)) return 'limit';
  if (BUSY.test(t)) return 'busy';
  return null;
}

// details: whether there's a details view to point to (a bot's run has one, a Chief reply doesn't).
// language: the account's (the sentence is said in it); the raw error inside the quotes stays as Claude Code wrote it.
// quote: false leaves what Claude Code said out of the sentence of a failure that has no words of its own (`failure`
// of withProblem, the bot's chat): the raw text is in Details, not in the sentence.
function friendlyProblem(meta, resultText = meta.result, { details = true, language = accountLanguage(), quote = true } = {}) {
  if (meta.error) meta = { ...meta, error: String(meta.error).replace(STDIN_WARNING, '').trim() };
  // A script's output is its own words, never Claude Code's: only botdot's `error` says why it failed (#2623).
  const text = meta.kind === 'script' ? String(meta.error || '') : `${resultText || ''} ${meta.error || ''}`;
  const lang = i18n.clean(language);
  if (Object.hasOwn(ENDED, meta.endedBy)) return i18n.said(lang, ENDED[meta.endedBy]);
  if (meta.status === 'stopped') return i18n.said(lang, ENDED.owner); // a run from before botdot kept who
  if (meta.status === 'interrupted') return tr(lang, 'This run was cut off because botdot was restarted.');
  if (UNREADABLE.test(meta.error || '')) { // bots.js unreadableReply: already plain
    const version = String(meta.error).match(/\d+\.\d+\.\d+/)?.[0];
    return tr(lang, 'Claude Code ({version}) finished without a reply botdot could read. A Claude Code update may have changed how it answers; botdot needs an update to match.', { version: version || tr(lang, 'unknown version') });
  }
  if (TOO_OLD.test(meta.error || '')) return claudeTooOld(meta.error, lang); // already plain
  if (meta.error === NO_SPACE || NO_SPACE_ERROR.test(meta.error || '')) return i18n.said(lang, NO_SPACE);
  if (NOT_LOGGED_IN.test(text)) {
    // The run asked for a model of a connection that is not signed in, while the account default's is (#2609): say so, and offer it.
    const instead = insteadOf(meta.model);
    if (instead) return tr(lang, "I couldn't start because {name} isn't signed in, and my model is set to use it. Set my model to the default, {model}, in my settings, or ask the Chief to.", instead);
    return tr(lang, "I couldn't start because Claude isn't signed in yet. Open Settings → Models → Claude and sign in, then try again.");
  }
  // Claude's servers refused the sign-in (a revoked or expired token): Claude Code's "Failed to authenticate. API Error: 401".
  if (CLAUDE_REFUSED.test(text)) {
    return meta.jobName
      ? tr(lang, "Claude refused my sign-in, so I couldn't finish. I will try again at the next scheduled time; if this keeps happening, sign in to Claude again in Settings → Models → Claude.")
      : tr(lang, "Claude refused my sign-in, so I couldn't finish. Send it again; if this keeps happening, sign in to Claude again in Settings → Models → Claude.");
  }
  if (NO_PROMPT.test(text)) return tr(lang, "My message didn't reach Claude in time, so I couldn't answer. Send it again.");
  if (MAX_TURNS.test(text)) return tr(lang, 'The task took more steps than I was allowed. Try breaking it into smaller pieces.');
  if (NETWORK.test(text)) {
    // A run that had taken steps did start (#1093): it could not finish.
    return `${meta.steps ? tr(lang, "I lost the connection to Claude's servers, so I couldn't finish. This computer had no internet connection.") : tr(lang, "I couldn't reach Claude's servers, so I couldn't start. This computer had no internet connection.")} ${meta.jobName ? tr(lang, 'I will try again at the next scheduled time.') : tr(lang, 'Check the connection and send the message again.')}`;
  }
  // It carries on once the limit resets (#1090, bots.js carryOnAfterLimit).
  // Whose limit: Claude's, or the provider's the run was on (#1668).
  if (meta.carriesOnAfterLimit) {
    return meta.limitOf
      ? tr(lang, "{name}'s usage limit was reached, so I stopped. I'll carry on by myself once it resets.", { name: meta.limitOf })
      : tr(lang, "Claude's usage limit was reached, so I stopped. I'll carry on by myself once it resets.");
  }
  // A usage limit is not a busy server (#1093): waiting a little does not end it.
  if (USAGE_LIMIT.test(text)) {
    return meta.limitOf
      ? tr(lang, "{name}'s usage limit was reached, so I stopped. Try again once it resets.", { name: meta.limitOf })
      : tr(lang, "Claude's usage limit was reached, so I stopped. Try again once it resets.");
  }
  if (BUSY.test(text)) return tr(lang, "Claude's servers were busy, so I stopped. Try again in a little while.");
  // Something else: say what it was, briefly. What it said stays as it came: it is Claude Code's, or a provider's, words.
  const why = String(meta.error || resultText || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!quote) return tr(lang, "Something went wrong and I couldn't finish.");
  if (details) return why ? tr(lang, "Something went wrong and I couldn't finish. It said: “{why}”. The details show everything that happened.", { why }) : tr(lang, "Something went wrong and I couldn't finish. The details show everything that happened.");
  return why ? tr(lang, "Something went wrong and I couldn't finish. It said: “{why}”.", { why }) : tr(lang, "Something went wrong and I couldn't finish.");
}

// A scheduled AI run that ended well but said nothing (the bot found nothing to report). Like a script
// job with no output, it shows no chat bubble, notification or preview; it stays in the run history.
// So does a scheduled script that ended well and handed its output to the AI (`handedOver`, bots.js):
// the AI's report is what reaches the owner.
// And a scheduled job's failed run that is not told (reporting.js finishReport): a failure of its row after the
// first, the first while it is held for the morning, and a run that a sign-out of Claude ended.
// A reply that holds a question for the owner and was delivered as one (reporting.js finishReport never makes it
// private) is not "said nothing", though its text may be empty: it is quiet only while it is held for the morning.
// A run from before botdot delivered questions has no such mark and stays as it was.
// A turn in a group that ended as a pass is quiet too (`passed`, ADR 019): the member had nothing to say.
// Every ended run of a job the owner asked to hear nothing about is quiet, however it ended (reporting.js silent, ADR 378).
const quietRun = (meta) => !!meta.passed || silent(meta) || likeScheduled(meta.trigger) && (meta.status === 'error' ? ['quiet', 'held'].includes(meta.reporting)
  : meta.status === 'success' && (meta.kind === 'script' ? !!meta.handedOver : ['quiet', 'suppressed', 'held'].includes(meta.reporting) || (!String(meta.result ?? '').trim() && !meta.files?.length && !meta.reconnect?.length && !(meta.reporting === 'delivered' && holds(meta)))));

// A failure that was held through quiet hours says how often its job failed since, when that is more than once
// (`row` on the run, bots.js): "Failed 3 times since 02:00. ", in the server's time zone, which is the owner's.
function failedSince(meta, language = accountLanguage()) {
  if (meta.reporting !== 'delivered' || !(meta.row?.failures > 1)) return '';
  const d = new Date(meta.row.since);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${i18n.trn(language, meta.row.failures, 'Failed {n} time since {time}.', 'Failed {n} times since {time}.', { time })} `;
}

// A run that did not finish may be tried again by the owner's tap (`failure.retry`, POST /runs/:id/retry): it ended in an
// error (not a stop, which was somebody's wish, and not a restart, which botdot carries on by itself), in the bot's own
// chat, within the day, and what started it is one that carries on: the owner, a job or a teammate, not the Chief (its
// reply is the Chief's to start again) and not a script. The route asks again, with what the bot's chat holds then.
const RETRY_DAYS = 1;
function mayRetry(meta, now = Date.now()) {
  if (!meta || meta.status !== 'error' || meta.groupId || meta.kind === 'script' || meta.trigger === 'review' || meta.carriesOnAfterLimit || meta.passed) return false;
  const at = Date.parse(meta.endedAt || meta.startedAt);
  if (!Number.isFinite(at) || now - at > RETRY_DAYS * 24 * 3600_000) return false;
  return ['owner', 'job', 'teammate'].includes(require('./asks').starterOf(meta));
}

// The run as the API sends it: with `problem` when it didn't finish well, `quiet` when it has nothing for the owner.
// `failure` is the same said for a bot's chat: `text` without what Claude Code said (that is in the run's `error`, shown
// in Details), and `retry` when "Try again" is offered (mayRetry).
function withProblem(meta, language) {
  if (!meta) return meta;
  const failed = ['error', 'stopped', 'interrupted'].includes(meta.status);
  if (failed && language === undefined) language = accountLanguage();
  const quiet = quietRun(meta);
  if (!failed && !quiet) return meta;
  const failure = meta.status === 'error' ? { text: failedSince(meta, language) + friendlyProblem(meta, meta.result, { language, quote: false }), ...(mayRetry(meta) ? { retry: true } : {}) } : null;
  return { ...meta, ...(failed ? { problem: failedSince(meta, language) + friendlyProblem(meta, meta.result, { language }), ...(failure ? { failure } : {}) } : {}), ...(quiet ? { quiet: true } : {}) };
}

module.exports = { use, mayRetry, CLAUDE_REFUSED, requestRefused, friendlyProblem, problemKind, withProblem, quietRun, claudeTooOld, ENDED, REPLY_ENDED, NO_SPACE };
