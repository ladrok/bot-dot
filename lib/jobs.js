// Scheduled jobs. A bot can have many, each with its own schedule. A job is either:
//   - an AI job: a Claude Code run with the job's own task (or the bot's main assignment), or
//   - a script job: a plain shell script that runs without AI (fast). It can hand its
//     output to the AI when needed, e.g. only when it printed something ("there's news").
// Scripts run on this machine, so a script job that you didn't write yourself (and any job a bot
// set up for itself) waits for your approval before it runs.
const { readJson, keepJson } = require('./jsonfile');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('./privilege-client');
const cron = require('./cron');
const cronWords = require('./cron-words');
const i18n = require('./i18n');
const { tr } = i18n;
const notifyLib = require('./notify');
const { MAX_LOGINS } = require('./vault-http');

const NOTIFY = ['report-only', 'always', 'never']; // whether the owner hears of its scheduled runs; never: nothing, its failures neither (ADR 378)
const KINDS = ['ai', 'script'];
const AI_WHEN = ['never', 'output', 'failed', 'always']; // when a script job hands over to the AI
const MAX_JOBS = 20;
const MAX_TEXT = 20000;
const MAX_OUTPUT = 64 * 1024;
const ONCE_DAYS = 7; // how far ahead a check a bot offers may be (offeredCheck)

// How the Chief and the bots decide what kind of job to set up.
const JOB_GUIDE = `Scheduled jobs: before you set one up, first decide whether it needs AI at all, and say why in "assessment".
- Script job (kind "script", no AI: fast, reliable): mechanical work with a clear rule, e.g. is a site up, did a page or API result change since last time, did a price or number cross a limit, disk space, backups, pinging a host, tidying files. It's a bash script run in the bot's workspace on the owner's machine (curl and python3 are available). $JOB_STATE_DIR is a folder kept between runs, for remembering the last value. Print nothing when there's nothing to report; print a short plain message when there is.
- A script that calls an API with a saved login lists its logins in "logins" (up to ${MAX_LOGINS}, Vault names, each shared with the bot) and calls: botdot-request --login "NAME" -H "Authorization: Bearer {{token}}" GET https://api.example.com/path. botdot sends it to that login's own address and prints the answer; the script never sees the secret. Several logins: --login for each, and {{NAME.token}}. An SSH key in "logins" is in the run's ssh-agent: ssh -o StrictHostKeyChecking=accept-new user@host cmd. The owner approves the logins with the script, and a login added later.
- Routines that only count or check (open issues, a health check, numbers for a page, an infra review) are script jobs with logins and aiWhen "output", not AI jobs. Propose that for an AI job that does only that.
- AI job (kind "ai"): anything that needs judgement or language: reading, summarising, writing, research, deciding what matters, or using a browser or its computer.
- Often best: a script that does the checking, with aiWhen "output", so the AI is only called (with the script's output) when the script found something. aiWhen "failed" calls it when the script fails; "always" after every run; "never" just shows the output.
- The owner named a clock time ("at 8", "at 7:30"): "cron" is exactly that and "around" is left out. They named none ("in the morning", "every evening", "daily"): pick a time and set "around": true, so the job runs at a random minute within 15 minutes of it, a different one each day, and the bots do not all notify at once. Only for a repeating job at a time of day; say "around" again when you change "cron".
- Something that should happen only once ("tomorrow at 7", "on Friday"): give "at" (local date and time, e.g. 2026-10-02T07:00) instead of a schedule. It runs once and is then removed. The final reply of that one run always reaches the owner.
- Something that should happen when a file arrives ("a new invoice in this folder goes to the finance bot"): give "folder", a folder of the bot's files (e.g. "invoices"), and "names" for which names count ("*.pdf"), instead of a schedule. A new file starts one run, told its path; the files already there start nothing; at most 20 such runs an hour in all. What the job makes never goes into that folder: it would start the job again.
- Whether the owner hears from an AI job is its "notify". A job whose every run the owner expects to hear from (a daily summary, a digest, "send me … every morning") gets notify "always": each run's final reply reaches them. A job that watches for something gets "report-only" (the default): the owner hears from it when the bot calls notify_owner, and once when it starts to fail.
- The owner says not to tell them about a job ("don't inform me", "turn its messages off"): set its notify to "never". Only then do they hear nothing of its scheduled runs, failures and missed runs included, so never call a "report-only" job silent. A question it ends with, a card for their OK and a "notifyUrl" still go out.
- Script jobs, and jobs a bot sets up for itself, wait for the owner's approval before they first run; tell the owner to approve it on its card in Needs you. Approved at once: an AI job (no script, call or notify address) you set up in a run the owner started, before you read anything from outside, and a one-time AI job ("at", within ${ONCE_DAYS} days) in any run the owner started: say it runs, not that it waits. A change to the task or schedule of an approved AI job (no script, call or notify address) in a run the owner started, before you read anything from outside, is made at once as well: the owner asked for it, so say it is changed, not that it waits. Any other change to the script, task or schedule of an approved job, and any change from or to a script job, waits for the owner, beside the job: until they answer the job runs on as it was approved, and their no keeps it as it was. The job you get back is then the approved one, with what you proposed in "change". When you change what a job does, say in "summary" what changes, from what to what, in one short plain sentence: it is what the owner reads on the card.`;

