// Which model, provider and reasoning level each bot, the Chief, the account default and the background calls run on
// (#1684, ADR 267): what a run would use now, as settings resolves it (forBot, forChief, forHelper), not the saved field,
// so a model whose provider was removed shows the one it really runs on. The Chief reads it (mcp-server.js models_in_use).
// Words for the owner only: never a key, an address or a price.
const groupRouter = require('./group-router');
const groupNotes = require('./group-notes');
const wakeGate = require('./wake-gate');
const followUp = require('./follow-up');
const shadow = require('./shadow');
const companyTeam = require('./company-team');
const { HELPER_MODEL } = require('./helper-model');
const agyGoogle = require('./agy-google');

// The short calls that botdot makes on its own, each with what it is for and `model()`, the model the call asks right now
// (the machine's BOT_DOT_*_MODEL override applied, read through the module's own expression; a small Claude one for
// most: forHelper turns it into the owner's background model when one is chosen, ADR 357, else the account default's
// provider's small model, ADR 255). `on` leaves out one that is off.
// `tries`: the calls the admin's Jev (group router setting) is asked first for.
// `ask`: how the call names itself (lib/dresser.js askClaude), which says what it needs when Google is the only connection that works.
const BACKGROUND = [
  { what: 'Who a group message is for', ask: 'who a group message is for', model: groupRouter.modelOf, on: groupRouter.on, jev: true },
  { what: "A group's notes", ask: "for the group's notes", model: () => groupNotes.MODEL, on: groupNotes.on },
  { what: 'Whether a note needs a run (the wake gate)', ask: 'whether a note needs a run', model: wakeGate.modelOf, on: wakeGate.on, jev: true },
  { what: 'What a message to a busy bot is', ask: 'what a message to a busy bot is', model: followUp.modelOf, on: followUp.on, jev: true },
  { what: "Whether a shadow script told the same as the AI", ask: 'whether a shadow script told the same', model: () => shadow.MODEL },
  { what: "Explaining an app's error", ask: 'to explain an error', model: () => HELPER_MODEL },
  { what: "A project's team proposal", ask: 'about the team', model: () => companyTeam.MODEL },
];

// bots: the account's bots; reviewModel: the memory review's saved model (lib/memory.js reviewSettings).
// googleOnly(): whether the account default or the Chief is on a Google model and Claude, where the short calls then go, does not work (bots.js shortCallsStranded). botdot never runs those on the
// Antigravity CLI (Google's terms, ADR 358), so each call that would go to Claude says what it needs, in the owner's language. One the
// owner's background model of another connection takes (ADR 357) runs there, and needs nothing.
function build({ settings, bots, reviewModel, router = groupRouter.config().router, lang = 'en', googleOnly = () => false }) {
  const describe = settings.describer(lang);
  const s = settings.get();
  const level = (model) => (settings.supportsEffort(model) ? 'medium' : '');
  const needs = (run, ask) => (googleOnly() && settings.connectionOf(run.model) === 'claude' ? { needs: agyGoogle.backgroundNeeds(lang, ask) } : {});
  const helper = (model, effort = '', ask = '') => {
    const run = settings.forHelper({ model, effort });
    return { ...describe(run), ...needs(run, ask) };
  };
  return {
    accountDefault: describe(settings.forBot({ model: s.defaultModel, effort: s.defaultEffort }), { saved: s.defaultModel }),
    chief: describe(settings.forChief(), { saved: s.chiefModel }),
    bots: bots.map((b) => ({ id: b.id, name: b.name, ...describe(settings.forBot(b), { saved: b.model }) })),
    background: [
      ...BACKGROUND.filter((c) => !c.on || c.on()).map((c) => ({ for: c.what, ...helper(c.model(), '', c.ask), ...(c.jev && router === 'jev' ? { triedFirst: 'Jev on OpenRouter, which the admin chose for this machine' } : {}) })),
      { for: "Each bot's weekly memory review, and the Chief's", ...helper(reviewModel, level(reviewModel), 'to review memory') },
    ],
    note: `${settings.backgroundChoice()
      ? 'Background calls that ask for a small model run on the background model the owner chose in Settings → Models (also when Jev is not chosen or does not answer).'
      : 'Background calls follow the account default\'s provider: a small Claude model they ask for runs as that provider\'s small model.'} A reasoning level of "the model's own" means none is sent.`,
  };
}

module.exports = { build, BACKGROUND };
