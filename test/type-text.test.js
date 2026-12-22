// What a bot types on its screen arrives as typed, or the bot is told (#2532). The helper runs here on a stand-in for a
// screen (test/fixtures/type-text-screen.py); a real screen's window was checked by hand, as the pull request says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { typedText, typeText } = require('../lib/type-text');

const SCRIPT = path.join(__dirname, '..', 'deploy', 'desktop', 'botdot-type-text');
const onScreen = (ask) => JSON.parse(execFileSync('python3', [path.join(__dirname, 'fixtures', 'type-text-screen.py'), SCRIPT, JSON.stringify(ask)], { encoding: 'utf8' }));
const TEXTS = ['Cena: 25 €', 'ñandú', '日本語', 'a€b→c', 'Zażółć gęślą jaźń', 'Größe straße', 'Привет', '🙂', 'ŁÓDŹ', 'a\n\tb'];
const OK = { ok: true };

test('each text arrives as typed on a fresh screen', () => {
  for (const text of TEXTS) assert.deepEqual(onScreen({ text }), { said: OK, window: text, left: false, lent: false, caps: false }, text);
});

test('and on one where pynput has lent every spare key, four characters to a key', () => {
  const keys = Object.fromEntries([8, 93, 97, 103, 120].map((code, i) => [code, [0x010065e5 + i * 4, 0x0100672c + i * 4, 0x20ac, 0xf1]]));
  for (const text of TEXTS) assert.equal(onScreen({ text, spare: 0, keys }).window, text, text);
  const long = 'αβγδεζηθικλμνξοπρστυφχψω';
  assert.deepEqual(onScreen({ text: long, spare: 0, keys }), { said: OK, window: long, left: false, lent: false, caps: false }, 'more characters than spare keys: lent in turns');
});

test('Caps Lock and a held Ctrl do not change the text, and Caps Lock stays on', () => {
  assert.deepEqual(onScreen({ text: 'Cena €', caps: true, held: [37] }), { said: OK, window: 'Cena €', left: false, lent: false, caps: true });
});

test('a text that could not be typed is said to be so', () => {
  assert.deepEqual(onScreen({ text: 'a\u0007b' }), { said: { ok: false, error: 'no key types the character U+0007 in it', typed: 0 }, window: '', left: false, lent: false, caps: false });
  assert.match(onScreen({ text: 'a', focus: 'none' }).said.error, /no window takes the keyboard/);
  const none = onScreen({ text: 'ab€', spare: 0 });
  assert.deepEqual([none.said.ok, none.said.typed, none.window], [false, 2, 'ab']);
  assert.match(onScreen({ text: '日本', meddle: true }).said.error, /keyboard was changed meanwhile/);
});

test('a window that takes no pings gets its text too, and keeps its keys lent', () => {
  const long = 'αβγδεζηθικλμνξοπρστυφχψω';
  assert.deepEqual(onScreen({ text: long, pings: false }), { said: OK, window: long, left: false, lent: true, caps: false });
});

test('a key an earlier text left lent is lent anew only after a second, in a window that can not say it has read it', () => {
  const keys = Object.fromEntries([8, 93, 97].map((code, i) => [code, [0x01004e00 + i, 0x01004e00 + i]]));
  const { said, window, relent } = onScreen({ text: '日本', spare: 0, keys, pings: false, times: true });
  assert.deepEqual([said, window], [OK, '日本']);
  assert.ok(relent > 1, `lent anew after ${relent} s`);
});

test('a window that stops answering, or another that comes to the front, is said', () => {
  assert.match(onScreen({ text: 'a€', frozen: true }).said.error, /stopped answering/);
  assert.match(onScreen({ text: 'a€b', dialog: 2 }).said.error, /another window came to the front/);
  assert.deepEqual(onScreen({ text: 'a€\n', dialog: 3 }).said, OK, 'the Enter at its end may open one');
});

test('what the server types itself, and what it leaves to computer-server', () => {
  assert.equal(typedText('type_text', { text: 'a' }), 'a');
  for (const key of ['€', '|']) assert.equal(typedText('press_key', { key }), key);
  for (const key of ['a', 'enter']) assert.equal(typedText('press_key', { key }), null);
  assert.equal(typedText('hotkey', { keys: ['ctrl', 'l'] }), null);
});

test('the text goes in a file, never on a command line, and each answer of the helper reaches the bot', async () => {
  const run = async (stdout, text = 'Cena €') => {
    const asked = [];
    const r = await typeText(async (body) => { asked.push(body); return { ok: true, text: `data: ${JSON.stringify({ success: true, stdout, stderr: '' })}` }; }, text);
    return { r, asked };
  };
  const good = await run('{"ok": true}\n');
  assert.deepEqual(good.r, { ok: true, text: 'data: {"success": true}' });
  assert.deepEqual(good.asked.map((b) => b.command), ['write_bytes', 'run_command']);
  assert.equal(Buffer.from(good.asked[0].params.content_b64, 'base64').toString(), 'Cena €');
  assert.ok(good.asked[1].params.command.includes(good.asked[0].params.path));
  assert.ok(!good.asked[1].params.command.includes('Cena'));
  assert.match((await run('{"ok": false, "error": "why", "typed": 3}')).r.error, /^3 of 6 characters were typed, then: why/);
  assert.equal((await run('{"ok": false, "error": "why", "typed": 0}')).r.error, 'Nothing was typed: why.');
  const lost = await run('');
  assert.match(lost.r.error, /how much of the text was typed is not known/);
  assert.match(lost.asked.at(-1).params.command, /^rm -f ~\/\.botdot-typing-[0-9a-f]+$/);
  assert.deepEqual((await run('', 'a\ud83d')).asked, [], 'half a character is refused, not typed as another');
  assert.match((await typeText(async () => { throw new Error('Your own PC is away'); }, 'a')).error, /^Nothing was typed: Your own PC is away/);
});
