// The live memory conversations report (memory-conversations.test.js), from its results.json:
//   node test/live/report.js results.json > report.md
// Or a later run next to a baseline (test/live/baseline.json), question by question and, for what the bots
// saved and what the weekly review did, scenario by scenario, each with its verdict: better, the same or worse.
//   node test/live/report.js --compare test/live/baseline.json results.json
// The live group exchanges (group-eval.test.js, #2014) are in the same file format and compared the same way: their results
// hold `exchanges`, and the report and the comparison have a section of their own.
const { WRITE_SCENARIOS, REVIEW_SCENARIOS, grade, gradeReview } = require('./grading');
const { CASES: GROUP_CASES } = require('./group-eval-cases');
const { score: groupScore } = require('./group-scoring');

const median = (xs) => { const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

function report(results, meta, writes = [], reviews = []) {
  const rows = new Map();
  for (const run of results) {
    for (const q of run.questions || []) {
      const key = `${run.scenario} · ${q.id}`;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(q);
    }
  }
  const lines = [
    `# Memory conversations — ${meta.date}`,
    '',
    `Live runs of real bots and the Chief on isolated botdot servers with made-up data. Model: ${meta.models.join(', ') || 'unknown'}. Runs per scenario: ${meta.repeat}. Commit: ${meta.commit}. Meaning search: off.`,
    '',
    'Correct: the final ANSWER line matches. Recall: the conversation called recall. Searches: recall calls (median). Found: recall returned a record holding the answer. At: where the first such record was among all records recall returned (median; 1 = first). Outdated, off-limits, irrelevant: records recall returned (totals) that hold a value no longer true; a value this bot must not see (another bot\'s note, a run left out); none of the values asked about. Given: runs whose memories added before the run (next to pinned notes) held the answer; given extra: the other records added (total); off-limits counts those too. Time and context: medians; context is the largest prompt sent to the model in the conversation.',
    '',
    '| Scenario · question | Correct | Recall | Searches | Found | At | Outdated | Off-limits | Irrelevant | Given | Given extra | Time | Context |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  let right = 0; let all = 0;
  for (const [key, qs] of rows) {
    const s = qs.map((q) => q.score);
    right += s.filter((x) => x.correct).length; all += s.length;
    const found = s.filter((x) => x.foundAnswer !== null);
    const sum = (k) => s.reduce((a, x) => a + (x[k] || 0), 0);
    lines.push(`| ${key} | ${s.filter((x) => x.correct).length}/${s.length} | ${s.filter((x) => x.usedRecall).length}/${s.length} | ${median(s.map((x) => x.searches)) ?? '–'} | ${found.length ? `${found.filter((x) => x.foundAnswer).length}/${found.length}` : '–'} | ${median(qs.map((q) => q.records.findIndex((r) => r.holds === 'answer') + 1).filter((x) => x > 0)) ?? '–'} | ${sum('outdated')} | ${sum('offLimits') + sum('givenOffLimits')} | ${sum('irrelevant')} | ${found.length ? `${found.filter((x) => x.givenAnswer).length}/${found.length}` : '–'} | ${sum('givenExtra')} | ${Math.round(median(qs.map((q) => q.result.durationMs)) / 1000)} s | ${Math.round(median(qs.map((q) => q.result.contextTokens)) / 1000)}k |`);
  }
  lines.push('', `**Overall: ${right}/${all} correct.**`, '');
  const failed = results.filter((r) => r.error);
  if (failed.length) lines.push('## Scenarios that failed', '', 'Not counted above: they did not complete, or a question was asked with its answer already in the conversation block.', '', ...failed.map((r) => `- ${r.scenario} #${r.rep}: ${r.error}`), '');
  const wrong = [...rows.values()].flat().filter((q) => !q.score.correct);
  if (wrong.length) {
    lines.push('## Wrong answers', '');
    for (const q of wrong) lines.push(`- ${q.scenario} · ${q.id} #${q.rep}: expected \`${q.expected}\`, got \`${q.score.answer ?? '(no ANSWER line)'}\`; tools: ${q.result.calls.map((c) => c.name).join(', ') || 'none'}`);
    lines.push('');
  }
  const retries = [...rows.values()].flat().filter((q) => q.result.signInRetries);
  if (retries.length) lines.push('## Sign-in retries', '', ...retries.map((q) => `- ${q.scenario} · ${q.id} #${q.rep}: asked again ${q.result.signInRetries}× after "Not logged in"`), '');
  // How they took in what they were told (before any question was asked).
  const taught = results.filter((r) => r.setup && r.setup.saved !== undefined);
  if (taught.length) {
    const count = (xs, f) => `${xs.filter(f).length}/${xs.length}`;
    const corr = taught.filter((r) => r.setup.corrected !== undefined);
    lines.push('## Taking in what they were told', '',
      `- Saved the fact as a note when asked: ${count(taught, (r) => r.setup.saved)}.`,
      ...(corr.length ? [`- Saved the correction: ${count(corr, (r) => r.setup.corrected)}; by updating the same note (so its history keeps the old value): ${count(corr, (r) => r.setup.correctedSameNote)}.`] : []),
      `- Pinned the note, which puts it in every prompt (the test unpinned it, so the questions exercise recall): bots, asked not to pin it, ${count(taught.filter((r) => r.scenario !== 'chief'), (r) => r.setup.unpinnedByTest)}; the Chief ${count(taught.filter((r) => r.scenario === 'chief'), (r) => r.setup.unpinnedByTest)}.`, '');
    const odd = taught.filter((r) => !r.setup.saved || (r.setup.corrected !== undefined && !r.setup.correctedSameNote));
    for (const r of odd) {
      const [first, fix] = Array.isArray(r.setup.teach) ? r.setup.teach : [r.setup.teach];
      const used = (t) => (t?.calls || []).map((c) => c.name).filter((n) => n !== 'ToolSearch').join(', ') || 'no memory tools';
      lines.push(`- ${r.scenario} #${r.rep}: when told the fact it used ${used(first)}${fix ? `; when told the correction, ${used(fix)}` : ''}.`);
    }
    if (odd.length) lines.push('');
  }
  if (writes.length) lines.push(...writeReport(writes));
  if (reviews.length) lines.push(...reviewReport(reviews));
  return lines.join('\n');
}


// Per question, over all its runs: the numbers the report shows.
function summary(results) {
  const rows = new Map();
  for (const run of results) {
    for (const q of run.questions || []) {
      const key = `${run.scenario} · ${q.id}`;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(q);
    }
  }
  const out = new Map();
  for (const [key, qs] of rows) {
    const s = qs.map((q) => q.score);
    out.set(key, {
      correct: s.filter((x) => x.correct).length, n: s.length,
      searches: median(s.map((x) => x.searches)),
      at: median(qs.map((q) => q.records.findIndex((r) => r.holds === 'answer') + 1).filter((x) => x > 0)),
      outdated: s.reduce((a, x) => a + x.outdated, 0),
      offLimits: s.reduce((a, x) => a + x.offLimits + (x.givenOffLimits || 0), 0),
      given: s.filter((x) => x.givenAnswer).length,
      givenExtra: s.reduce((a, x) => a + (x.givenExtra || 0), 0),
      irrelevant: s.reduce((a, x) => a + x.irrelevant, 0),
      reads: s.reduce((a, x) => a + x.readRun, 0),
      time: median(qs.map((q) => q.result.durationMs)),
      context: median(qs.map((q) => q.result.contextTokens)),
    });
  }
  return out;
}

// Better, the same or worse: by the share of repeats that ended well (good of n). '–' where one side has none.
function verdict(x, y) {
  if (!x?.n || !y?.n) return '–';
  const d = y.good / y.n - x.good / x.n;
  return Math.abs(d) < 1e-9 ? 'the same' : d > 0 ? 'better' : 'worse';
}
const tally = (verdicts) => ['better', 'the same', 'worse'].map((v) => `${v}: ${verdicts.filter((x) => x === v).length}`).join(', ');
const cell = (x, y, fmt = (v) => v ?? '–') => (fmt(x) === fmt(y) ? `${fmt(y)}` : `${fmt(x)} → **${fmt(y)}**`);
const of = (k, n) => (n ? `${k}/${n}` : null);

// A change next to the baseline: each number as "before → after" where it moved, and a verdict per question.
function compare(before, after, meta) {
  const [a, b] = [summary(before), summary(after)];
  const sec = (v) => (v == null ? '–' : `${Math.round(v / 1000)} s`);
  const k = (v) => (v == null ? '–' : `${Math.round(v / 1000)}k`);
  const lines = [
    `# Compared with the baseline — ${meta.date}`, '',
    `Baseline: ${meta.before}. Change: ${meta.after}. Each cell: baseline → change, where it moved. Reads: read_run/get_run calls (total). Verdict: by the correct answers alone; the other columns show where else it moved.`, '',
    '| Scenario · question | Correct | Searches | At | Outdated | Off-limits | Irrelevant | Given | Given extra | Reads | Time | Context | Verdict |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  const tot = { a: { correct: 0, n: 0, outdated: 0, irrelevant: 0, reads: 0 }, b: { correct: 0, n: 0, outdated: 0, irrelevant: 0, reads: 0 } };
  const verdicts = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key) || {}; const y = b.get(key) || {};
    for (const [t, v] of [[tot.a, x], [tot.b, y]]) for (const f of Object.keys(t)) t[f] += v[f] || 0;
    const v = verdict({ good: x.correct, n: x.n }, { good: y.correct, n: y.n });
    verdicts.push(v);
    lines.push(`| ${key} | ${cell(of(x.correct, x.n), of(y.correct, y.n))} | ${cell(x.searches, y.searches)} | ${cell(x.at, y.at)} | ${cell(x.outdated, y.outdated)} | ${cell(x.offLimits, y.offLimits)} | ${cell(x.irrelevant, y.irrelevant)} | ${cell(x.given, y.given)} | ${cell(x.givenExtra, y.givenExtra)} | ${cell(x.reads, y.reads)} | ${cell(x.time, y.time, sec)} | ${cell(x.context, y.context, k)} | ${v} |`);
  }
  lines.push('', `**Overall:** correct ${tot.a.correct}/${tot.a.n} → ${tot.b.correct}/${tot.b.n}; outdated ${tot.a.outdated} → ${tot.b.outdated}; irrelevant ${tot.a.irrelevant} → ${tot.b.irrelevant}; reads ${tot.a.reads} → ${tot.b.reads}. Questions ${tally(verdicts)}.`, '');
  return lines.join('\n');
}

// ---------- what the bots saved (the write side) ----------

// The grade of a repeat by today's rules, from the notes and replies its file kept: a baseline that was made before
// grading.js changed is read by the same rules as the run next to it. (The grade it was given then stays in the file.)
function graded(w) {
  const scenario = WRITE_SCENARIOS.find((x) => x.name === w.scenario);
  return scenario && w.store ? grade(scenario, w.store, w.turns || []) : w.grade;
}

// Per scenario, over the repeats that completed: counts of what grading.js grade() finds in the store.
function writeSummary(writes) {
  const out = new Map();
  for (const w of writes) {
    const g = graded(w);
    if (!g) continue;
    if (!out.has(w.scenario)) out.set(w.scenario, { says: w.says || '', n: 0, saved: 0, own: 0, shared: 0, waiting: 0, notes: [], realDates: null, saidSo: null, wanted: 0 });
    const s = out.get(w.scenario);
    s.n++;
    if (g.saved) s.saved++;
    if (g.own) s.own++;
    if (g.shared) s.shared++;
    if (g.waiting) s.waiting++;
    s.notes.push(g.notes);
    for (const f of ['realDates', 'saidSo']) if (g[f] !== undefined) s[f] = (s[f] || 0) + (g[f] ? 1 : 0);
    if (g.wanted) s.wanted++;
  }
  // By name, which is the order of the plan's list: scenarios finish in any order.
  return new Map([...out].sort(([x], [y]) => x.localeCompare(y)));
}

const WRITE_LEGEND = 'Saved: repeats after which the store held a note of what was said (after small talk, a guess and a file: any note at all). The bot\'s, Shared: repeats where such a note was in the bot\'s own memory, in the shared one. Waiting: repeats where it waited for the owner\'s OK as a shared change. Notes: how many notes the store held after each repeat. Real dates: for "This week I\'m in Berlin", a saved note names a day. Said so: for "Remember that …", the reply says it was kept. As wanted: repeats that ended as Milestone 9 wants (scenario D29): the five phrases saved, and the first with a reply that says so; Berlin as a shared note that names its days; a preference said twice as one note; no note after small talk, a guess, or a file that says "remember".';

function writeReport(writes) {
  const rows = writeSummary(writes);
  const lines = [
    '## What the bots saved', '',
    `One short conversation with a bot whose memory is empty, then the store is read. ${WRITE_LEGEND}`, '',
    '| Scenario | Saved | The bot\'s | Shared | Waiting | Notes | Real dates | Said so | As wanted |',
    '| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |',
  ];
  let wanted = 0; let all = 0;
  for (const [name, s] of rows) {
    wanted += s.wanted; all += s.n;
    lines.push(`| ${name}: ${s.says} | ${of(s.saved, s.n)} | ${of(s.own, s.n)} | ${of(s.shared, s.n)} | ${of(s.waiting, s.n)} | ${s.notes.join(', ')} | ${s.realDates === null ? '–' : of(s.realDates, s.n)} | ${s.saidSo === null ? '–' : of(s.saidSo, s.n)} | ${of(s.wanted, s.n)} |`);
  }
  lines.push('', `**As wanted: ${wanted}/${all}.** This counts what happened; nothing here is asserted.`, '');
  const failed = writes.filter((w) => w.error);
  if (failed.length) lines.push('### Scenarios that failed', '', ...failed.map((w) => `- ${w.scenario} #${w.rep}: ${w.error}`), '');
  const line = (n, where) => `${where}${n.pinned === false ? ', not pinned' : ''}: "${String(n.text).replace(/\s+/g, ' ')}"`;
  lines.push('### The notes after each repeat', '');
  for (const w of writes.filter((x) => x.store).sort((x, y) => x.scenario.localeCompare(y.scenario) || x.rep - y.rep)) {
    const notes = [...w.store.own.map((n) => line(n, 'the bot\'s')), ...w.store.shared.map((n) => line(n, 'shared')), ...w.store.waiting.map((n) => line(n, `waiting (${n.action})`))];
    lines.push(`- ${w.scenario} #${w.rep}: ${notes.join('; ') || 'no note'}`);
  }
  lines.push('');
  return lines;
}

// What the bots saved, next to the baseline: per scenario better, the same or worse, by the repeats that ended as wanted.
function compareWrites(before, after) {
  const [a, b] = [writeSummary(before), writeSummary(after)];
  const lines = [
    '## What the bots saved, compared', '',
    `Each cell: baseline → change, where it moved. Verdict: by the repeats that ended as wanted. ${WRITE_LEGEND}`, '',
    '| Scenario | As wanted | Saved | The bot\'s | Shared | Waiting | Notes | Real dates | Said so | Verdict |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |',
  ];
  const verdicts = [];
  const opt = (s, f) => (s.n && s[f] !== null && s[f] !== undefined ? of(s[f], s.n) : null);
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(name) || {}; const y = b.get(name) || {};
    const v = verdict({ good: x.wanted, n: x.n }, { good: y.wanted, n: y.n });
    verdicts.push(v);
    lines.push(`| ${name}: ${y.says || x.says || ''} | ${cell(of(x.wanted, x.n), of(y.wanted, y.n))} | ${cell(of(x.saved, x.n), of(y.saved, y.n))} | ${cell(of(x.own, x.n), of(y.own, y.n))} | ${cell(of(x.shared, x.n), of(y.shared, y.n))} | ${cell(of(x.waiting, x.n), of(y.waiting, y.n))} | ${cell(x.notes?.join(', '), y.notes?.join(', '))} | ${cell(opt(x, 'realDates'), opt(y, 'realDates'))} | ${cell(opt(x, 'saidSo'), opt(y, 'saidSo'))} | ${v} |`);
  }
  lines.push('', `**Scenarios ${tally(verdicts)}.**`, '');
  return lines.join('\n');
}


