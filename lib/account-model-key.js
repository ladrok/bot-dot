// Account keys use the Vault's encryption. Keep credential changes serial so a slow check cannot undo a removal.
const fs = require('node:fs');
const { encrypt, decrypt } = require('./vault');

function create(file, { check, keyValid, invalidInput, problem, disconnected, modelId }) {
  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(saved?.models) && saved.secret?.iv ? saved : null;
    } catch { return null; }
  };
  function readKey(saved) {
    if (!saved) return null;
    try { return decrypt(saved.secret); } catch { return null; }
  }
  function write(saved) {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  function status() {
    const saved = load();
    if (!saved) return { status: 'disconnected' };
    return { status: saved.invalid ? 'invalid' : 'ready', key: saved.hint, modelCount: saved.models.length };
  }
  let pending = Promise.resolve();
  function change(action) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  }
  return {
    status,
    ready: () => status().status === 'ready',
    models: () => { const saved = load(); return saved && !saved.invalid ? saved.models : []; },
    preferred: () => { const saved = load(); return saved && !saved.invalid ? modelId(saved.verifiedModel) : ''; },
    credential() {
      const saved = load();
      if (!saved || saved.invalid) return null;
      const key = readKey(saved);
      return key ? { key, version: saved.secret.iv } : null;
    },
    current(version) { const saved = load(); return !!saved && !saved.invalid && saved.secret.iv === version; },
    invalidate(version) {
      const saved = load();
      if (!saved || saved.invalid || saved.secret.iv !== version) return false;
      write({ ...saved, invalid: true });
      return true;
    },
    save(input, lang) {
      return change(async () => {
        const key = typeof input === 'string' ? input.trim() : '';
        if (!keyValid(key)) throw Object.assign(new Error(invalidInput(lang)), { status: 400 });
        const saved = load();
        const checked = await check(key, lang, saved?.verifiedModel);
        const secret = readKey(saved) === key ? saved.secret : encrypt(key);
        write({ secret, hint: `…${key.slice(-4)}`, ...checked });
        return { status: status(), replaced: secret !== saved?.secret ? saved?.secret.iv : undefined };
      });
    },
    verify(lang) {
      return change(async () => {
        const saved = load();
        if (!saved) throw Object.assign(new Error(disconnected(lang)), { status: 409 });
        const key = readKey(saved);
        if (!key) {
          write({ ...saved, invalid: true });
          throw Object.assign(problem(lang, 401), { keyVersion: saved.secret.iv });
        }
        try {
          const checked = await check(key, lang, saved.verifiedModel);
          write({ ...saved, ...checked, invalid: false });
          return status();
        } catch (error) {
          if (error.invalid) { write({ ...saved, invalid: true }); error.keyVersion = saved.secret.iv; }
          throw error;
        }
      });
    },
    remove: () => change(() => { const removed = load()?.secret.iv; fs.rmSync(file, { force: true }); return { status: status(), removed }; }),
  };
}

module.exports = { create };
