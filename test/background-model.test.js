// The background model (ADR 357, `background-model`; docs/api.md, Settings): the owner chooses the model of botdot's short
// background calls, the one asked when Jev isn't chosen or doesn't answer, from any connected provider but Google's.
// Unset, every call goes where it went before. The Android side is BackgroundModelTest.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer } = require('./helpers');
const settingsLib = require('../lib/settings');
const { HELPER_MODEL } = require('../lib/helper-model');
const { cut } = require('./web-page');

const PLAN = 'chatgpt:chatgpt-plan-0123456789abcdef:gpt-5.5-mini';
const KEY_MODEL = 'codex:project-key:gpt-5.5-mini';
const withSettings = (saved, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-model-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(saved));
    if (saved.providers) fs.writeFileSync(path.join(dir, 'claude-key.json'), JSON.stringify({ providers: saved.providers }));
    return fn(settingsLib.create(dir, {}));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('unset, a background call goes where it went before, whatever the default is', () => {
  for (const [defaultModel, model] of [['', HELPER_MODEL], ['opus', HELPER_MODEL], [PLAN, PLAN], [KEY_MODEL, KEY_MODEL], ['vibe:mistral:mistral-small', 'vibe:mistral:mistral-small'], ['agy:google:gemini-3', '']]) {
    withSettings({ defaultModel }, (s) => assert.equal(s.forHelper({ model: HELPER_MODEL }).model, model, defaultModel || 'no default'));
  }
});

const GLM = { glm: { preset: 'glm', name: 'Z.ai GLM', url: 'https://api.z.ai/api/anthropic', big: 'glm-5.3', small: 'glm-5.3-flash' } };

test('chosen, every call that asks for a small model runs on it, whatever provider the default is', () => {
  for (const defaultModel of ['', 'opus', PLAN, KEY_MODEL, 'agy:google:gemini-3', 'vibe:mistral:mistral-small']) {
    withSettings({ defaultModel, backgroundModel: 'provider:glm:glm-5.3', providers: GLM }, (s) => {
      assert.deepEqual(s.forHelper({ model: HELPER_MODEL, effort: 'medium' }), { model: 'provider:glm:glm-5.3', effort: '' }, defaultModel || 'no default');
      assert.equal(s.forHelper({ model: 'haiku' }).model, 'provider:glm:glm-5.3');
      assert.equal(s.forHelper().model, 'provider:glm:glm-5.3', 'the background calls\' connection, for what holds');
      assert.equal(s.connectionOf(s.forHelper().model), 'glm');
    });
  }
});

test('a bigger ask keeps its model, the call\'s level is sent only when the chosen model takes it, never the default\'s', () => {
  withSettings({ defaultModel: 'opus', defaultEffort: 'max', backgroundModel: 'sonnet' }, (s) => {
    assert.deepEqual(s.forHelper({ model: 'claude-opus-5-5', effort: 'medium' }), { model: 'claude-opus-5-5', effort: 'medium' }, 'the memory review on Opus');
    assert.deepEqual(s.forHelper({ model: HELPER_MODEL, effort: 'medium' }), { model: 'sonnet', effort: 'medium' });
    assert.deepEqual(s.forHelper({ model: HELPER_MODEL }), { model: 'sonnet', effort: '' }, 'not the default\'s max');
  });
});

test('a chosen model whose provider was removed is skipped, and the calls go where Automatic sends them', () => {
  const providers = { glm: { preset: 'glm', name: 'Z.ai GLM', url: 'https://api.z.ai/api/anthropic', big: 'glm-5.3', small: 'glm-5.3-flash' } };
  withSettings({ defaultModel: 'provider:glm:glm-5.3', backgroundModel: 'provider:deepseek:deepseek-flash', providers }, (s) => {
    assert.equal(s.backgroundChoice(), '');
    assert.equal(s.forHelper({ model: HELPER_MODEL }).model, 'provider:glm:glm-5.3-flash');
  });
  withSettings({ defaultModel: 'provider:glm:glm-5.3', backgroundModel: 'provider:glm:glm-5.3', providers }, (s) => {
    assert.equal(s.forHelper({ model: HELPER_MODEL }).model, 'provider:glm:glm-5.3', 'a saved provider\'s model is used');
  });
});