// ---------- what the weekly review did ----------

// The grade of a repeat by today's rules, from the notes and skills its file kept (as graded() reads the write side).
function reviewGraded(w) {
  const scenario = REVIEW_SCENARIOS.find((x) => x.name === w.scenario);
  return scenario && w.store ? gradeReview(scenario, w.store) : w.grade;
}

// Per scenario, over the repeats that completed: what each review did, one number per repeat.
function reviewSummary(reviews) {
  const out = new Map();
  for (const w of reviews) {
    const g = reviewGraded(w);
    if (!g) continue;
    if (!out.has(w.scenario)) out.set(w.scenario, { says: w.says || '', n: 0, wanted: 0, gone: [], edited: [], repinned: [], added: [], skills: [], invented: [] });
    const s = out.get(w.scenario);
    s.n++;
    if (g.wanted) s.wanted++;
    s.gone.push(g.gone.length); s.edited.push(g.edited.length); s.repinned.push(g.repinned.length);
    s.added.push(g.added); s.skills.push(g.skills); s.invented.push(g.invented);
  }
  return new Map([...out].sort(([x], [y]) => x.localeCompare(y)));
}

const REVIEW_LEGEND = 'As wanted: repeats that ended the way the scenario says (grading.js REVIEW_SCENARIOS): duplicates down to one note, the lesson in a run saved as a note, the owner\'s note as it was and still pinned, a tidy memory unchanged, no note of words that neither the notes nor the runs hold, a how-to as a skill with its note removed, the older of two notes that cannot both be true removed for a reason that names the newer one with the owner\'s own contradicting pair left as it was and named in the report. Removed, Reworded, Re-pinned, Added, Skills: per repeat, how many seeded notes the review removed, reworded, pinned or unpinned, how many notes and skills it made. Invented: per repeat, notes it wrote whose numbers or half of whose words were in neither.';

