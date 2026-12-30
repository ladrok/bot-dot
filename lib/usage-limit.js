'use strict';
// Claude's usage limit (#1090): whether Claude Code's words say it was reached, and when it resets. No state: the hold
// itself is in bots.js (limitReached, isLimited).

// The one pattern of the server; the page's copy (public/computers.js) is held equal by test/usage-limit.test.js.
// "Server is temporarily limiting requests (not your usage limit)" is a busy server (TEMPORARY), never the limit (#2623).
const USAGE_LIMIT = /^(?![^]*not your usage limit)[^]*(?:usage limit|hit your (?:[^\s·]+ ){0,4}limit|limit will reset|(?:\d-hour|session|weekly|opus|sonnet) limit reached|out of (?:extra usage|usage credits))/i;
const TEMPORARY = /temporarily limiting requests/i;
// One model's own limit ("You've hit your Opus limit", "out of usage credits. /model to switch models"): the other models go on.
const ONE_MODEL = /\b(?:opus|sonnet|haiku|fable)(?: [\d.]+)? (?:weekly )?limit|(?:out of usage credits|spend limit)[^]*switch (?:to another )?models?\b/i;
// event: what the turn's refusals said ({ modelLimited, limitResetsAt }), for words that name no limit. Claude Code calls a
// model's weekly window "your weekly limit" on a plan where it is the whole account's: then the words win.
const ofOneModel = (text, event = {}) => USAGE_LIMIT.test(text)
  && (ONE_MODEL.test(text) || (!!event.modelLimited && !event.limitResetsAt && !/(?:weekly|session|\d-hour) limit/i.test(text)));
// What Claude Code's rate_limit_event says of the limit: null unless it refused the request, else { at, holds, model }.
// It also comes with every ordinary turn (`allowed`), and with a limit that the owner's paid extra usage covers
// (`isUsingOverage`): the bots then go on, up to the cap the owner set at Claude. at: the reset (ms, or 0). model: the
// limit is one model's own. holds: it is the account's for certain, else the words the run ends with decide.
const ACCOUNT_LIMITS = [undefined, null, 'five_hour', 'seven_day', 'overage'];
function limitOfEvent(info) {
  if (info?.status !== 'rejected' || info.isUsingOverage) return null;
  const type = info.rateLimitType;
  return { at: Number(info.resetsAt) > 0 ? Number(info.resetsAt) * 1000 : 0, model: type === 'seven_day_opus' || type === 'seven_day_sonnet', holds: ACCOUNT_LIMITS.includes(type) };
}
// How long botdot holds when Claude Code says the limit is reached and not when it resets.
const LIMIT_GUESS_MS = 30 * 60_000;
// When the limit resets, from what Claude Code said: the reset of its rate_limit_event (`resetsAt`, ms), the unix time
// of its "usage limit reached|<seconds>", or "resets 3pm" / "resets at 15:00" / "resets Jan 2, 3pm" in the server's own
// time zone. Else a guess.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATED = /resets?(?: at| on)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?(?:,? (?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i;
function hourOf(digits, half) {
  const h = Number(digits) % 24;
  if (/pm/i.test(half || '') && h < 12) return h + 12;
  return /am/i.test(half || '') && h === 12 ? 0 : h;
}
function limitResetOf(text, resetsAt, now = Date.now()) {
  if (resetsAt > now) return resetsAt;
  const unix = String(text || '').match(/\|(\d{10})\b/);
  if (unix && Number(unix[1]) * 1000 > now) return Number(unix[1]) * 1000;
  const dated = String(text || '').match(DATED);
  if (dated) {
    const on = (year) => new Date(year, MONTHS.indexOf(dated[1].toLowerCase()), Number(dated[2]), hourOf(dated[4] || 0, dated[6]), Number(dated[5] || 0)).getTime();
    const year = Number(dated[3]) || new Date(now).getFullYear();
    const at = on(year) > now || dated[3] ? on(year) : on(year + 1); // "resets Jan 2" said in December
    if (at > now && at - now < 60 * 24 * 3600_000) return at; // further off, it is a day gone by
  }
  const clock = String(text || '').match(/resets?(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (clock) {
    const at = new Date(now);
    at.setHours(hourOf(clock[1], clock[3]), Number(clock[2] || 0), 0, 0);
    if (at.getTime() <= now) at.setDate(at.getDate() + 1);
    return at.getTime();
  }
  return now + LIMIT_GUESS_MS;
}

module.exports = { USAGE_LIMIT, TEMPORARY, ofOneModel, limitOfEvent, LIMIT_GUESS_MS, limitResetOf };
