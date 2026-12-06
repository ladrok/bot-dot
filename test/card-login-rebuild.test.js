// Adding the login a card needed builds it again (#1880, ADR 126): the card says "No login for {host}", the owner adds
// the login in the project's settings (PATCH /api/company { logins }), and the card is built at once, not on the owner's
// Refresh. A card that needs a login is not read again each day while no login was added.
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, writeData, waitFor } = require('./helpers');

let srv;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_CARDS_EVERY_MS: '600000' } });
  await srv.api('/company', { method: 'POST', body: { start: 'fernhill.app' } });
  const co = (await srv.api('/company')).data.company;
  writeData(path.join(srv.data, 'company.json'), { ...co, phase: 'running', startedAt: new Date().toISOString() });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); });

const isBuild = (x) => x.args.includes('🧭 Chief of Staff · card');
const card = async (id) => (await srv.api('/company')).data.company.cards.find((c) => c.id === id);

test('adding a login rebuilds the card that needed one; removing one, or changing nothing, builds nothing', async () => {
  fs.writeFileSync(path.join(srv.out, 'card-questions.txt'), JSON.stringify({ title: 'VMs', questions: [] }));
  srv.reply('NEEDS LOGIN: pve.home.ts.net');
  const r = await srv.api('/company/cards', { method: 'POST', body: { ask: 'Proxmox VMs' } });
  const id = r.data.cards.at(-1).id;
  const failed = await waitFor(async () => { const c = await card(id); return c.state === 'failed' ? c : null; }, { what: 'the card that needs a login' });
  assert.equal(failed.needsLogin, 'pve.home.ts.net');
  assert.equal(failed.transient, undefined);
  const builds = () => srv.runs().filter(isBuild).length;
  const before = builds();

  srv.reply('```card\n{"title":"VMs","show":"number","value":"4","how":"Read it."}\n```');
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { logins: ['vault-pve'] } })).status, 200);
  const built = await waitFor(async () => { const c = await card(id); return c.state === 'ready' ? c : null; }, { what: 'the card built with the login' });
  assert.equal(built.body.value, '4');
  assert.equal(builds(), before + 1, 'one build');

  // Nothing is added: the same list, and a shorter one.
  const after = builds();
  const co = (await srv.api('/company')).data.company;
  assert.ok(co.loginsAt, 'the project says when its logins changed');
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { logins: ['vault-pve'] } })).status, 200);
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { logins: [] } })).status, 200);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(builds(), after, 'no build for no new login');
});