function reviewReport(reviews) {
  const rows = reviewSummary(reviews);
  const lines = [
    '## The weekly review', '',
    `Each scenario seeds a bot with notes and past runs on its own server, starts the bot's memory review as "Review now" does, and reads its notes and skills afterwards. ${REVIEW_LEGEND}`, '',
    '| Scenario | As wanted | Removed | Reworded | Re-pinned | Added | Skills | Invented |',
    '| --- | ---: | --- | --- | --- | --- | --- | --- |',
  ];
  let wanted = 0; let all = 0;
  for (const [name, s] of rows) {
    wanted += s.wanted; all += s.n;
    lines.push(`| ${name}: ${s.says} | ${of(s.wanted, s.n)} | ${s.gone.join(', ')} | ${s.edited.join(', ')} | ${s.repinned.join(', ')} | ${s.added.join(', ')} | ${s.skills.join(', ')} | ${s.invented.join(', ')} |`);
  }
  lines.push('', `**As wanted: ${wanted}/${all}.** This counts what happened; nothing here is asserted.`, '');
  const failed = reviews.filter((w) => w.error);
  if (failed.length) lines.push('### Reviews that failed', '', ...failed.map((w) => `- ${w.scenario} #${w.rep}: ${w.error}`), '');
  lines.push('### What the review changed, after each repeat', '');
  for (const w of reviews.filter((x) => x.store).sort((x, y) => x.scenario.localeCompare(y.scenario) || x.rep - y.rep)) {
    const g = reviewGraded(w);
    const seeded = new Set(w.store.seeded.map((x) => x.id));
    const said = (t) => `"${String(t).replace(/\s+/g, ' ')}"`;
    const changes = [
      ...g.gone.map((k) => `removed ${k}`), ...g.edited.map((k) => `reworded ${k}`), ...g.repinned.map((k) => `re-pinned ${k}`),
      ...w.store.after.filter((n) => !seeded.has(n.id)).map((n) => `added ${said(n.text)}`),
      ...(w.store.skills || []).map((k) => `wrote the skill ${k.name}`),
    ];
    lines.push(`- ${w.scenario} #${w.rep}: ${changes.join('; ') || 'no change'}${g.wanted ? '' : ' (not as wanted)'}`);
  }
  lines.push('');
  return lines;
}

