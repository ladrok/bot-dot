// Which saved login a save of a site, a username and a type lands on (#1818). One rule, for both stores' upsert and for
// the login request's `replaces` (lib/routes/vault.js), so what a card names and what a save changes cannot differ.
const { itemType } = require('./vault-item-types');

const lower = (s) => String(s || '').toLowerCase();

// The first of `entries` (logins, in the store's order, each with `site`, `username` and `type`) that a save of `site`
// (already as the store normalizes it), `username` and `type` updates; undefined when it adds a new item. The username
// says which, without regard to case, of whatever type, and the whole store is looked at, whoever the login is shared
// with. Without a username only the site says which item is meant, and a host can hold several secrets: a save that
// names a type then matches only an item of that type, so a key saved beside an API token is a second item.
function findLogin(entries, { site, username, type }) {
  const want = lower(username);
  return entries.find((e) => e.site === site && lower(e.username) === want && (want || type === undefined || itemType(e.type) === type));
}

module.exports = { findLogin };