const newJobId = () => `j${crypto.randomBytes(3).toString('hex')}`;
// The project a job serves (#1512): a project's id, or null for a job of the bot's own.
const projectIdOf = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v.trim()) ? v.trim() : null);

// A one-time job has "at", a local date and time. Its cron is that minute, day and month, so the scheduler runs
// it like any other job. It's removed as it starts: an AI job as its run starts, at once or after the run its bot
// is busy with (bots.js startQueued), a script job as its script starts (bots.js tick).
const cronOf = (d) => `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`;
function parseAt(at) {
  const d = new Date(String(at).trim().replace(' ', 'T')); // "2026-10-02T09:00" is local time
  if (Number.isNaN(d.getTime())) throw new Error(`"${at}" isn't a date and time. Use e.g. 2026-10-02T09:00 (local time).`);
  return d;
}

// What a job does, for spotting changes that need approval again.
const substance = (j) => JSON.stringify([j.kind, j.script, j.prompt, j.cron, j.aiWhen, j.at || null, j.notify || 'report-only', !!j.call, j.notifyUrl || null, ...(callModeOf(j) === 'signed' ? ['signed'] : []), ...(j.logins?.length ? [j.logins] : []), ...(j.around ? ['around'] : []), ...(j.folder ? ['folder', j.folder, j.names || null, ...(j.root === 'computer' ? ['computer'] : [])] : [])]);

// The Vault logins a script job's script may use with botdot-request (ADR 085): a list of up to MAX_LOGINS names,
// as given, trimmed, each once (the same name in another case is the same login). Only a script job has any: an AI
// job uses its logins with its own tools. null: none, and so no `logins` on the job, as before there were any.
function loginsOf(v) {
  if (v === undefined || v === null || (Array.isArray(v) && !v.length)) return null;
  if (!Array.isArray(v) || v.some((n) => typeof n !== 'string' || !n.trim())) throw new Error('logins is a list of login names, as the Vault lists them.');
  const seen = new Set();
  const list = v.map((n) => n.trim().slice(0, 200)).filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
  if (list.length > MAX_LOGINS) throw new Error(`A script job can use up to ${MAX_LOGINS} logins, not ${list.length}.`);
  return list;
}
// Logins an edit adds that the approved job does not have: only the owner's OK on a card gives a script one, whoever
// asks but the owner (ADR 085).
const newLogins = (job, prev) => (job.logins || []).filter((n) => !(prev?.logins || []).some((p) => p.toLowerCase() === n.toLowerCase()));

// A job that starts when a new file arrives (ADR 302): `folder`, a folder of its bot's files ("invoices", from the
// bot's workspace, no "..", no hidden folder), and `names`, which names count ("*.pdf", several apart by commas; none:
// every name). It has no schedule: its cron is one that never comes. null: none, and so no `folder` on the job.
const NEVER_CRON = '0 0 31 2 *';
const FOLDER_MAX = 200;
const FILE_NO_AT = 'A job that starts when a file arrives has no time of its own: give no at, or take the folder away with folder: "" to run it at that time.'; // said() translates it
function folderOf(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > FOLDER_MAX || /[\u0000-\u001f\u007f]/.test(v)) throw new Error('folder is a folder of the bot\'s files, such as "invoices".');
  if (/^[/\\~]/.test(v.trim())) throw new Error('folder is a folder of the bot\'s files, such as "invoices": inside them, not a path from the root.');
  const parts = v.trim().replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.length > 8 || parts.some((p) => p === '..' || p.startsWith('.'))) throw new Error('folder is a folder of the bot\'s files, such as "invoices": inside them, and not a hidden one.');
  return parts.join('/');
}
// Where a job's folder is (ADR 310): "server" (the default: the bot's files here) or "computer" (the bot's folder on the
// account's computer, /workspace/<bot>). Anything else is refused.
const FILE_COMPUTER_SCRIPT = 'A script job cannot start when a file arrives on the computer: a script runs here, on botdot, and cannot open a file there.'; // said() translates it
function rootOf(v) {
  if (v === undefined || v === null || v === '') return 'server';
  const r = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (r !== 'server' && r !== 'computer') throw new Error('root is "server" (the bot\'s files here) or "computer" (its folder on the account\'s computer).');
  return r;
}
function namesOf(v) {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) return null;
  if (typeof v !== 'string' || v.length > 100 || /[\u0000-\u001f\u007f/\\]/.test(v)) throw new Error('names is the file names that count, such as "*.pdf" (several apart by commas).');
  return v.trim();
}