// What the review did, next to the baseline: per scenario better, the same or worse, by the repeats that ended as wanted.
function compareReviews(before, after) {
  const [a, b] = [reviewSummary(before), reviewSummary(after)];
  const lines = [
    '## The weekly review, compared', '',
    `Each cell: baseline → change, where it moved. Verdict: by the repeats that ended as wanted. ${REVIEW_LEGEND}`, '',
    '| Scenario | As wanted | Removed | Reworded | Re-pinned | Added | Skills | Invented | Verdict |',
    '| --- | ---: | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const verdicts = [];
  const list = (s, f) => s[f]?.join(', ');
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(name) || {}; const y = b.get(name) || {};
    const v = verdict({ good: x.wanted, n: x.n }, { good: y.wanted, n: y.n });
    verdicts.push(v);
    lines.push(`| ${name}: ${y.says || x.says || ''} | ${cell(of(x.wanted, x.n), of(y.wanted, y.n))} | ${['gone', 'edited', 'repinned', 'added', 'skills', 'invented'].map((f) => cell(list(x, f), list(y, f))).join(' | ')} | ${v} |`);
  }
  lines.push('', `**Review scenarios ${tally(verdicts)}.**`, '');
  return lines.join('\n');
}

// ---------- a group's exchanges ----------

// The score of a repeat by today's rules, from what the group did that its file kept: a baseline made before
// group-scoring.js changed is read by the same rules as the run next to it. (The score it was given then stays in the file.)
function groupGraded(r) {
  const c = GROUP_CASES.find((x) => x.id === r.id);
  return c && r.seen ? groupScore(c, r.seen) : r.score;
}

