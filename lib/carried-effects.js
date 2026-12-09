// A Codex continuation starts with new tokens. Keep dispatch receipts with its original work so an action
// a previous process might have completed is never sent again with the same arguments on recovery.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./jsonfile');

const ordered = (value) => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value;
const fingerprint = (args) => crypto.createHash('sha256').update(JSON.stringify(ordered(args))).digest('hex');

function prepare(dataDir, scope, tool, args, { pendingOnly = false } = {}) {
  if (!scope) return;
  const dir = path.join(dataDir, 'carried-effects');
  const file = path.join(dir, `${scope.root}.json`);
  const key = fingerprint([tool, args]);
  const load = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; return {}; }
  };
  const check = ({ [key]: prior }) => {
    if (prior && prior.run !== scope.run) {
      throw new Error(prior.done
        ? 'This action was already sent and completed in the earlier run. Do not repeat it.'
        : 'This action was already sent in the earlier run. Its outcome is unknown. Check what happened and do not send it again.');
    }
  };
  const save = (effects) => writeJson(file, effects, { mode: 0o600 });
  check(load());
  return () => {
    const effects = load();
    check(effects);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    effects[key] = pendingOnly
      ? { run: scope.run, pending: (effects[key]?.pending || 0) + 1 }
      : { run: scope.run, done: !!effects[key]?.done };
    save(effects);
    let finished = false;
    return (outcome = 'done') => {
      if (finished) return;
      const current = load();
      const receipt = current[key];
      if (receipt?.run !== scope.run || receipt.done) return;
      if (pendingOnly && receipt.pending > 1) receipt.pending--;
      else if (pendingOnly || outcome === 'refused') delete current[key];
      else receipt.done = true;
      save(current);
      finished = true;
    };
  };
}

module.exports = { prepare, fingerprint };