// A check a bot offers ("I'll look again at 13:20"), ADR 064: a one-time AI job, no script, no call, no notify
// address, due within ONCE_DAYS. Made in a run the owner started with their own message (`ownerRun`), it is the
// owner's yes that asked for it, so it needs no second OK. Recurring jobs, scripts, calls and notify addresses still wait.
const offeredCheck = (job) => job.kind === 'ai' && !!job.at && !job.call && !job.notifyUrl && new Date(job.at).getTime() - Date.now() <= ONCE_DAYS * 864e5;

// Whether a new or changed job may run without asking the owner first.
// ownerClean: the bot's run the owner started that has read nothing from outside (ADR 178): an AI job it sets up or
// changes there (ADR 345), with no call, no notify address and no logins, is the owner's ask and runs at once, as the
// Chief's AI jobs do.
const plainAi = (job) => job.kind === 'ai' && !job.script && !job.call && !job.notifyUrl && !job.logins?.length;
const autoApproved = (by, kind, job = null, ownerRun = false, ownerClean = false) => by === 'you' || (by === 'chief' && kind === 'ai') || (by === 'bot' && ownerRun && !!job && offeredCheck(job)) || (by === 'bot' && ownerClean && !!job && plainAi(job));

// What the owner's approval of a job covers, and so what of an edit waits with a change: what the job does (the
// fields of `substance`, which decide whether an edit asks at all), and its name, time limit and assessment as
// that edit has them. On or off is no part of it: a job is switched at once, by whoever may.
const SAID_WITH = ['name', 'timeoutSeconds', 'assessment'];
// `call` only when on, `callMode` only when signed, and `notifyUrl` only when set, so that a change proposed before
// they existed reads as it was.
const definitionOf = (j) => ({ kind: j.kind, script: j.script || '', prompt: j.prompt || '', cron: j.cron, aiWhen: j.aiWhen ?? null, at: j.at || null, notify: j.notify || 'report-only', ...(j.call ? { call: true } : {}), ...(callModeOf(j) === 'signed' ? { callMode: 'signed' } : {}), ...(j.notifyUrl ? { notifyUrl: j.notifyUrl } : {}), ...(j.logins?.length ? { logins: j.logins } : {}), ...(j.around ? { around: true } : {}), ...(j.folder ? { folder: j.folder, ...(j.names ? { names: j.names } : {}), ...(j.root === 'computer' ? { root: 'computer' } : {}) } : {}), name: j.name, timeoutSeconds: j.timeoutSeconds, assessment: j.assessment || '' });

// A call (ADR 026): whether a device or service with the job's key may run it. What an edit asks for: `call` as
// given, when it differs from the job's own (a job passed on as it is kept carries its own); else what holds, and
// for the Chief and a bot what waits too. The owner's edit is made at once and drops a change that waits, as any of
// theirs. A bot's own routes pass `call` only from its propose_job_call (lib/routes/self.js): never from its other
// edits of a job. Whoever asks, a call that is turned on waits for the owner's OK (normalizeJob).
const callAsked = (input, prev, by) => {
  if (input.call !== undefined && !!input.call !== !!prev?.call) return input.call === true;
  return by === 'you' ? !!prev?.call : !!(prev?.change?.job?.call ?? prev?.call);
};
// How a job that takes calls lets one in (#37, section 2; docs/api.md "A signed call"): "bearer", on its key in the
// Authorization header (ADR 026), or "signed", on an HMAC-SHA256 signature of the body under its secret. The job
// carries `callMode: "signed"` only for the second, and only while it takes calls; null for a job that takes none.
const CALL_MODES = ['bearer', 'signed'];
/** @param {any} j */
const callModeOf = (j) => (j?.call ? (j.callMode === 'signed' ? 'signed' : 'bearer') : null);
// What an edit asks for, as for `call`: the mode given, else what holds, and for the Chief and a bot what waits too.
// Another mode than the one on is a new call: it waits for the owner's OK, whose yes makes its key or secret.
const callModeAsked = (input, prev, by) => {
  if (input.callMode !== undefined && input.callMode !== null) {
    if (!CALL_MODES.includes(input.callMode)) throw new Error('callMode is "bearer" or "signed".');
    return input.callMode;
  }
  return (by === 'you' ? prev : prev?.change?.job || prev)?.callMode === 'signed' ? 'signed' : 'bearer';
};
// A notify address (#37, docs/api.md "Telling an address when a run ends"): where botdot sends the end of each of the
// job's runs. What an edit asks for, as for `call`: the address given (checked: https, a public host), or null to turn
// it off, when it differs from the job's own; else what holds, and for the Chief and a bot what waits too. Whoever
// asks, a new address waits for the owner's OK; turning it off is at once (normalizeJob). A bot's own routes pass it
// only from its propose_job_call and propose_job_notify (lib/routes/self.js). local: the tests' receiver (notify.js).
const notifyLocal = () => process.env.BOT_DOT_NOTIFY_LOCAL === '1';
const notifyAsked = (input, prev, by) => {
  if (input.notifyUrl !== undefined) {
    const asked = input.notifyUrl ? notifyLib.checkUrl(input.notifyUrl, { local: notifyLocal() }) : null;
    if (asked !== (prev?.notifyUrl || null)) return asked;
  }
  return (by === 'you' ? prev?.notifyUrl : prev?.change?.job?.notifyUrl ?? prev?.notifyUrl) || null;
};
// A job without a notify address carries no `notifyUrl` at all, as before there were any, and one that takes no
// signed call no `callMode`.
const tidyNotify = (j) => { if (!j.around) delete j.around; if (!j.notifyUrl) delete j.notifyUrl; if (!j.call || j.callMode !== 'signed') delete j.callMode; if (!j.logins?.length) delete j.logins; if (!j.folder) { delete j.folder; delete j.names; delete j.root; } else if (!j.names) delete j.names; if (j.root !== 'computer') delete j.root; return j; };
// A change that waits, once a call or a notify address is off (fields: which of `call`, `callMode` and `notifyUrl`): without
// them, and gone when nothing else of it is left.
function withoutCall(change, job, fields = ['call', 'callMode']) {
  const gone = fields.filter((k) => change?.job?.[k]);
  if (!gone.length) return change ? { change } : {};
  const rest = Object.fromEntries(Object.entries(change.job).filter(([k]) => !gone.includes(k)));
  return JSON.stringify(rest) === JSON.stringify(definitionOf(job)) ? {} : { change: { ...change, job: rest } };
}