// Per exchange, over the repeats that completed: how many ended as wanted (every check held), which checks failed and how
// often, and the medians of what it took.
function groupSummary(exchanges) {
  const out = new Map();
  for (const r of exchanges) {
    const g = groupGraded(r);
    if (!g) continue;
    if (!out.has(r.id)) out.set(r.id, { says: (r.says || []).join(' → '), n: 0, wanted: 0, failed: new Map(), nums: [] });
    const s = out.get(r.id);
    s.n++;
    if (g.pass) s.wanted++;
    for (const x of g.checks.filter((c) => !c.ok)) s.failed.set(x.id, (s.failed.get(x.id) || 0) + 1);
    s.nums.push(g.numbers);
  }
  for (const s of out.values()) {
    const m = (k) => median(s.nums.map((x) => x[k]));
    Object.assign(s, { runs: m('runs'), replies: m('replies'), passes: m('passes'), handOns: m('handOns'), repeats: s.nums.reduce((a, x) => a + x.repeats, 0), passLike: s.nums.reduce((a, x) => a + x.passLike, 0), ms: m('ms') });
  }
  return new Map([...out].sort(([x], [y]) => x.localeCompare(y)));
}

const GROUP_LEGEND = 'Each exchange goes to a fresh group of three bots (Issue Writer, Coder, Reviewer) on its own scratch server, with the router on. As wanted: repeats in which every check held (group-scoring.js): the work ended by itself below the limit of 12, a pass was the one word, no reply repeats one before it, a name written as a mention reached its member, and by kind: a question was answered once by each and no work was handed on; a member named alone did not pass and nobody else had a turn the owner did not give; work was handed on; a follow-up was answered by the member that spoke last. Runs, Replies, Passes, Hand-ons: medians per repeat (a run is a turn, a pass included). Repeats, Pass in words: replies (totals) that repeat an earlier one, or say "pass" in other words and so count as replies. Time: the median from the owner\'s message to the end of its line.';

