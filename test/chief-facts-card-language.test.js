// The refusals of the "Remember these" card (#1921, ADR 290) are said in the account's language (AGENTS.md rule 9):
// what the owner can see is never the English of the code. Its own file: each look is one of the day's messages.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { startServer, fakeConnectedApp } = require('./helpers');
const i18n = require('../lib/i18n');

let app, srv;
before(async () => {
  app = await fakeConnectedApp({ connected: ['gmail'] });
  srv = await startServer({ env: { ...app.env, BOT_DOT_LOOK_ON_DEMAND: '1' } });
  await app.connect(srv);
  await srv.api('/settings/quiet-hours', { method: 'PUT', body: { start: 0, end: 0 } });
});
after(async () => { srv.unhold(); await srv.stop(); fs.rmSync(srv.dir, { recursive: true, force: true }); app.close(); });

const meet = async (lines) => {
  srv.reply(`What your mail shows.\n\n[[facts]]\n${lines.join('\n')}\n[[/facts]]\n\n[[choices: Do 1 | Not now]]`);
  const r = (await srv.api('/chief/look', { method: 'POST', body: { kind: 'meet' } })).data;
  assert.equal(r.posted, true, JSON.stringify(r));
  const chat = (await srv.api(`/chief/chats/${r.chatId}`)).data;
  return { chatId: r.chatId, index: chat.messages.length - 1 };
};
const route = (c, body) => srv.api(`/chief/chats/${c.chatId}/messages/${c.index}/facts`, { method: 'POST', body });

test('every refusal of the card is said in the account\'s language, in each language offered', async () => {
  const c = await meet(['One', 'Two']);
  const dismissed = await meet(['Three', 'Four']);
  await route(dismissed, { action: 'dismiss' });
  const refusals = async () => {
    const asked = {
      noFacts: await route({ ...c, index: 99 }, { action: 'remember', keep: [0] }),
      noFactsDismiss: await route({ ...c, index: 99 }, { action: 'dismiss' }),
      putAway: await route(dismissed, { action: 'remember', keep: [0] }),
      noKeep: await route(c, { action: 'remember', keep: [] }),
      badLine: await route(c, { action: 'remember', keep: [5] }),
      noAction: await route(c, { action: 'save' }),
      badIndex: await srv.api(`/chief/chats/${c.chatId}/messages/x/facts`, { method: 'POST', body: { action: 'dismiss' } }),
      theChief: await srv.asChief(`/chief/chats/${c.chatId}/messages/${c.index}/facts`, { method: 'POST', body: { action: 'dismiss' } }),
    };
    for (const [name, r] of Object.entries(asked)) assert.ok(r.status >= 400, `${name}: ${JSON.stringify(r.data)}`);
    assert.equal(asked.putAway.status, 409);
    assert.equal(asked.theChief.status, 403);
    return Object.fromEntries(Object.entries(asked).map(([name, r]) => [name, r.data.error]));
  };
  const english = await refusals();
  const owners = Object.entries(english).filter(([name]) => name !== 'theChief'); // the Chief's tools are always spoken to in English
  for (const lang of i18n.offered().filter((l) => l !== 'en')) {
    assert.equal((await srv.api('/settings', { method: 'PUT', body: { language: lang } })).status, 200);
    try {
      const now = await refusals();
      for (const [name, en] of owners) {
        assert.equal(typeof i18n.strings(lang)[en], 'string', `${lang} has no text for: ${en}`);
        assert.equal(now[name], i18n.strings(lang)[en], `${lang}: ${name} is not said in the account's language: ${now[name]}`);
        assert.notEqual(now[name], en, `${lang}: ${name} is English`);
      }
      assert.equal(now.theChief, english.theChief, 'the Chief\'s tools hear English');
    } finally {
      await srv.api('/settings', { method: 'PUT', body: { language: 'en' } });
    }
  }
});