// What a change changes, in its proposer's one sentence for the owner (`summary`): one line of plain text, clipped.
const SUMMARY_MAX = 300;
const summaryOf = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX) : '');

// chatId: the Chief chat a job was asked for in. runId: the bot's run that set it up or changed it. What waits
// for the owner keeps one of them with the moment, so that the Chief is told there of the answer, or the bot
// carries on (ADR 009): a job that was never approved as `chatId` or `runId` with `askedAt`, a change in `change`.
// An approved job keeps its approved definition (ADR 013). A change to it that needs the owner's OK is stored
// beside it: `change`, { job: the proposed definition (definitionOf), by, at, summary?, chatId?, runId? }, and whoever
// reads the job (the scheduler, "Run now", the Chief's run_job) reads the approved one. One change waits: a
// second replaces the first. An edit that changes nothing of what the job does needs no OK and is made at once,
// on the job and on a change that waits alike (a name, its time limit); on or off is the job's alone. An edit
// that is approved at once and changes what the job does (the owner's, the Chief's of an AI job, a bot's of a plain AI
// job in the run the owner started that read nothing outside (ADR 345), one of a job that is always approved) drops a waiting change: it was proposed against a definition that is gone.
function normalizeJob(input = {}, prev = null, by = 'you', { chatId = null, runId = null, ownerRun = false, ownerClean = false, afterWeb = false } = {}) {
  const kind = KINDS.includes(input.kind) ? input.kind : prev?.kind || 'ai';
  const job = {
    id: prev?.id || newJobId(),
    name: String(input.name ?? prev?.name ?? '').trim().slice(0, 60) || (kind === 'script' ? 'Script job' : 'Scheduled run'),
    enabled: input.enabled === undefined ? prev?.enabled !== false : input.enabled !== false,
    kind,
    notify: input.notify ?? prev?.notify ?? 'report-only',
    cron: String(input.cron ?? prev?.cron ?? '0 9 * * *').trim(),
    at: null, // set below for a one-time job
    // AI job: its task ('' = the bot's main assignment). Script job: what the AI should do with the output.
    prompt: String(input.prompt ?? prev?.prompt ?? '').slice(0, MAX_TEXT),
    script: kind === 'script' ? String(input.script ?? prev?.script ?? '').slice(0, MAX_TEXT + 1) : '',
    aiWhen: kind === 'script' ? (AI_WHEN.includes(input.aiWhen) ? input.aiWhen : AI_WHEN.includes(prev?.aiWhen) ? prev.aiWhen : 'never') : null,
    timeoutSeconds: Math.min(3600, Math.max(10, Math.round(Number(input.timeoutSeconds ?? prev?.timeoutSeconds) || 300))),
    assessment: String(input.assessment ?? prev?.assessment ?? '').trim().slice(0, 400),
    // The owner said "always approve" this job: later changes to it by the bot or the Chief need no OK. Only the owner sets it.
    alwaysApprove: by === 'you' && input.alwaysApprove !== undefined ? !!input.alwaysApprove : !!prev?.alwaysApprove,
    call: callAsked(input, prev, by),
    callMode: callModeAsked(input, prev, by),
    notifyUrl: notifyAsked(input, prev, by),
    logins: kind === 'script' ? loginsOf(input.logins !== undefined ? input.logins : by === 'you' || !prev?.change ? prev?.logins : prev.change.job?.logins) : null,
    createdBy: prev?.createdBy || by,
    createdAt: prev?.createdAt || new Date().toISOString(),
  };
  // The project it was made for (#1512): deleting the project deletes it, and it does not start while the project is
  // archived. Not what the job does, so setting it asks no approval; kept when an edit does not say it.
  const project = projectIdOf(input.project !== undefined ? input.project : prev?.project);
  if (project) job.project = project;
  // A call is proposed only on a job the owner approved, so that its card is a change beside it (ADR 013).
  if (job.call && !prev?.call && (!prev || prev.approved === false)) throw new Error(`Job "${job.name}": a call can be proposed only on a job the owner has approved.`);
  if (job.notifyUrl && job.notifyUrl !== (prev?.notifyUrl || null) && (!prev || prev.approved === false)) throw new Error(`Job "${job.name}": a notify address can be proposed only on a job the owner has approved.`);
  // Starts on a file (ADR 302): no schedule and no moment of its own, so its schedule is the one that never comes. What
  // an edit asks for is as for `around`: the folder given, else what holds.
  const folder = input.folder !== undefined ? folderOf(input.folder) : prev?.folder || null;
  // It has no moment either: an `at` is refused, not dropped, so that nobody is told a one-time run is set that never comes.
  if (folder && input.at) throw new Error(FILE_NO_AT);
  if (folder) Object.assign(job, { folder, names: namesOf(input.names !== undefined ? input.names : prev?.names), cron: NEVER_CRON });
  // Its folder is on the account's computer (ADR 310): `root: "computer"`, an AI job's alone, as a script runs here.
  if (folder && rootOf(input.root !== undefined ? input.root : prev?.root) === 'computer') {
    if (kind === 'script') throw new Error(FILE_COMPUTER_SCRIPT);
    job.root = 'computer';
  }
  tidyNotify(job);
  if (!NOTIFY.includes(job.notify)) throw new Error('notify must be report-only, always or never');
  const at = job.folder ? null : input.at !== undefined ? input.at : prev?.at;
  if (at) {
    const d = parseAt(at);
    if (input.at !== undefined && input.at !== prev?.at && d.getTime() < Date.now() - 60e3) throw new Error(`Job "${job.name}": ${input.at} has already passed.`);
    job.at = d.toISOString();
    job.cron = cronOf(d);
  }
  try { cron.parse(job.cron); } catch (e) { throw new Error(`Job "${job.name}": ${e.message}`); }
  // Around its time (docs/decisions/2026-11-24-a-job-with-no-clock-time-runs-around-its-time.md): only a repeating job at a fixed time of day has a time to be loose about. A one-time job
  // and a schedule such as every 15 minutes run on their time, whatever was asked.
  const around = input.around !== undefined ? input.around === true : !!prev?.around;
  if (around && !job.at && !job.folder && cron.isFixed(job.cron)) job.around = true;
  if (kind === 'script' && !job.script.trim()) throw new Error(`Job "${job.name}": write the script`);
  if (job.script.length > MAX_TEXT) throw new Error(`Job "${job.name}": keep the script under 20,000 characters`);
  const changed = !prev || substance(prev) !== substance(job);
  // The web mark (ADR 075): the Chief added or changed what this job does in a chat that read the web, so its words
  // may be a page's and each of its runs starts as one that read the web. It stays until the owner changes what the
  // job does themselves.
  if (changed ? (afterWeb || (by !== 'you' && !!prev?.afterWeb)) : !!prev?.afterWeb) job.afterWeb = true;
  const from = by === 'chief' && chatId ? { chatId } : by === 'bot' && runId ? { runId } : null;
  if (prev && prev.approved !== false) {
    // An approved job. Nothing of what it does changed: it stays approved, and so does a change that waits.
    job.approved = true;
    // A call, and a new notify address, are turned on only by the owner's OK on a card, whoever asks; either is
    // turned off at once, and so is a proposal of it that waits.
    const callOn = job.call && callModeOf(job) !== callModeOf(prev); // a call turned on, or in another mode
    const callOff = !job.call && !!prev.call;
    const notifyOn = !!job.notifyUrl && job.notifyUrl !== (prev.notifyUrl || null);
    const notifyOff = !job.notifyUrl && !!prev.notifyUrl;
    const offs = [...(callOff ? ['call', 'callMode'] : []), ...(notifyOff ? ['notifyUrl'] : [])];
    if (offs.length && substance(tidyNotify({ ...job, call: job.call || callOff, callMode: callOff ? prev.callMode : job.callMode, notifyUrl: job.notifyUrl || prev.notifyUrl })) === substance(prev)) return { ...job, ...withoutCall(prev.change, job, offs) };
    if (!changed) {
      if (!prev.change) return job;
      const edited = Object.fromEntries(SAID_WITH.filter((k) => job[k] !== prev[k]).map((k) => [k, job[k]]));
      return { ...job, change: Object.keys(edited).length ? { ...prev.change, job: { ...prev.change.job, ...edited } } : prev.change };
    }
    const loginsOn = by !== 'you' && newLogins(job, prev).length > 0;
    // The rules of a new job, narrower (ADR 345): a change a bot makes in the run the owner started with their own message
    // is the owner's ask, so a plain AI job or a check it offers is changed at once, but only when that run read nothing
    // outside (`ownerClean` for both: an approved job is replaced, so the run must be one no page could have steered), and
    // never one that was a script (a change from a script waits). `job` is built whole, so a change that waited is dropped.
    const fromScript = by === 'bot' && prev.kind === 'script';
    if (!callOn && !notifyOn && !loginsOn && ((autoApproved(by, kind, job, ownerClean, ownerClean) && !fromScript) || job.alwaysApprove)) return job;
    const proposed = definitionOf(job);
    const same = prev.change && JSON.stringify(prev.change.job) === JSON.stringify(proposed);
    const summary = summaryOf(input.summary);
    return { ...tidyNotify({ ...job, ...definitionOf(prev), logins: prev.logins || null, around: !!prev.around, folder: prev.folder || null, names: prev.names || null, root: prev.root || null, call: !!prev.call && !callOff, callMode: prev.callMode, notifyUrl: notifyOff ? null : prev.notifyUrl }), change: same ? (summary && summary !== prev.change.summary ? { ...prev.change, summary } : prev.change) : { job: proposed, by, at: new Date().toISOString(), ...(summary ? { summary } : {}), ...from } };
  }
  // A job that was never approved has no approved definition to keep: it waits whole, and is written over.
  job.approved = changed ? autoApproved(by, kind, job, ownerRun, ownerClean) || job.alwaysApprove : false;
  if (job.approved) return job;
  if (changed) Object.assign(job, { changedBy: by }, from ? { ...from, askedAt: new Date().toISOString() } : {}); // who asked for it, shown on its card
  else Object.assign(job, prev.changedBy ? { changedBy: prev.changedBy } : {}, prev.chatId ? { chatId: prev.chatId, askedAt: prev.askedAt } : prev.runId ? { runId: prev.runId, askedAt: prev.askedAt } : {});
  return job;
}