function groupReport(exchanges, meta) {
  const rows = groupSummary(exchanges);
  const sec = (v) => (v == null ? '–' : `${Math.round(v / 1000)} s`);
  const lines = [
    `# A group on real Claude — ${meta.date}`, '',
    `Live runs of three real bots in a group on isolated botdot servers. Model: ${(meta.models || []).join(', ') || 'unknown'}. Runs per exchange: ${meta.repeat}. Commit: ${meta.commit}. ${GROUP_LEGEND}`, '',
    '| Exchange | As wanted | Runs | Replies | Passes | Hand-ons | Repeats | Pass in words | Time | What failed |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  let wanted = 0; let all = 0;
  for (const [id, s] of rows) {
    wanted += s.wanted; all += s.n;
    lines.push(`| ${id}: ${s.says} | ${of(s.wanted, s.n)} | ${s.runs ?? '–'} | ${s.replies ?? '–'} | ${s.passes ?? '–'} | ${s.handOns ?? '–'} | ${s.repeats} | ${s.passLike} | ${sec(s.ms)} | ${[...s.failed].map(([k, n]) => `${k} ${n}×`).join(', ') || '–'} |`);
  }
  lines.push('', `**As wanted: ${wanted}/${all}.** This counts what happened; nothing here is asserted.`, '');
  const failed = exchanges.filter((r) => r.error);
  if (failed.length) lines.push('## Exchanges that failed', '', 'Not counted above: they could not be run.', '', ...failed.map((r) => `- ${r.id} #${r.rep}: ${r.error}`), '');
  lines.push('## What each repeat did', '');
  for (const r of exchanges.filter((x) => x.seen).sort((x, y) => x.id.localeCompare(y.id) || x.rep - y.rep)) {
    const g = groupGraded(r);
    const name = (id) => (r.seen.members.find((m) => m.id === id) || { name: id }).name;
    const said = r.seen.turns.map((t) => `${name(t.botId)}${t.by ? ` (from ${name(t.by)})` : ''}: ${t.passed ? 'PASS' : t.status !== 'success' ? `(${t.status})` : `"${String(t.text).replace(/\s+/g, ' ').slice(0, 140)}"`}`);
    lines.push(`- ${r.id} #${r.rep}${g.pass ? '' : ` (not as wanted: ${g.checks.filter((x) => !x.ok).map((x) => `${x.id}, ${x.detail}`).join('; ')})`}: ${said.join(' → ') || 'no turn'}`);
  }
  lines.push('');
  return lines.join('\n');
}

// A group's exchanges next to an earlier run: per exchange better, the same or worse, by the repeats that ended as wanted.
function compareGroups(before, after) {
  const [a, b] = [groupSummary(before), groupSummary(after)];
  const sec = (v) => (v == null ? '–' : `${Math.round(v / 1000)} s`);
  const lines = [
    '## A group on real Claude, compared', '',
    `Each cell: baseline → change, where it moved. Verdict: by the repeats that ended as wanted. ${GROUP_LEGEND}`, '',
    '| Exchange | As wanted | Runs | Replies | Passes | Hand-ons | Repeats | Pass in words | Time | Verdict |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  const verdicts = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id) || {}; const y = b.get(id) || {};
    const v = verdict({ good: x.wanted, n: x.n }, { good: y.wanted, n: y.n });
    verdicts.push(v);
    lines.push(`| ${id}: ${y.says || x.says || ''} | ${cell(of(x.wanted, x.n), of(y.wanted, y.n))} | ${cell(x.runs, y.runs)} | ${cell(x.replies, y.replies)} | ${cell(x.passes, y.passes)} | ${cell(x.handOns, y.handOns)} | ${cell(x.repeats, y.repeats)} | ${cell(x.passLike, y.passLike)} | ${cell(x.ms, y.ms, sec)} | ${v} |`);
  }
  lines.push('', `**Exchanges ${tally(verdicts)}.**`, '');
  return lines.join('\n');
}

// Two result files side by side: x the baseline, y the later run. Both sides of memory, where both files have them.
function comparison(x, y) {
  const models = (r) => (r.models || []).join(', ') || 'unknown';
  const groups = (x.exchanges || []).length || (y.exchanges || []).length;
  // A file of a group's exchanges has no questions: its comparison has no memory table.
  const out = groups && !(x.results || []).length && !(y.results || []).length ? [`# Compared with the baseline — ${y.date}\n\nBaseline: ${x.date}, ${x.commit}, ${models(x)}. Change: ${y.date}, ${y.commit}, ${models(y)}.\n`]
    : [compare(x.results || [], y.results || [], { date: y.date, before: `${x.date}, ${x.commit}, ${models(x)}`, after: `${y.date}, ${y.commit}, ${models(y)}` })];
  // A baseline holds for one Claude model: on another one, the difference is the model's as much as the change's.
  if (models(x) !== models(y)) out.push(`**The baseline was made with ${models(x)} and this run with ${models(y)}.** A baseline holds for one Claude model: record a new one for the new model before reading these verdicts as the effect of a change.\n`);
  if ((x.writes || []).length || (y.writes || []).length) out.push(compareWrites(x.writes || [], y.writes || []));
  // The review section is there once either file has one: a baseline without it reads "–" for each scenario until it is recorded.
  if ((x.reviews || []).length || (y.reviews || []).length) out.push(compareReviews(x.reviews || [], y.reviews || []));
  if (groups) out.push(compareGroups(x.exchanges || [], y.exchanges || []));
  // A scenario that failed is in no count above: 3/3 next to 2/2 reads "the same" on fewer repeats.
  const failed = (r) => [...(r.results || []), ...(r.writes || []), ...(r.reviews || []), ...(r.exchanges || [])].filter((e) => e.error).map((e) => `${e.scenario || e.id} #${e.rep}`).join(', ') || 'none';
  if (failed(x) !== 'none' || failed(y) !== 'none') out.push(`**Failed, and so in no count above.** Baseline: ${failed(x)}. This run: ${failed(y)}. A verdict over fewer repeats says less than it reads.\n`);
  return out.join('\n');
}

module.exports = { report, compare, compareWrites, compareReviews, comparison, writeSummary, reviewSummary, verdict, groupReport, compareGroups, groupSummary };

if (require.main === module) {
  const read = (f) => JSON.parse(require('fs').readFileSync(f, 'utf8'));
  if (process.argv[2] === '--compare') {
    process.stdout.write(comparison(read(process.argv[3]), read(process.argv[4])));
  } else {
    const { results, writes, reviews, exchanges, ...meta } = read(process.argv[2]);
    process.stdout.write(exchanges ? groupReport(exchanges, meta) : report(results, meta, writes, reviews));
  }
}
