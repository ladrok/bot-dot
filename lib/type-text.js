// Typing on a bot's screen (#2532): in place of cua's own type_text, whose pynput puts wrong characters in the field and
// reports success, botdot runs its own copy of deploy/desktop/botdot-type-text there, through computer-server's
// run_command. That is the one way to the account's computer, a Boat PC and an own PC, so none needs a new image or kit.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TYPE_TEXT = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'desktop', 'botdot-type-text'), 'utf8');
const PYTHON = '/opt/computer-server/venv/bin/python'; // the same on all three; its python-xlib came with pynput
const SECONDS = 100; // about a thousand characters a second on an idle machine
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// The text a screen command types, or null for a command that types none. One character beyond ASCII pressed as a key
// is typed too: pynput lends it a key the same faulty way. And so is "|", which pynput finds on a third level (it arrives as ">").
function typedText(command, params) {
  if (command === 'type_text') return String(params?.text ?? '');
  const key = command === 'press_key' ? String(params?.key ?? '') : '';
  return [...key].length === 1 && (key > '\x7f' || key === '|') ? key : null;
}

// computer-server answers with one SSE-style line, "data: {...}".
function answerOf(r) {
  if (!r.ok) throw new Error(r.text.slice(0, 300));
  const line = r.text.split('\n').find((l) => l.startsWith('data:'));
  const data = JSON.parse(line ? line.slice(5) : r.text);
  if (data.success === false) throw new Error(String(data.error || data.stderr || 'the computer refused it').slice(0, 300));
  return data;
}

// ask(body, opts): one command to the bot's computer-server, as B.computers.request answers it: { ok, text }.
// → what the route sends: { ok: true, text } as computer-server's own answer, or { ok: false, error } saying how much was typed.
async function typeText(ask, text) {
  if (!text.isWellFormed()) return { ok: false, error: 'Nothing was typed: the text holds half a character.' };
  // In a file of the user's home, which other users of an own PC can't open, as a command line can be read by all of them.
  const file = `~/.botdot-typing-${crypto.randomBytes(12).toString('hex')}`;
  const run = (command, timeout) => ask({ command: 'run_command', params: { command, timeout } }, { timeoutSeconds: timeout + 15 });
  let said;
  let began = false;
  try {
    answerOf(await ask({ command: 'write_bytes', params: { path: file, content_b64: Buffer.from(text).toString('base64') } }, { timeoutSeconds: 120 }));
    began = true;
    const { stdout, stderr } = answerOf(await run(`exec ${PYTHON} -I -c ${shq(TYPE_TEXT)} ${shq(file)}`, SECONDS));
    try { said = JSON.parse(String(stdout).trim().split('\n').pop()); } catch { throw new Error(String(stderr || 'no answer').trim().slice(-300)); }
  } catch (e) {
    await run(`rm -f ${file}`, 10).catch(() => {}); // the typing may not have got to it
    return { ok: false, error: began ? `Typing failed, and how much of the text was typed is not known: ${e.message}. Take a screenshot to see.` : `Nothing was typed: ${e.message}` };
  }
  if (said.ok) return { ok: true, text: 'data: {"success": true}' };
  const all = [...text.replace(/\r\n?/g, '\n')].length;
  return { ok: false, error: said.typed
    ? `${said.typed} of ${all} characters were typed, then: ${said.error}. Take a screenshot to see what is in the field.`
    : `Nothing was typed: ${said.error}.` };
}

module.exports = { typedText, typeText };