// The whole list, matched to the previous one by id (unknown ids become new jobs).
function normalizeJobs(list, prevList = [], by = 'you', from = {}) {
  if (!Array.isArray(list)) return prevList;
  if (list.length > MAX_JOBS) throw new Error(`A bot can have up to ${MAX_JOBS} jobs`);
  return list.map((j) => normalizeJob(j, prevList.find((p) => p.id === j?.id) || null, by, from));
}

// Bots saved before jobs existed had one schedule for their main assignment. A job named before the rename keeps its
// old name: renaming it would change its mention handle.
function fromOldSchedule(schedule) {
  if (!schedule || !schedule.enabled) return [];
  try { cron.parse(schedule.cron); } catch { return []; }
  return [{ id: newJobId(), name: 'Main assignment', enabled: true, kind: 'ai', cron: schedule.cron, prompt: '', script: '', aiWhen: null, timeoutSeconds: 300, assessment: '', createdBy: 'you', createdAt: new Date().toISOString(), approved: true }];
}

// The seed of a job that runs around its time (lib/cron.js "A loose time"): its id, so that its minutes are its own
// and the same after a restart. null for a job that runs on its time.
const aroundOf = (job) => (job.around && !job.at && job.id ? job.id : null);

// Whether a job's time is this minute (cron.due: once on a day the clock moves). A one-time job's cron comes round
// every year, so its year counts too.
function dueAt(job, now) {
  return cron.due(job.cron, now, aroundOf(job)) && (!job.at || new Date(job.at).getFullYear() === now.getFullYear());
}

