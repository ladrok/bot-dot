// The desktop app's own screen (desktop/ui/screen.js) against stand-in elements and Tauri calls: what it shows while
// botdot is set up on this computer (ADR 136, ADR 170). The look is the app's (desktop/ui/style.css).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCREEN = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'ui', 'screen.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'ui', 'index.html'), 'utf8');
const elements = [...HTML.matchAll(/<[^>]+ id="([^"]+)"[^>]*>/g)];
const IDS = elements.map(([, id]) => id);

// The screen on a computer that can run botdot: `start` says so, events come from the test.
async function screen(userAgent, language = 'en-GB', invoke = async () => {}) {
  const els = Object.fromEntries(elements.map(([tag, id]) => [id, {
    id, hidden: tag.includes(' hidden'), textContent: '', disabled: false, listeners: {},
    classList: { toggle() {} }, setAttribute() {}, focus() {}, addEventListener(type, f) { this.listeners[type] = f; },
  }]));
  const listeners = {};
  const tauri = {
    core: { invoke: (command, args) => (command === 'start' ? Promise.resolve({ here: true }) : invoke(command, args)) },
    event: { listen: (name, f) => { listeners[name] = f; return Promise.resolve(() => {}); } },
  };
  const ctx = vm.createContext({ window: { __TAURI__: tauri }, document: { getElementById: (id) => els[id] }, navigator: { language, userAgent }, location: { search: '' }, URLSearchParams, Promise });
  vm.runInContext(SCREEN, ctx);
  await new Promise((r) => setImmediate(r));
  // What a person sees: an element shown inside a form that is shown.
  const shown = () => IDS.filter((id) => !els[id].hidden && (!['address', 'go', 'here', 'said'].includes(id) || !els.connect.hidden) && (id !== 'said' || els.said.textContent));
  return { els, shown, emit: (name, payload) => listeners[name]({ payload }) };
}

for (const [system, userAgent, here] of [
  ['Linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15', 'Run botdot on this computer'],
  ['the Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'Run botdot on this Mac'],
  ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/130.0', 'Run botdot on this PC'],
]) {
  test(`on ${system}, a closed tab can be reopened without running the installer again`, async () => {
    const commands = [];
    const local = 'http://localhost:4720/';
    const { els, shown, emit } = await screen(userAgent, 'en-GB', async (cmd, args) => {
      commands.push([cmd, args?.address]);
      if (cmd === 'back_to_sign_in') return local;
    });
    assert.equal(els.here.textContent, here);
    assert.deepEqual(shown(), ['connect', 'address', 'go', 'here']);
    els.here.listeners.click();
    assert.deepEqual(shown(), ['line']);
    emit('local-passkey', true);
    assert.deepEqual(shown(), ['line', 'retry', 'back']);
    assert.equal(els.line.textContent, 'Make your passkey in the browser.');
    assert.equal(els.retry.textContent, 'Open passkey setup');
    // No callback when the tab closes. Two presses while the browser is starting open a single tab.
    await Promise.all([els.retry.listeners.click(), els.retry.listeners.click()]);
    assert.deepEqual(commands, [['run_here', undefined], ['retry_passkey', undefined]]);
    assert.equal(els.line.textContent, 'Make your passkey in the browser.');
    // Even if a code fails, someone who already made a passkey can sign in with it.
    emit('sign-in-failed');
    assert.deepEqual(shown(), ['line', 'retry', 'back']);
    assert.equal(els.line.textContent, "That link didn't work. Finish in the browser or try again.");
    await els.back.listeners.click();
    assert.deepEqual(commands.at(-1), ['back_to_sign_in', undefined]);
    assert.deepEqual(shown(), ['connect', 'address', 'go', 'retry']);
    assert.equal(els.address.value, local);
    await els.connect.listeners.submit({ preventDefault() {} });
    assert.deepEqual(commands.at(-1), ['connect', local]);
  });
}

test('when the browser cannot open, the desktop app offers to reopen setup in the computer’s language', async () => {
  const { els, shown, emit } = await screen('Macintosh', 'pl-PL');
  els.here.listeners.click();
  emit('local-passkey', false);
  assert.equal(els.line.textContent, 'Nie udało się otworzyć przeglądarki.');
  assert.deepEqual(shown(), ['line', 'retry', 'back']);
  assert.equal(els.retry.textContent, 'Utwórz klucz dostępu');
  assert.equal(els.back.textContent, 'Wróć do logowania');
  await els.retry.listeners.click();
  emit('sign-in-failed');
  assert.equal(els.line.textContent, 'Ten link nie zadziałał. Dokończ w przeglądarce lub spróbuj ponownie.');
});

test('another opener failure leaves both choices available and keeps the sign-up link out of the window', async () => {
  const { els, shown, emit } = await screen('Windows', 'en', async () => { throw new Error('private sign-up link'); });
  emit('local-passkey', true);
  await els.retry.listeners.click();
  assert.deepEqual(shown(), ['line', 'retry', 'back']);
  assert.equal(els.line.textContent, "The browser didn't open.");
  assert.equal(els.back.disabled, false);
  assert.equal(els.retry.disabled, false);
});

test('when setup finds an account, Continue retries sign-in at its address without a new install', async () => {
  const commands = [];
  const { els, shown, emit } = await screen('Linux', 'en', async (cmd, args) => {
    commands.push([cmd, args?.address]);
    if (commands.length === 2) throw 'browser';
  });
  const local = 'http://localhost:4720/';
  await els.here.listeners.click();
  await emit('local-sign-in', local);
  assert.deepEqual(shown(), ['connect', 'address', 'go', 'said']);
  assert.equal(els.said.textContent, "The browser didn't open.");
  assert.equal(els.address.value, local);
  await els.connect.listeners.submit({ preventDefault() {} });
  assert.deepEqual(commands, [['run_here', undefined], ['connect', local], ['connect', local]]);
  assert.deepEqual(shown(), ['connect', 'address', 'go']);
});

test('going back after an opener failure needs no browser and still lets the owner make a passkey', async () => {
  const commands = [];
  const { els, shown, emit } = await screen('Windows', 'en', async (cmd) => {
    commands.push(cmd);
    if (cmd === 'back_to_sign_in') return 'http://localhost:4710/';
  });
  emit('local-passkey', false);
  assert.equal(els.back.textContent, 'Back to sign-in');
  await els.back.listeners.click();
  assert.deepEqual(commands, ['back_to_sign_in']);
  assert.deepEqual(shown(), ['connect', 'address', 'go', 'retry']);
  await els.retry.listeners.click();
  assert.deepEqual(commands, ['back_to_sign_in', 'retry_passkey']);
  assert.deepEqual(shown(), ['line', 'retry', 'back']);
  assert.equal(els.line.textContent, 'Make your passkey in the browser.');
});

test('if the session cannot be opened, the local address is ready for sign-in and the spent setup is gone', async () => {
  const { els, shown, emit } = await screen('Linux');
  emit('local-passkey', true);
  emit('sign-in-failed', 'http://localhost:4730/');
  assert.deepEqual(shown(), ['connect', 'address', 'go', 'said']);
  assert.equal(els.address.value, 'http://localhost:4730/');
  assert.equal(els.said.textContent, "The sign-in didn't finish. Try again.");
});
