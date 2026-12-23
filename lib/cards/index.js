// Every kind of card a bot or the Chief puts in Needs you (ADR 372), each defined once: what it says, when two are the same
// card, what a no holds back, and what the owner's yes does. Storing a card, putting several of one run on one card, and
// what carries on after a yes are the same for all of them: lib/asks.js. A new kind is one entry in the
// file it belongs to; test/card-kinds.test.js checks that the entry says all it must.
//
// An entry. Every kind has:
//   view(a, { botName, appName, short, lang, botNameOf, now })  what its card shows, as data the apps only draw (ADR 003).
//       short: for the feed's entry, where a long value is cut. {} for a kind whose card the apps word themselves
//   text(a, { appName, lang })  the one line its notification says
//   same(a, ask)  whether `ask`, of this kind and bot, is the card `a` that waits already
//   yes(a, body, on), no(a, on)  what the owner's answer does: the answer's body, or an error with its `status`. body: as
//       POST /api/asks/:id has it ({ yes, always }). on: what lib/routes/asks.js hands in (`on.decline(a)`, the plain no)
// and, where it differs from most:
//   shown(a, lang)        what the apps may have of it, where the card holds more (a secret, a pinned list)
//   brief(a, view, lang)  what its feed entry has beyond every card's
//   byName                listed only for an app that asks for the kind by its name (`?vault-switch=1`): one from before it
//                         would draw it as a skill to install, with a yes that does it unseen
//   onCard(a)             its yes is given on the card alone, never from a notification, whose one line hides what it does
//   own(a)                "Allow all" never gives its yes: the owner's own, on its own buttons, or more than a card can show
//   alone                 it never shares a card with what else its run waits on
//   ringsNow(a), silent   it rings though the Chief writes a brief (somebody waits for it now), or never by itself (ADR 185)
//   waiting(a, { bot, appName })  what a run of its bot is told waits, where that is not `text`
//   grants(a, lang)       what a yes gives the run that waited, each as it stands after "allowed you to"; a prompt has the English
//   done(a, { botName, appName, name, lang })  { approved, declined, done }: the answer as botdot says it in a chat, whole
//                         sentences; `done`, what is true after a yes, is told the Chief in English too (name: clips a chosen name)
//   holds(a)              what a no holds back, as asks-declined.json keeps it: one object per thing
//   again(a, ask)         asked again while it waits, the card takes what changed; whether it did
//   chatCounts            asked again in a Chief chat, the card counts from then. runsCount: from its first run
//   then(a, on, lang), startsNothing(a, bot)  what a yes would start, where the rules of every ask don't say it
//   standsIn(ask, bot), takesOver(a)  a waiting card that already asks for this, and those this one replaces
//   given(a)              every bot has it now, so nobody is asked (ADR 268)
//   withdrawn(a, on)      its bot took it back while its run waited for it (ADR 228)
const KINDS = Object.freeze({
  ...require('./bot').KINDS,
  ...require('./install').KINDS,
  ...require('./actions').KINDS,
  ...require('./passwords').KINDS,
  ...require('./account').KINDS,
});

// The entry of a card, or null for a kind this botdot does not know (a card kept by a newer one): it is drawn bare, can be
// declined, and its yes does nothing.
const kindOf = (a) => (a && Object.hasOwn(KINDS, a.kind) ? KINDS[a.kind] : null);

module.exports = { KINDS, kindOf };
