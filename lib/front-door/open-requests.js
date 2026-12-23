// @ts-check
'use strict';
// The requests a session has open (#2618). The front door checks a session when a request comes; a live feed
// (/api/events), the rooms' feed and a WebSocket go on long after, so each is kept here under its session and account and
// ended when the session is: one at a sign-out, every one of the account at "Sign out everywhere", a new passkey from a
// sign-in link and a deletion. The app connects again, is answered 401 and shows its sign-in.
//
// create() -> { add(account, session, end), endSession(session), endAccount(account), count() }
//   add: `end` closes the request; returns a function that forgets it (call it when the request closes by itself).
//   endSession / endAccount: end what is open for that session / account, and return how many.
function create() {
  const bySession = new Map(); // session → Set of entries
  const byAccount = new Map(); // account → Set of entries

  function add(account, session, end) {
    if (!account || !session) return () => {};
    const entry = { account, session, end };
    for (const [map, key] of [[bySession, session], [byAccount, account]]) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(entry);
    }
    return () => forget(entry);
  }
  function forget(entry) {
    for (const [map, key] of [[bySession, entry.session], [byAccount, entry.account]]) {
      const set = map.get(key);
      if (!set) continue;
      set.delete(entry);
      if (!set.size) map.delete(key);
    }
  }
  function endAll(set) {
    if (!set) return 0;
    const entries = [...set];
    for (const entry of entries) {
      forget(entry);
      try { entry.end(); } catch { /* it was closed already */ }
    }
    return entries.length;
  }
  return {
    add,
    endSession: (session) => endAll(bySession.get(session)),
    endAccount: (account) => endAll(byAccount.get(account)),
    count: () => [...byAccount.values()].reduce((n, set) => n + set.size, 0),
  };
}

module.exports = { create };
