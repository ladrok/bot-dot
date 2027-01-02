// The web page's message box (public/message-box.js) for the tests: the file loaded as the browser loads it, over the
// scripts it uses, and a form as composerHTML draws it. Files are attached as on the page, through the file input and
// an upload, and what the box holds is read from the chips it draws: nothing of the box is reached past its interface.
const vm = require('vm');
const { read, cut, element, finders, words, fitHeight, esc } = require('./web-page');

// The message box in a page of the caller's own (a vm context): what it uses and the page does not have yet is added.
function loadMessageBox(ctx) {
  const stand = { ...words, ...finders(), fitHeight, esc, crypto: globalThis.crypto,
    CHIEF_BOT: { id: 'chief', name: 'Chief of Staff' }, state: { features: [], bots: [] }, setTimeout, clearTimeout,
    document: { createElement: listElement, activeElement: null }, mentionCtx: (chat) => ({ chat, bots: [] }), boxMarks: () => [],
    toast() {}, askFirst: async () => true, looksLikeSecret: () => false, matchMedia: () => ({ matches: false }), statusWords: (s) => `Status ${s}` };
  for (const [name, value] of Object.entries(stand)) if (vm.runInContext(`typeof ${name}`, ctx) === 'undefined') ctx[name] = value;
  const parts = { Quote: () => read('quote.js'), Mentions: () => read('mentions.js'), FileMentions: () => read('file-mentions.js'),
    AiNotice: () => 'globalThis.AiNotice = { allow: async () => {} }',
    sendBytes: () => cut('async function sendBytes', '// A message box grows'),
    messageKey: () => cut('const messageKey = ', '// Copy a whole message'),
    fileChipHTML: () => cut('const fmtSize = ', "// The owner's files on a message"), MessageBox: () => read('message-box.js') };
  for (const [name, code] of Object.entries(parts)) if (vm.runInContext(`typeof ${name}`, ctx) === 'undefined') vm.runInContext(code(), ctx);
  vm.runInContext('Object.assign(globalThis, { MessageBox, withKey })', ctx);
  return ctx;
}

// The list of suggestions the box makes for itself.
const listElement = () => element({}, { setAttribute() {} });

// botdot taking an upload; a file whose name is in `refuse` is not taken.
const uploads = ({ refuse = [], went = [] } = {}) => async (url, { headers, body }) => {
  const name = decodeURIComponent(headers['X-File-Name']);
  went.push([url, name]);
  const ok = !refuse.includes(name);
  return { ok, status: ok ? 201 : 507, json: async () => (ok ? { file: `uploads/${name}`, size: body.size, readable: true } : { error: 'The disk is full.' }) };
};

// A message box's form as composerHTML draws it, with what the owner does in it and what they see. ta: more of its textarea.
function messageForm({ ta: more = {}, parts = {} } = {}) {
  const ta = element({}, { scrollHeight: 22, ...more });
  const btn = element({}, { setAttribute(name, value) { btn[name] = value; } });
  const note = element({}, { classes: ['hidden'] });
  let removers = []; // the × of each file's chip, as last drawn
  const list = element({}, { classes: ['hidden'], querySelectorAll: () => (removers = [...list.innerHTML.matchAll(/data-unattach="([^"]*)"/g)].map((m) => ({ dataset: { unattach: m[1] } }))) });
  const quotes = element({}, { parentElement: element({}, { scrollHeight: 0 }) });
  const clip = element();
  const form = element({ '.send-btn': btn, '.send-note': note, '.attach-list': list, '.attach-btn': clip, '.quote-list': quotes, '.composer-wrap': element({}, { append() {} }), ...parts }, { text: ta, files: element() });
  const chips = () => [...list.innerHTML.matchAll(/class="file-chip (\w*)"[\s\S]*?<span class="fname">([^<]*)<\/span>/g)].map((m) => [m[2], m[1]]);
  return { form, ta, btn, note, list, clip,
    type(text) { ta.value = text; ta.oninput(); },
    // Names, or { name, size }; resolves once each upload has its answer.
    async attach(...files) {
      form.files.files = files.map((f) => (typeof f === 'string' ? { name: f, size: 10 } : f));
      form.files.onchange();
      await new Promise((resolve) => setImmediate(resolve));
    },
    takeOff(name) { removers[chips().findIndex(([n]) => n === name)].onclick(); },
    submit: () => form.onsubmit({ preventDefault() {} }),
    line: () => (note.classList.contains('hidden') ? null : note.textContent),
    chips, // [name, status] of each file in the box
    files: () => chips().map(([name]) => name),
    quotes: () => [...quotes.innerHTML.matchAll(/class="ref-text"[^>]*>([^<]*)</g)].map((m) => m[1]) };
}

module.exports = { loadMessageBox, messageForm, listElement, uploads };