function nextRun(job, from = new Date()) {
  if (job.at) return new Date(job.at) > from ? new Date(job.at) : null; // one-time: only that once
  try { return cron.next(job.cron, from, aroundOf(job)); } catch { return null; }
}

// Run a script job's bash script. Resolves with its combined output (capped) and exit code.
// input: what the script reads on stdin (a call's body, ADR 026); without it stdin is closed.
// The promise has `stop()`: it ends the script as its time limit does, by killing its whole process group. Who
// stopped it is the caller's to keep (bots.js stopScript).
function runScript(job, { cwd, env, uid, gid, botdotPrincipal, input = null }) {
  let stop = () => {};
  const running = new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    let truncated = false;
    let timedOut = false;
    const child = spawn('/bin/bash', ['-c', job.script], { cwd, env, botdotPrincipal, ...(uid !== undefined ? { uid, gid } : {}), stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true });
    if (input !== null) {
      child.stdin.on('error', () => {}); // a script that does not read it all ends before it is written
      child.stdin.end(input);
    }
    const add = (chunk) => {
      if (truncated) return;
      output += chunk;
      if (output.length > MAX_OUTPUT) { output = output.slice(0, MAX_OUTPUT); truncated = true; }
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const killAll = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; killAll(); }, job.timeoutSeconds * 1000);
    stop = killAll;
    const done = (exitCode, error) => {
      clearTimeout(timer);
      resolve({ exitCode, output: output + (truncated ? '\n[output cut off]' : ''), timedOut, error: error || null, durationMs: Date.now() - started });
    };
    child.on('error', (e) => done(null, e.message));
    child.on('close', (code) => done(code));
  });
  return Object.assign(running, { stop: () => stop() });
}

