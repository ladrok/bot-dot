// What went wrong with Google's side of a turn run by the Antigravity CLI, read from the line `agy` writes as the reply ("⚠ ...") or
// from the error of its protocol, and said in plain words in the account's language (ADR 356). The patterns are those of the failures
// `agy` 1.5.29 and the Gemini API are known to give; a failure that matches none is the usual "Something went wrong".
const { tr } = require('./i18n');

// Where Google sends an account that must verify itself: only a link on accounts.google.com is ever shown to the owner.
const ACCOUNT_LINK = /https:\/\/accounts\.google\.com\/(?:v\d+\/)?signin\/[^\s<>"'`)\]}\\]*/u;
const VERIFICATION_LINK = /https:\/\/accounts\.google\.com\/(?:v\d+\/)?signin\/[^\s<>"'`)\]}\\]*auth_success_gemini[^\s<>"'`)\]}\\]*/u;
const VERIFICATION_FALLBACK = 'https://accounts.google.com/signin/continue?sarp=1&scc=1&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini';
const VERIFY = /Verification required|verify your account|\bVALIDATION_REQUIRED\b/iu;
const LOCATION = /\bUser location is not supported\b/iu;
const CAPACITY = /\bMODEL_CAPACITY_EX(?:HAUSTED|CEEDED)\b|\bno capacity available for model\b/iu;
const SIGNED_OUT = /\bAuthentication required\b|\bUNAUTHENTICATED\b|invalid authentication credentials|\binvalid_grant\b|\bnot (?:logged|signed) in\b|please (?:log|sign) in|(?:credentials?|(?:refresh |access )?token) (?:are |is |has |have )?(?:been )?(?:invalid|expired|revoked)/iu;
const TOOL = /\bGenerateContentRequest\.tools\[\d+\]\.function_declarations\[\d+\]|`[^`]+` functionDeclaration\b|advertises an invalid parameter schema/u;
const TOOL_NAME = /\btool "mcp_[A-Za-z0-9]+_([A-Za-z0-9_-]+)" advertises an invalid parameter schema|`mcp_[A-Za-z0-9]+_([A-Za-z0-9_-]+)` functionDeclaration/u;
const LIMIT = /\bUsage Limit Reached\b|\bRESOURCE_EXHAUSTED\b|\bquota\b.{0,40}\b(?:reached|exceeded|exhausted)\b|\bresource has been exhausted\b|\brate[ _-]?limit|\btoo many requests\b|\b(?:status|code|HTTP(?:\/[\d.]+)?)\W{0,4}429\b/iu;
// "Your quota will reset after 2h30m5s" and its kin: when Google says when, the hold ends then. The time is a Go duration (h, m, s, ms,
// us/µs, ns, decimals allowed): "850ms" is milliseconds, never 850 minutes, so `ms` is tried before `m`.
const RESET = /\breset(?:s)?(?: after| in)\s+((?:\d+(?:\.\d+)?(?:ns|[uµμ]s|ms|h|m|s))+)/iu;
const DURATION_PART = /(\d+(?:\.\d+)?)(ns|[uµμ]s|ms|h|m|s)/giu;
const UNIT_MS = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, 'μs': 1e-3, ms: 1, s: 1000, m: 60_000, h: 3600_000 };
const DAY = 24 * 3600_000;
const FALLBACK_HOLD = 5 * 60_000;
// A reset of under half a minute is held for half a minute: the connection would only meet the limit again if work started at once.
const MIN_HOLD = 30_000;

// How long Google says the limit lasts, in ms (between MIN_HOLD and a day); 0 when the text names no duration.
function resetMs(text) {
  const duration = RESET.exec(text)?.[1];
  if (!duration) return 0;
  let ms = 0;
  for (const [, n, unit] of duration.matchAll(DURATION_PART)) ms += Number(n) * UNIT_MS[unit.toLowerCase()];
  return Math.min(Math.max(ms, MIN_HOLD), DAY);
}

// { kind, link?, tool?, holdMs? } for the text of a failure, or null when it is none of the known ones. kind: 'location', 'capacity',
// 'verify' (link: Google's own), 'signedOut', 'tool' (tool: its name when Google's text names it), 'limit' (holdMs: how long to wait).
function classify(text) {
  if (typeof text !== 'string') return null;
  const t = text.slice(0, 20_000);
  if (LOCATION.test(t)) return { kind: 'location' };
  if (CAPACITY.test(t)) return { kind: 'capacity' };
  if (VERIFY.test(t) || VERIFICATION_LINK.test(t)) return { kind: 'verify', link: VERIFICATION_LINK.exec(t)?.[0].replace(/[.,;:]+$/u, '') || ACCOUNT_LINK.exec(t)?.[0].replace(/[.,;:]+$/u, '') || VERIFICATION_FALLBACK };
  if (SIGNED_OUT.test(t)) return { kind: 'signedOut' };
  if (TOOL.test(t)) { const m = TOOL_NAME.exec(t); return { kind: 'tool', ...(m ? { tool: m[1] || m[2] } : {}) }; }
  if (LIMIT.test(t)) return { kind: 'limit', holdMs: resetMs(t) || FALLBACK_HOLD };
  return null;
}

// The sentence for the owner. `model`: the model the turn asked for, for the kinds that name it.
function message(lang, failure, { model = '' } = {}) {
  switch (failure?.kind) {
    case 'limit': return tr(lang, "Google's limit for your plan was reached. Work on Google models waits and starts again later.");
    case 'capacity': return tr(lang, 'Google has no room for {model} right now. Try again soon or choose another model.', { model: model || 'Gemini' });
    case 'verify': return tr(lang, 'Google needs you to verify your account before it can go on: {link}', { link: failure.link });
    case 'location': return tr(lang, 'Google does not offer its models in the place this server is in.');
    case 'signedOut': return tr(lang, 'Your Google sign-in has ended. Sign in again in Setup or Models.');
    case 'model': return tr(lang, 'Google no longer offers {model} for your sign-in. Choose another model.', { model: failure.model || model });
    case 'tool': return failure.tool
      ? tr(lang, 'Google refused the tool "{tool}", so this work could not run.', { tool: failure.tool })
      : tr(lang, 'Google refused one of the tools, so this work could not run.');
    default: return tr(lang, "Something went wrong and I couldn't finish.");
  }
}

module.exports = { classify, message, resetMs, VERIFICATION_FALLBACK };