test('a chosen ChatGPT, OpenAI-key or custom model whose connection is gone is skipped too', () => {
  for (const gone of [PLAN, KEY_MODEL, 'codex:custom-responses-0123456789abcdef:m1', 'vibe:mistral:mistral-small']) {
    withSettings({ defaultModel: 'opus', backgroundModel: gone }, (s) => {
      assert.equal(s.backgroundChoice(), '', gone);
      assert.equal(s.forHelper({ model: HELPER_MODEL }).model, HELPER_MODEL, 'Automatic: Haiku on a Claude default');
    });
  }
});

test('models in use shows the chosen model for the background calls, and says it was chosen', () => {
  const { build } = require('../lib/models-in-use');
  withSettings({ defaultModel: 'opus', backgroundModel: 'sonnet' }, (s) => {
    const r = build({ settings: s, bots: [], reviewModel: 'opus', router: 'jev' });
    const router = r.background.find((c) => c.for === 'Who a group message is for');
    assert.equal(router.model, 'Sonnet (latest)');
    assert.ok(router.triedFirst, 'Jev is still asked first');
    assert.match(r.background.find((c) => c.for.startsWith("Each bot's weekly memory review")).model, /Opus/, 'the review keeps its own');
    assert.match(r.note, /background model the owner chose/);
  });
  withSettings({ defaultModel: 'opus' }, (s) => assert.doesNotMatch(build({ settings: s, bots: [], reviewModel: 'opus' }).note, /owner chose/));
});

let srv;
before(async () => { srv = await startServer({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'subscription-token-AAAA' } }); });
after(async () => { await srv?.stop(); });

test('PUT /api/settings keeps backgroundModel, refuses a Google one, "" goes back to Automatic, and features says so', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('background-model'));
  assert.equal((await srv.api('/settings')).data.settings.backgroundModel, '');
  let r = await srv.api('/settings', { method: 'PUT', body: { backgroundModel: 'sonnet' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.backgroundModel, 'sonnet');
  assert.equal(by((await srv.api('/settings/models-in-use')).data.background, "Explaining an app's error").model, 'Sonnet (latest)');
  r = await srv.api('/settings', { method: 'PUT', body: { backgroundModel: 'agy:google:gemini-3' } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Google model/);
  assert.equal((await srv.api('/settings')).data.settings.backgroundModel, 'sonnet', 'nothing changed');
  r = await srv.api('/settings', { method: 'PUT', body: { backgroundModel: '' } });
  assert.equal(r.data.settings.backgroundModel, '');
});
const by = (list, what) => list.find((x) => x.for === what);

test('web: the background model row offers every model but Google\'s, Automatic first, only on a server that has it', () => {
  const src = cut('function backgroundModelHTML(', 'function redrawDefaultModel(');
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const draw = (state) => new Function('state', 'tr', 'esc', 'tipAttrs', 'googleModel', 'modelLabel', `${src}; return backgroundModelHTML();`)(
    state, (x) => x, esc, () => '', (id) => id?.startsWith('agy:google:'), (id) => id);
  const models = [
    { id: 'haiku', label: 'Haiku (latest)', group: 'Always the newest' },
    { id: PLAN, label: 'GPT-5.5 mini', group: 'ChatGPT', provider: 'chatgpt:chatgpt-plan-0123456789abcdef' },
    { id: 'agy:google:gemini-3', label: 'Gemini 3', group: 'Google', provider: 'agy-google' },
  ];
  assert.equal(draw({ features: [], models, settings: {} }), '', 'an older server: no row');
  const html = draw({ features: ['background-model'], models, settings: { backgroundModel: PLAN } });
  assert.match(html, /<select name="backgroundModel"><option value="" >Automatic choice<\/option>/);
  assert.match(html, new RegExp(`<option value="${PLAN}" selected>GPT-5.5 mini</option>`));
  assert.doesNotMatch(html, /gemini/);
  assert.match(html, /Background model/);
});
