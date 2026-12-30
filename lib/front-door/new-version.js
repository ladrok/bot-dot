// @ts-check
// What the front door tells the admin's account of a new version the machine doesn't run yet (#2668): decided here, from
// what was kept and what root's step says; front-door.js keeps it, asks and draws the dot.
//
// Kept (new-version-told.json): { version, since, toldAt, holds }.
//   version, since  the installed version seen behind, and when it was first seen so. A still newer release changes
//                   neither; another installed version, or no longer being behind, does.
//   toldAt          when the account last took "available". Never reset, not by an update either: images can be released
//                   every night, and an admin who updates each time is still told at most once in 7 days.
//   holds           the installed version the account was told of: it may hold that message still (its quiet hours), so
//                   once it is moot the account is told so, until it answers. Kept before the account is asked, since
//                   an answer can be lost.
const TOLD_EVERY_MS = 7 * 24 * 3600_000;

// Whether the machine is behind: both versions known, and not the same. status: the front door's updateStatus().
const behind = (status) => !!status.version && !!status.newest?.version && status.newest.version !== status.version;

const date = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

// The next look: `state` to keep, and `tell`, what to tell the account now (null: nothing).
function look(kept, status, now = Date.now()) {
  const was = { version: typeof kept?.version === 'string' ? kept.version : null, since: date(kept?.since), toldAt: date(kept?.toldAt), holds: typeof kept?.holds === 'string' ? kept.holds : null };
  const is = behind(status);
  const same = is && was.version === status.version && !!was.since;
  const state = { ...was, version: is ? status.version : null, since: !is ? null : same ? was.since : new Date(now).toISOString() };
  const updating = !!status.asked || status.update?.state === 'updating';
  // A message that still waits is moot once the machine updates, or did.
  if (was.holds && (updating || was.holds !== state.version)) return { state, tell: { available: false } };
  if (is && !updating && (!was.toldAt || now - Date.parse(was.toldAt) >= TOLD_EVERY_MS)) return { state: { ...state, holds: state.version }, tell: { available: true, since: state.since } };
  return { state, tell: null };
}

// What to keep once the account took what it was told.
const took = (state, tell, now = Date.now()) => (tell.available ? { ...state, toldAt: new Date(now).toISOString() } : { ...state, holds: null });

module.exports = { look, took, behind, TOLD_EVERY_MS };