// Whether a finished script should be handed to the AI.
function wantsAi(job, r) {
  const failed = r.exitCode !== 0 || r.timedOut;
  return job.aiWhen === 'always' || (job.aiWhen === 'output' && !!r.output.trim()) || (job.aiWhen === 'failed' && failed);
}

// Last result per job (quiet runs aren't kept as runs, so this is where "last checked" lives), and the job's
// row: its failed scheduled runs one after another (`row`: { failures, since, held }; bots.js noteJobRun).
function stateStore(dataDir) {
  const FILE = path.join(dataDir, 'job-state.json');
  let cache = null;
  const load = () => { if (!cache) cache = readJson(FILE, {}); return cache; };
  return {
    get: (jobId) => load()[jobId] || null,
    all: () => load(),
    // at: when it was, now unless given. The row outlives a result that says nothing of it; `row: null` ends it.
    set(jobId, value) {
      const prev = load()[jobId];
      const next = { ...value, at: value.at || new Date().toISOString() };
      if (!('row' in value) && prev?.row) next.row = prev.row;
      if (!next.row) delete next.row;
      cache[jobId] = next;
      keepJson(FILE, () => cache);
    },
    remove(jobIds) {
      const s = load();
      let changed = false;
      for (const id of jobIds) if (s[id]) { delete s[id]; changed = true; }
      if (changed) keepJson(FILE, () => s);
    },
  };
}

// ---------- a job's line ----------

// Why a job's time passed without a run: the end of its line (docs/api.md, "A job's line").
const WHY = {
  off: () => 'botdot was off.',
  asleep: () => 'the computer was asleep.',
  running: () => 'its last run was still going.',
  full: (botName, max) => `${botName} had ${max} things waiting.`,
  signedOut: () => 'Claude was signed out.',
  projectKey: () => 'The OpenAI project key was unavailable.',
  modelConnection: () => 'The model connection was unavailable.',
  limit: (name = 'Claude') => `${name}'s usage limit was reached.`,
};

