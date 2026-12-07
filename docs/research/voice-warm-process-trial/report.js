#!/usr/bin/env node
'use strict';
// Reads the JSON of trial.js runs and prints their cases as Markdown tables: the figures of the findings.
//   node report.js results/*-main.json results/*-pause5m.json
const fs = require('fs');
const L = require('./lib');

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node report.js <trial.js results.json>...'); process.exit(2); }
const cases = files.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).cases);
const counted = (r) => r.turns.filter((t) => !t.error && t.phases && (r.spec.mode === 'warm' || r.spec.mode === 'resume' ? t.n > 0 : true));
const cell = (xs) => `${L.fmt(L.median(xs))} / ${L.fmt(L.p90(xs))}`;
const rows = (cols, pick) => cases.map((r) => { const ts = counted(r); return `| ${[r.spec.id, ts.length, ...cols.map((c) => cell(ts.map((t) => pick(t, c))))].join(' | ')} |`; });
const head = (cols) => [`| case | n | ${cols.join(' | ')} |`, `| --- | ---: | ${cols.map(() => '---:').join(' | ')} |`];
const phase = (t, c) => t.phases[c];

console.log('Median / 90th percentile, ms since the message (a fresh process: since it was started):\n');
const A = ['init', 'firstToken', 'firstText', 'firstSentence', 'answerText', 'answerSentence', 'result'];
console.log([...head(A), ...rows(A, phase)].join('\n'));

console.log('\nThe first turn of each warm process (includes starting it), and the first message to a process started beforehand (`prestarted`):\n');
const first = cases.flatMap((r) => r.turns.filter((t) => (t.cold || t.prestarted) && t.phases).map((t) => `| ${r.spec.id} | ${t.n} | ${['init', 'firstText', 'answerText', 'result'].map((c) => L.fmt(t.phases[c])).join(' | ')} |`));
console.log(['| case | turn | init | first text | answer text | result |', '| --- | ---: | ---: | ---: | ---: | ---: |', ...first].join('\n'));

console.log('\nTokens written to the prompt cache per turn (median), and the model that answered:\n');
console.log(['| case | cache written | cache read | model |', '| --- | ---: | ---: | --- |', ...cases.map((r) => { const ts = counted(r); return `| ${r.spec.id} | ${L.median(ts.map((t) => t.usage?.cacheWrite))} | ${L.median(ts.map((t) => t.usage?.cacheRead))} | ${[...new Set(r.turns.map((t) => t.model).filter(Boolean))].join(', ')} |`; })].join('\n'));

console.log('\nTurns whose prompt was not in the cache (more than 15,000 tokens written):\n');
for (const r of cases) for (const t of r.turns) if ((t.usage?.cacheWrite || 0) > 15_000) console.log(`- ${r.spec.id} turn ${t.n}: wrote ${t.usage.cacheWrite} tokens, first text ${L.fmt(t.phases.firstText)}, result ${L.fmt(t.phases.result)}`);
