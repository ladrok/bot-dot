'use strict';
// Starts an app's scripts once, with nothing saved, in a stand-in for a browser. The scripts are written by a model and a vm is no
// wall, so it runs as a process of its own, which the privilege broker starts as a user that owns nothing, with no network and an
// empty environment, and ends when it takes too long (lib/privilege-broker.js tryApp, ADR 379). Reads { scripts: [{ name, code, kit }] } from stdin, writes { problems: [{ where, message }] }.
const vm = require('vm');

// What the page touches, made inside the context. That keeps an honest page apart from this process, not a hostile one.
const PRELUDE = `(() => {
  const later = [];
  const standIn = (name) => new Proxy(function stub() {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* none() {} : k === 'then' ? undefined : k === 'length' ? 0 : standIn(name + '.' + String(k))),
    apply: () => standIn(name + '()'),
    construct: () => standIn('new ' + name),
    set: () => true,
    has: () => true,
  });
  const listen = (type, fn) => { if (typeof fn === 'function' && ['DOMContentLoaded', 'load'].includes(type)) later.push(fn); };
  const doc = new Proxy({}, {
    get: (_, k) => (k === 'addEventListener' ? listen : k === 'readyState' ? 'complete' : standIn('document.' + String(k))),
    set: () => true,
  });
  const none = () => {};
  const g = globalThis;
  const put = (k, v) => Object.defineProperty(g, k, { value: v, writable: true, configurable: true, enumerable: true });
  put('document', doc);
  put('botdot', { load: () => Promise.resolve(null), save: () => true, onData: none, onValues: none, open: none });
  put('parent', { postMessage: none });
  put('top', g.parent);
  put('console', { log: none, info: none, warn: none, error: none, debug: none });
  put('setTimeout', () => 1); put('setInterval', () => 1); put('clearTimeout', none); put('clearInterval', none); put('requestAnimationFrame', () => 1);
  put('alert', none); put('confirm', () => false); put('prompt', () => null);
  // A request to the internet (ADR 363) waits, as on a slow network: the stand-in has no answer to give it.
  // Only a path of its own (a string, as "data.json") is answered; a URL or a Request object waits too.
  put('fetch', (url) => (typeof url === 'string' && !/^\\s*(?:[a-z][a-z0-9+.-]*:)?\\/\\//i.test(url) ? Promise.resolve({ ok: true, json: () => Promise.resolve(null), text: () => Promise.resolve('') }) : new Promise(() => {})));
  for (const n of ['WebSocket', 'EventSource', 'XMLHttpRequest']) put(n, standIn(n)); // a connection that never opens
  put('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000000', getRandomValues: (a) => a });
  put('navigator', standIn('navigator')); put('location', standIn('location')); put('history', standIn('history'));
  put('addEventListener', listen); put('removeEventListener', none);
  put('getComputedStyle', () => standIn('style')); put('matchMedia', () => standIn('media'));
  for (const n of ['Element', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder']) put(n, function stub() {});
  put('structuredClone', (v) => JSON.parse(JSON.stringify(v)));
  put('atob', (s) => String(s)); put('btoa', (s) => String(s));
  put('window', g); put('self', g);
  Object.defineProperty(g, '__botdotLater', { value: later, enumerable: false });
})()`;

const message = (e) => `${e?.name || 'Error'}: ${e?.message || e}`;

async function main(input) {
  const problems = [];
  const fail = (where, e) => problems.push({ where, message: message(e) });
  const context = vm.createContext(undefined, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(PRELUDE, context);
  const unhandled = [];
  process.on('unhandledRejection', (reason) => { if (String(reason?.stack || reason).includes('app-try:')) unhandled.push(reason); });
  for (const s of input.scripts || []) {
    if (s.kit || !String(s.code || '').trim()) continue;
    try { new vm.Script(s.code, { filename: `app-try:${s.name}` }).runInContext(context, { timeout: 500 }); } catch (e) { fail(s.name, e); }
  }
  for (const fn of vm.runInContext('__botdotLater', context)) {
    try { fn.call(undefined, { type: 'DOMContentLoaded' }); } catch (e) { fail('when it started', e); }
  }
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
  for (const r of unhandled) fail('when it started', r);
  return problems;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', async () => {
  let out;
  try { out = { problems: await main(JSON.parse(raw)) }; } catch (e) { out = { problems: [{ where: 'when it started', message: message(e) }] }; }
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
});