// Times of the day are the owner's: the server's time zone is the one they set (setup.js).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clock = (at) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// "4 Oct" in English; another language writes the day in its own pattern (its `date` locale in the registry).
function dayWords(d, lang) {
  if (lang === 'en') return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  try { return new Intl.DateTimeFormat(i18n.info(lang).date, { day: 'numeric', month: 'short' }).format(d); } catch { return `${d.getDate()} ${MONTHS[d.getMonth()]}`; }
}
// "14:00", or with its day when that was not today: "4 Oct at 14:00".
function timeWords(at, now, lang = 'en') {
  const d = new Date(at);
  return d.toDateString() === now.toDateString() ? clock(d) : tr(lang, '{date} at {time}', { date: dayWords(d, lang), time: clock(d) });
}
// How a run ended, in a word: the end of the job's line.
function endedWord(status, lang) {
  switch (status) {
    case 'success': return tr(lang, 'done');
    case 'quiet': return tr(lang, 'nothing to report');
    case 'held': return tr(lang, 'held till morning');
    case 'error': return tr(lang, 'failed');
    case 'stopped': return tr(lang, 'stopped');
    case 'interrupted': return tr(lang, 'cut off');
    default: return status;
  }
}
// Why a job did not run (WHY, as it was kept), in `lang`: the ones that carry a name or a number are put together here.
function whyWords(why, lang) {
  const text = String(why || '');
  if (text === WHY.modelConnection()) return tr(lang, 'The model connection was unavailable.');
  const full = text.match(/^(.*) had (\d+) things waiting\.$/s);
  if (full) return tr(lang, '{bot} had {max} things waiting.', { bot: full[1], max: full[2] });
  const limit = text.match(/^(.*)'s usage limit was reached\.$/s);
  if (limit) return tr(lang, "{name}'s usage limit was reached.", { name: limit[1] });
  return i18n.said(lang, text);
}

// A job's last result as the API hands it out, from its state: with `text`, the whole line for under the job, and
// `failures` and `since` while its last run failed in a row. problem: what went wrong, in plain words (bots.js jobLast).
// lang: the language of the line (the apps draw it in the owner's; the Chief and the bots read English).
function lastOf(state, { now = new Date(), problem = '', lang = 'en' } = {}) {
  if (!state) return null;
  const { row, why, ...last } = state;
  const sameDay = new Date(last.at).toDateString() === now.toDateString();
  const time = timeWords(last.at, now, lang);
  if (last.status === 'missed') {
    return { ...last, text: sameDay ? tr(lang, 'Did not run at {time}: {why}', { time, why: whyWords(why, lang) }) : tr(lang, 'Did not run on {time}: {why}', { time, why: whyWords(why, lang) }) };
  }
  const failures = last.status === 'error' ? row?.failures || 0 : 0;
  if (failures) Object.assign(last, { failures, since: row.since });
  const what = endedWord(last.status, lang);
  const vars = { time, what };
  let line;
  if (failures > 1) {
    vars.since = timeWords(row.since, now, lang);
    line = sameDay
      ? i18n.trn(lang, failures, 'Last run at {time}: {what}, {n} time in a row since {since}.', 'Last run at {time}: {what}, {n} times in a row since {since}.', vars)
      : i18n.trn(lang, failures, 'Last run on {time}: {what}, {n} time in a row since {since}.', 'Last run on {time}: {what}, {n} times in a row since {since}.', vars);
  } else {
    line = sameDay ? tr(lang, 'Last run at {time}: {what}.', vars) : tr(lang, 'Last run on {time}: {what}.', vars);
  }
  last.text = `${line}${last.status === 'error' && problem ? ` ${problem}` : ''}`;
  return last;
}

// The latest minute after `after` and before `before` at which a repeating job was due, or null: the time it
// missed while botdot was off. Looked for backwards from `before`, minute by minute, a few weeks at most; a
// rarer job's first missed time stands for it.
function lastDueBetween(job, after, before) {
  if (aroundOf(job)) { try { return cron.lastAround(job.cron, after, before, aroundOf(job)); } catch { return null; } }
  let first;
  try { first = cron.next(job.cron, after); } catch { return null; }
  const end = cron.minuteOf(before);
  if (!first || first >= end) return null;
  for (let t = end.getTime() - 60_000, n = 0; t > first.getTime() && n < 50_000; t -= 60_000, n++) {
    const d = new Date(t);
    if (cron.due(job.cron, d)) return d;
  }
  return first;
}

// When a job runs, in the server's words, as every app shows them: its schedule's words, with ", and when called"
// for a job that takes calls (ADR 026), or "When called" when its schedule never comes round.
// lang: the owner's language for what an app draws (ADR 108); the Chief and the bots read English.
function whenWords(job, lang = 'en') {
  const words = scheduleWords(job, lang);
  if (!job.call) return words;
  return !job.folder && cronWords.describe(job.cron) === cronWords.NEVER ? tr(lang, 'When called') : tr(lang, '{when}, and when called', { when: words });
}
// A job's schedule alone in words: for a job that starts on a file (ADR 302), the folder and the names, in the
// reader's language ("When a file arrives in invoices/"). The Chief and the bots read English.
function scheduleWords(job, lang = 'en') {
  if (!job.folder) return cronWords.describe(job.cron, lang, { around: !!job.around && !job.at });
  const folder = `${job.folder}/`;
  if (job.root === 'computer') return job.names ? tr(lang, 'When a file named {names} arrives in {folder} on the computer', { names: job.names, folder }) : tr(lang, 'When a file arrives in {folder} on the computer', { folder });
  return job.names ? tr(lang, 'When a file named {names} arrives in {folder}', { names: job.names, folder }) : tr(lang, 'When a file arrives in {folder}', { folder });
}

module.exports = { dayWords, aroundOf, projectIdOf, folderOf, rootOf, namesOf, NEVER_CRON, scheduleWords, loginsOf, ONCE_DAYS, whenWords, withoutCall, callModeOf, CALL_MODES, notifyLocal, parseAt, definitionOf, KINDS, AI_WHEN, MAX_JOBS, JOB_GUIDE, normalizeJob, normalizeJobs, fromOldSchedule, nextRun, dueAt, runScript, wantsAi, stateStore, autoApproved, WHY, lastOf, lastDueBetween };
