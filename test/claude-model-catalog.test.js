const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { create } = require('../lib/settings');

const overview = fs.readFileSync(path.join(__dirname, 'fixtures', 'claude-models-overview.md'), 'utf8');

test('refreshing Claude models lists the available entries in the current overview', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-claude-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(global, 'fetch', async () => new Response(overview));
  const settings = create(dir);

  await settings.refreshModelCatalog();

  const { models, catalog } = settings.choices('en');
  assert.equal(catalog.source, 'docs', catalog.error);
  assert.equal(catalog.error, null);
  assert.deepEqual(models.map(({ id, group, effort }) => [id, group, effort]), [
    ['fable', 'Always the newest', true],
    ['haiku', 'Always the newest', true],
    ['claude-fable-5-2', 'Current models', true],
    ['claude-haiku-5-5', 'Current models', true],
    ['claude-opus-5', 'Older models (still available)', true],
    ['claude-haiku-4-5', 'Older models (still available)', false],
  ]);
});

test('refreshing from the older overview keeps its model aliases and legacy entries', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-claude-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const legacy = [
    '## Compare models',
    '| Model | Claude Sonnet 4.5 |',
    '| :---- | :---- |',
    '| Claude API ID | `claude-sonnet-4-5-20250929` |',
    '| Claude API alias | `claude-sonnet-4-5` |',
    '',
    '## More models',
    'Legacy models (still available): [Claude Opus 4.1](/docs/en/models/opus-4-1/overview)',
  ].join('\n');
  t.mock.method(global, 'fetch', async () => new Response(legacy));
  const settings = create(dir);

  await settings.refreshModelCatalog();

  const { models, catalog } = settings.choices('en');
  assert.equal(catalog.source, 'docs', catalog.error);
  assert.deepEqual(models.map(({ id }) => id), ['sonnet', 'claude-sonnet-4-5', 'claude-opus-4-1']);
});
