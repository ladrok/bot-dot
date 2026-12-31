// Scheduled AI output (and a called job's, likeScheduled) is private unless the run explicitly reports it, or its job is a one-time one.
// A job with notify "never" tells the owner nothing of these runs, its failures and a one-time run included (ADR 378).
// A scheduled job's failure is said once per row of failures, and held at night.
const { holds, split, put, ask } = require('./choices');

// Whether a run started this way behaves like a scheduled run of its job: it reaches the owner by its job's
// notify, its report is held at night, and its failure counts in the job's row of failures. The one place that
// answers it: every check of notifying, night holds and the row asks here. A job's run when called (ADR 026) is one.
const likeScheduled = (trigger) => trigger === 'schedule' || trigger === 'call' || trigger === 'file';

const DEFAULT_QUIET_HOURS = { start: 22, end: 7 };
function quietHours(input = {}) {
  const value = { ...DEFAULT_QUIET_HOURS, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...input };
  for (const k of ['start', 'end']) if (!Number.isInteger(value[k]) || value[k] < 0 || value[k] > 23) throw new Error(`quietHours.${k} must be an hour from 0 to 23`);
  new Intl.DateTimeFormat('en', { timeZone: value.timeZone }).format();
  return value;
}
function inQuietHours(now, config) {
  const q = quietHours(config);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: q.timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));
  return q.start > q.end ? hour >= q.start || hour < q.end : hour >= q.start && hour < q.end;
}
// Whole-message matching: never hide real news because one sentence says "no updates".
// This covers common phrases of many languages, and each offered language's nothingNew (lib/i18n/<code>/phrases.json,
// ADR 280); the explicit-report gate works independently of language.
const plain = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();
let nothingNew;
function noNews(text) {
  const t = plain(text);
  nothingNew ??= new Set(require('./i18n/phrases').list('nothingNew').map(plain));
  return !t || nothingNew.has(t) || /^(nothing new|no (changes|updates|news)|all quiet|nothing to report|no news to report|rien de nouveau|aucun changement|pas de nouvelles|nichts neues|keine (änderungen|neuigkeiten)|nada nuevo|sin novedades|nessuna novità|niente di nuovo|geen nieuws|geen wijzigingen|niets nieuws|sem novidades|ничего нового|нет изменений|没有更新|暂无更新|変化なし|更新なし)$/.test(t);
}
// A failed scheduled run of a repeating job that counts in the job's row: its failed scheduled runs one after
// another (docs/api.md, "A job's line"). A one-time job is told once. A lost connection is reported by itself.
const stoppedForConnection = (by) => ['signout', 'project-key-removed', 'model-connection-removed', 'model-connection-changed'].includes(by);
const rowFailure = (meta) => likeScheduled(meta.trigger) && meta.status === 'error' && !!meta.jobId && !meta.oneTime && !stoppedForConnection(meta.endedBy);
// A run of a job the owner asked to hear nothing about (`notify: "never"` on the run: a scheduled, called or file run,
// or one that finishes such a run's task), once it ended, however it ended (ADR 378). Not one that needs the owner: a
// question it ended with, or a Reconnect card, reaches them by the usual rules.
const silent = (meta) => meta.notify === 'never' && meta.status !== 'running' && !meta.reconnect?.length && !(meta.status === 'success' && holds(meta));
// row: the job's row before this run ({ failures, since, untold }), or null. `untold`: the owner heard of none of its
// failures, the job being on "never" then, so the first one since is told as the first of a row.
function finishReport(meta, now, config, row = null) {
  if (silent(meta)) {
    if (meta.status === 'success' && meta.kind !== 'script') { meta.rawResult = meta.result; meta.result = ''; } // private, as any quiet reply; a script's output stays for its history
    meta.reporting = 'quiet';
    return;
  }
  // A repeating job's failure is said once and not at night: after the first of its row it is quiet, and the first
  // is held in quiet hours, as a report is. "Run now" and the owner's own message are told at once, as before.
  if (likeScheduled(meta.trigger) && meta.status === 'error' && meta.jobId && !meta.oneTime) {
    // A Reconnect card (#431) is said even after the first failure of a row: it comes once a day by itself.
    if (stoppedForConnection(meta.endedBy) || (row?.failures && !row.untold && !meta.reconnect?.length)) meta.reporting = 'quiet';
    else if (inQuietHours(now, config)) meta.reporting = 'held';
    return;
  }
  // A step in the background (ADR 381) that failed is tried again later: nobody waits for it.
  if (meta.pursuit && meta.status === 'error') { meta.reporting = 'quiet'; return; }
  if (!likeScheduled(meta.trigger) || meta.status !== 'success' || !meta.notify) return;
  meta.rawResult = meta.result;
  // A report that ends with a question ([[choices: …]], [[ask: …]] lines) asks as a final reply does (#292): its
  // lines leave the text and give the run its buttons or its card, unless the final reply has its own.
  if (meta.ownerReport) {
    const asked = split(meta.ownerReport.message);
    if (asked.text !== meta.ownerReport.message) {
      meta.ownerReport = { ...meta.ownerReport, message: asked.text };
      if (!holds(meta)) { if (asked.choices) put(meta, asked.choices); ask(meta, asked); }
    }
  }
  const report = meta.ownerReport;
  // A one-time job: the owner asked for it once, at a time they chose. Its final reply is delivered as it is:
  // not quiet, not taken for "nothing new", not held by quiet hours. A report it sent goes the usual way below.
  if (meta.oneTime && !report) { meta.reporting = 'delivered'; return; }
  // A run that found a connected app signed out and has its Reconnect card (#431) is never private: the owner reads
  // its report, or else its final reply, above the card, held through quiet hours as a report is.
  if (meta.reconnect?.length && !holds(meta)) {
    meta.result = report && !noNews(report.message) ? report.message.trim() : String(meta.result ?? '').trim();
    meta.reporting = report?.urgent || !inQuietHours(now, config) ? 'delivered' : 'held';
    return;
  }
  // A reply that holds a question for the owner ([[choices: …]], [[ask: …]]: choices.js) is never private, whatever
  // the job's report setting, and is not taken for "nothing new": it is delivered as a reply, the report it sent
  // above it, and held through quiet hours as a report is.
  if (holds(meta)) {
    const said = report && !noNews(report.message) ? report.message.trim() : '';
    const reply = String(meta.result ?? '').trim();
    meta.result = [said, reply === said ? '' : reply].filter(Boolean).join('\n\n');
    meta.reporting = report?.urgent || !inQuietHours(now, config) ? 'delivered' : 'held';
    return;
  }
  const message = report ? report.message : meta.notify === 'always' ? meta.result : '';
  if (!report && meta.notify !== 'always') meta.reporting = 'quiet';
  else if (noNews(message)) meta.reporting = 'suppressed';
  else meta.reporting = report?.urgent || !inQuietHours(now, config) ? 'delivered' : 'held';
  meta.result = ['held', 'delivered'].includes(meta.reporting) ? message : '';
}
// A bot that writes first (ADR 175, P5): a watch's report that reaches the owner unasked, which shares the day's
// budget of unasked messages with the Chief. Not an urgent one, a question, a Reconnect card, a one-time job's or a
// job whose every run the owner asked to hear from (notify "always"): those the owner asked for, or cannot wait.
const writesFirst = (meta) => likeScheduled(meta.trigger) && meta.status === 'success' && meta.reporting === 'delivered'
  && !!meta.ownerReport && !meta.ownerReport.urgent && !meta.oneTime && meta.notify !== 'always' && !meta.reconnect?.length && !holds(meta);
module.exports = { DEFAULT_QUIET_HOURS, quietHours, inQuietHours, noNews, finishReport, rowFailure, likeScheduled, stoppedForConnection, silent, writesFirst };
