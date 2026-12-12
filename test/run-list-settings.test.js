// #2273: listing 200 runs used to read settings once per row to translate even successful runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, seedRuns } = require('./helpers');

async function account(t, language) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-run-list-'));
  let srv;
  t.after(async () => { await srv?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const log = path.join(dir, 'reads');
  const data = path.join(dir, 'data');
  seedRuns({ data }, { id: 'one', name: 'One' }, [
    { status: 'error', error: 'ENOSPC: no space left on device' },
    { times: 200 },
  ]);
  const probe = path.join(__dirname, 'fixtures', 'count-settings-reads.js');
  srv = await startServer({ dir, account: language, env: { READ_LOG: log, NODE_OPTIONS: `--require="${probe}"` } });
  assert.equal((await srv.api('/settings', { method: 'PUT', body: { language } })).status, 200);
  return async (limit) => {
    fs.writeFileSync(log, '');
    const { data: rows } = await srv.api(`/runs?groups&limit=${limit}`);
    assert.equal(rows.length, limit);
    return { rows, reads: fs.statSync(log).size };
  };
}

test('run list settings reads stay bounded and failures use each account’s language', async (t) => {
  const pl = await account(t, 'pl');
  const en = await account(t, 'en');
  const one = await pl(1);
  const page = await pl(200);
  assert.ok(one.reads > 0, 'the probe recorded settings reads');
  // Allow for a background job reading settings during the request.
  assert.ok(page.reads <= one.reads + 2, `${page.reads} settings reads for 200 successes, ${one.reads} for one`);
  const [polish, english] = await Promise.all([pl(201), en(201)]);
  assert.equal(polish.rows.at(-1).problem, 'Brak miejsca na serwerze.');
  assert.equal(english.rows.at(-1).problem, 'No space left on the server.');
  assert.equal(polish.rows[0].problem, undefined);
});
