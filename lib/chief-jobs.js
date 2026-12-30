// The Chief of Staff's own scheduled jobs (#408, ADR 073): a task in the owner's words, on a schedule (`cron`) or
// once (`at`), that a run of the Chief's own does as a look does (ADR 006): it reads the web, botdot's records and the
// connected apps, changes nothing, and its last words are the Chief's message to the owner. Kept in the data folder,
// { jobs: [{ id, name, task, cron | at, on, chatId, createdAt, lastRunAt, missed }] }. Running it is the Chief's (chief.js);
// this file only keeps the list and says which job is due, so its clock can be set by a test.
const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson } = require('./jsonfile');
const cron = require('./cron');
const cronWords = require('./cron-words');
const { parseAt, lastDueBetween, lastOf } = require('./jobs');

const MAX = 20;
const NAME_MAX = 60;
const TASK_MAX = 4000;

const refused = (message, status = 400) => Object.assign(new Error(message), { status });
const line = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// When a job runs, in words: its schedule's, or the moment of a one-time job.
function whenOf(job) {
  if (job.at) return `Once, ${new Date(job.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
  return cronWords.describe(job.cron, 'en', { around: !!job.around });
}

// A job as the apps and the Chief read it. lang: the language of `last`, the line of a time it did not run at.
const view = (job, lang = 'en') => ({ id: job.id, name: job.name, task: job.task, ...(job.cron ? { cron: job.cron, ...(job.around ? { around: true } : {}) } : { at: job.at }), on: job.on !== false, when: whenOf(job), lastRunAt: job.lastRunAt || null, ...(job.missed ? { last: lastOf({ status: 'missed', ...job.missed }, { lang }) } : {}) });

// What a new or changed job holds, checked. prev: the job as it was, for a change.
function clean(input = {}, prev = null) {
  const job = { ...(prev || {}) };
  if (input.name !== undefined || !prev) {
    job.name = line(input.name, NAME_MAX);
    if (!job.name) throw refused('Give the job a short name.');
  }
  if (input.task !== undefined || !prev) {
    job.task = String(input.task ?? '').replace(/\r\n/g, '\n').trim().slice(0, TASK_MAX);
    if (!job.task) throw refused('Say what the job does: its task, in the owner\'s words.');
  }
  const hasCron = input.cron !== undefined && input.cron !== null && input.cron !== '';
  const hasAt = input.at !== undefined && input.at !== null && input.at !== '';
  if (hasCron && hasAt) throw refused('Give either a schedule (cron) or a moment (at), not both.');
  if (hasCron) {
    const expr = line(input.cron, 100);
    try { cron.parse(expr); } catch { throw refused(`"${expr}" is not a schedule. Use five cron fields, e.g. "0 8 * * 1-5".`); }
    job.cron = expr;
    delete job.at;
  } else if (hasAt) {
    delete job.around;
    const d = parseAt(input.at);
    if (d.getTime() <= Date.now()) throw refused('That moment has passed. Give a time still to come.');
    job.at = d.toISOString();
    delete job.cron;
  }
  // Around its time (docs/decisions/2026-11-24-a-job-with-no-clock-time-runs-around-its-time.md): a job the user named no clock time for. A new schedule without "around" said again is a time that was named.
  if (job.cron && (input.around !== undefined || job.cron !== prev?.cron)) {
    if (input.around === true && cron.isFixed(job.cron)) job.around = true;
    else delete job.around;
  }
  if (!job.cron && !job.at) throw refused('Say when it runs: a schedule (cron, e.g. "0 8 * * 1-5") or a moment (at, e.g. 2026-10-02T09:00).');
  if (input.on !== undefined) job.on = !!input.on;
  return job;
}

// language: () => the owner's.
function create(dataDir, { language = () => 'en' } = {}) {
  const shown = (job) => view(job, language());
  // Only occurrences noticed while running wait their turn. Two minutes per job bound the
  // space used even on a long hold. The schedule supplies the minutes between them.
  const waiting = new Map();
  const file = path.join(dataDir, 'chief-jobs.json');
  const load = () => { const d = readJson(file, null); return Array.isArray(d?.jobs) ? d.jobs : []; };
  const save = (jobs) => writeJson(file, { jobs });
  const find = (jobs, id) => {
    const job = jobs.find((j) => j.id === id);
    if (!job) throw refused(`There is no job of yours with the id "${line(id, 40)}". list_my_jobs lists them.`, 404);
    return job;
  };

  function list() { return load().map(shown); }
  function get(id) { return load().find((j) => j.id === id) || null; }

  // chatId: the chat it was set up in, where its messages go.
  function add(input, { chatId = null } = {}) {
    const jobs = load();
    if (jobs.length >= MAX) throw refused(`You have ${MAX} jobs already. Remove one first.`);
    const job = { id: `cj${crypto.randomBytes(5).toString('hex')}`, ...clean(input), on: input.on === undefined ? true : !!input.on, ...(chatId ? { chatId } : {}), createdAt: new Date().toISOString(), lastRunAt: null };
    save([...jobs, job]);
    return shown(job);
  }

  function update(id, input) {
    const jobs = load();
    const was = find(jobs, id);
    const job = clean(input, was);
    save(jobs.map((j) => (j.id === id ? job : j)));
    if (job.on === false || job.cron !== was.cron || job.around !== was.around || job.at !== was.at) waiting.delete(id);
    return shown(job);
  }

  function remove(id) {
    const jobs = load();
    const job = find(jobs, id);
    save(jobs.filter((j) => j.id !== id));
    waiting.delete(id);
    return shown(job);
  }

  // A run started: kept before it ends, so a slow run is not started twice. A one-time job goes.
  function ran(id, now = new Date()) {
    const jobs = load();
    const job = jobs.find((j) => j.id === id);
    if (!job) return null;
    save(job.at ? jobs.filter((j) => j.id !== id) : jobs.map((j) => (j.id === id ? { ...j, lastRunAt: now.toISOString(), missed: undefined } : j)));
    const pending = waiting.get(id);
    waiting.delete(id);
    if (pending && pending.first < pending.last) {
      const next = cron.next(job.cron, new Date(pending.first), job.around ? id : null);
      if (next && next.getTime() <= pending.last) waiting.set(id, { first: next.getTime(), last: pending.last });
    }
    return job;
  }

  // botdot was off or the computer slept between two looks (lib/bots.js missedWhileOff): a repeating job whose time lay
  // between them says why it did not run, for the latest one, as a bot's job does. One that waits its turn or ran is not
  // missed, and a one-time job still runs (due). The minute of `after` counts too: the Chief's own round comes later than
  // the look, and the sleep can begin before it. Returns whether a job changed.
  function missed(after, before, why) {
    let changed = false;
    const jobs = load().map((job) => {
      if (job.on === false || job.at) return job;
      const at = lastDueBetween(job, new Date(after.getTime() - 60_000), before)?.getTime();
      if (!at || waiting.get(job.id)?.last >= at || Date.parse(job.lastRunAt) >= at) return job;
      changed = true;
      return { ...job, missed: { at: new Date(at).toISOString(), why } };
    });
    if (changed) save(jobs);
    return changed;
  }

  // Record all due jobs before choosing the oldest. A fresh process has no repeating
  // backlog. A one-time job still waits on disk until it can actually start.
  function due(now = new Date()) {
    const minute = cron.minuteOf(now).getTime();
    let oldest = Infinity, chosen = null;
    for (const job of load()) {
      if (job.on === false) continue;
      let pending = waiting.get(job.id);
      if (job.at) {
        const at = Date.parse(job.at);
        if (at <= now.getTime()) pending = { first: at, last: at };
      } else if ((!pending || pending.last < minute) && (!job.lastRunAt || Date.parse(job.lastRunAt) < minute)) {
        try {
          if (cron.due(job.cron, now, job.around ? job.id : null)) {
            pending = { first: pending?.first ?? minute, last: minute };
            waiting.set(job.id, pending);
          }
        } catch { /* a schedule that no longer parses never runs */ }
      }
      if (pending && pending.first < oldest) { oldest = pending.first; chosen = job; }
    }
    return chosen;
  }

  // When the first of the jobs that are on runs next, as ISO text, or null: a repeating job at its next time (around its
  // time: its own minute, as due() finds it), a one-time job at its moment, or now when that has passed and it has not run yet
  // (due() runs it as soon as botdot is up).
  function nextRun(now = new Date()) {
    const times = [];
    for (const job of load()) {
      if (job.on === false) continue;
      if (waiting.has(job.id)) return now.toISOString();
      if (job.at) { times.push(Math.max(Date.parse(job.at), now.getTime())); continue; }
      try { times.push(cron.next(job.cron, now, job.around ? job.id : null).getTime()); } catch { /* a schedule that no longer parses never runs */ }
    }
    const ms = times.filter(Number.isFinite);
    return ms.length ? new Date(Math.min(...ms)).toISOString() : null;
  }

  return { list, get, add, update, remove, ran, missed, due, nextRun };
}

module.exports = { create, view, clean, whenOf, MAX };
