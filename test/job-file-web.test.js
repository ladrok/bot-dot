// A job that starts when a new file arrives (ADR 302), on the web page: the card says the folder in the words of the
// job's line, shows no schedule to type, and does not let the schedule preview ("Never runs") take its words; a run it
// started says so in the chat. The page's own code cut out of public/, as test/job-line-web.test.js does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cut, read } = require('./web-page');

const card = cut('function jobCardHTML(j, open = false) {', 'const readJob = ');
const wire = cut('function wireJobCard(card, bot) {', '// Save what changed');

test('web: the card of a job on a folder is marked, shows its words as the one choice of its time, and hides the schedule field', () => {
  assert.match(card, /const filed = !!j\.folder;/);
  assert.match(card, /\$\{filed \? 'data-folder="1"' : ''\}/);
  assert.match(card, /\(!adv \|\| filed\) && !preset && j\.cron \? `<option value="\$\{esc\(j\.cron\)\}" selected>\$\{esc\(j\.when \|\| j\.cron\)\}<\/option>`/, 'the words of the job, as the server says them');
  assert.match(card, /\(adv && !filed\) \|\| \(!preset && !j\.cron\)/, 'no "Another time…" selected for a job that has its words');
  assert.match(card, /<div class="job-cron \$\{preset \|\| \(\(!adv \|\| filed\) && j\.cron\) \? 'hidden' : ''\}">/, 'its never-schedule is not shown');
  assert.match(card, /const preset = !j\.around && !j\.folder && /, 'no listed time is its own');
});

test('web: the schedule preview does not take the words of a job on a folder, and a time picked or typed makes it a scheduled job', () => {
  assert.match(wire, /card\.dataset\.folder !== '1'\) \$\('\.job-when', card\)\.textContent = r\.when;/);
  assert.match(wire, /oninput = \(\) => \{ delete card\.dataset\.around; delete card\.dataset\.folder; preview\(\); \}/);
  assert.match(wire, /if \(cron\) \{ \$in\('jobCron'\)\.value = cron; delete card\.dataset\.around; delete card\.dataset\.folder; \}/);
});

test('web: a run a file started says so beside its job\'s name in the chat', () => {
  assert.match(read('bot-chat.js'), /r\.trigger === 'call' \? tr\(', called'\) : r\.trigger === 'file' \? tr\(', a file arrived'\) : ''/);
});
