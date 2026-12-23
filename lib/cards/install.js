// Cards for something to install (lib/cards/index.js says what each entry is): a skill, from a link or written by a bot or
// the Chief's memory review, and a tool on the botdot server for one bot.
const { linkParts } = require('../tools-link');
const { tr } = require('../i18n');
const { oneLine, listed, around, sizeText, refusal } = require('./words');

const toolSource = (lang) => tr(lang, "botdot's registry (conda-forge), checksum verified");
// A tool from a link: what the card warns of, in the owner's words (their test of Milestone 4, TOOL-010), and
// what it says of the program in place of the registry's summary.
const linkWarning = (lang) => tr(lang, 'Not from the approved list. Make sure you trust the source.');
const linkUnchecked = (lang) => tr(lang, 'botdot has not checked what this program does.');

// The owner's yes on a skill a bot wrote after it read content from others (`written`, ADR 015). What held when
// the bot wrote it must still hold: the name is free or the skill is still that bot's, and still with it.
function approveWritten(a, on) {
  const bot = on.B.bots.get(a.botId);
  if (!bot) { on.asks.take(a.id); throw refusal(404, 'That bot is gone.'); }
  const existing = on.B.skills.read(a.written.name);
  if (existing && (existing.createdBy !== `bot:${bot.id}` || !bot.skills.includes(existing.name))) throw refusal(409, `A skill called "${a.written.name}" is there now and is not this bot's to change. Decline this one.`);
  const saved = on.writeSkill(bot, a.written);
  on.asks.take(a.id);
  return { ok: true, skill: saved.name };
}

const KINDS = {
  // { botId|null (the Chief), forBots, url, skill: { name, description, files }, reason }: a skill from a link.
  // A skill the bot wrote itself after its run read content from others (ADR 015) has no link: { botId, forBots: [botId],
  // url: '', written: { name, description, instructions, reason, runId }, skill, reason }. One card per bot and name: written
  // again while it waits, the card holds the newer text. It keeps no `runs`: the run that wrote it went on, and the yes
  // saves the skill and starts nothing. The card gets the text to read (`skill.instructions`); the feed's entry does not.
  skill: {
    view: () => ({}),
    text(a, { lang }) {
      // A proposal of the Chief's memory review (lib/chief-review.js): a skill from notes, or a bot's skill for others.
      if (a.written?.from === 'review') {
        const names = listed((a.written.names || []).map((n) => oneLine(n)), lang);
        return around(a.written.name, (name) => (a.written.share ? tr(lang, 'Proposes giving the skill “{name}” to {bots}', { name, bots: names }) : tr(lang, 'Proposes a skill for {bots}: “{name}”', { name, bots: names })));
      }
      if (a.written) return around(a.skill?.name, (name) => (a.skill?.exists ? tr(lang, 'Wants to change its skill “{name}”', { name }) : tr(lang, 'Wants to keep a skill it wrote: “{name}”', { name })));
      return around(a.skill?.name, (name) => tr(lang, 'Asks to install the skill “{name}”', { name }));
    },
    same: (a, ask) => a.url === ask.url && (a.written?.name || '') === (ask.written?.name || ''),
    chatCounts: true,
    again: (a, ask) => !!ask.written && !!Object.assign(a, { written: ask.written, skill: ask.skill, reason: String(ask.reason || '').trim().slice(0, 300) }),
    no(a, on) {
      const answer = on.decline(a);
      if (on.chiefReview.fromReview(a)) on.chiefReview.declined(a); // the review does not propose it again
      return answer;
    },
    grants: (a, lang) => [tr(lang, 'use the skill “{name}”', { name: oneLine(a.skill?.name) })],
    done(a, { name: clip, lang }) {
      const v = { name: clip(a.skill?.name) };
      return { approved: tr(lang, 'Approved: the skill “{name}”.', v), declined: tr(lang, 'Declined: the skill “{name}”.', v), done: tr(lang, 'The skill “{name}” is installed.', v) };
    },
    onCard: (a) => !!a.written, // MEM-010: the card shows its text, which a notification's one line cannot
    // The card says that a bot wrote it, and has the text a yes would save: what the owner approves, the owner can read.
    shown: (a) => (a.written ? { ...a, written: true, skill: { ...a.skill, instructions: a.written.instructions } } : a),
    async yes(a, body, on) {
      if (on.chiefReview.fromReview(a)) {
        const done = on.chiefReview.approve(a); // it does what the card says, or 409 when that changed since (#117)
        on.asks.take(a.id);
        return { ok: true, ...done };
      }
      if (a.written) return approveWritten(a, on);
      const p = await on.B.skills.previewImport(a.url); // fresh: what's there now (if this fails, the card stays)
      const skill = on.B.skills.confirmImport(p.id);
      const taken = on.asks.take(a.id); // as it is now: another ask of the same run may have been answered while GitHub was read
      on.attachSkill(skill.name, [...(a.forBots || []), ...(a.botId ? [a.botId] : [])].filter((id) => on.B.bots.get(id)));
      return { ok: true, skill: skill.name, ...on.carryOnAfter(taken, true) };
    },
  },
  // { botId, tool: { name, version, summary, source, platform, size, list }, reason, askedBy, chatId }: one card per bot and tool.
  // A tool from a link has no list: its source is { type: 'link', url, sha256, command, from: 'owner' | 'chief' }. Its install
  // tells the Chief by itself (lib/tools.js), so a yes starts nothing here.
  tool: {
    view(a, { botName, lang }) {
      // The wording of the approved prototype (Milestone 4).
      const t = a.tool;
      const asked = a.askedBy && a.askedBy !== 'chief' ? tr(lang, '{bot} asked the Chief', { bot: botName }) : tr(lang, 'asked by the Chief');
      const version = { label: tr(lang, 'Version'), value: t.replaces ? tr(lang, '{version} (now {before})', { version: t.version, before: t.replaces }) : t.version };
      const why = a.reason ? tr(lang, 'Why: {reason}', { reason: a.reason }) : '';
      const runsAs = { label: tr(lang, 'Runs as'), value: tr(lang, '{bot} only', { bot: botName }) };
      if (t.source?.type === 'link') {
        // A tool from a link: the warning, whose link it is, and the facts the owner can check it by.
        const { source, file } = linkParts(t.source.url);
        return {
          title: tr(lang, 'Install {tool} for {bot}?', { tool: t.name, bot: botName }),
          meta: `${t.source.from === 'owner' ? tr(lang, 'from a link you gave') : tr(lang, 'from a link the Chief proposed')} · ${asked}`,
          body: [[t.summary ? tr(lang, '{summary}, as described on its page.', { summary: t.summary }) : '', linkUnchecked(lang)].filter(Boolean).join(' '), why].filter(Boolean).join('\n\n'),
          warning: linkWarning(lang),
          facts: [
            ...(t.version ? [version] : []),
            { label: tr(lang, 'Source'), value: source },
            { label: tr(lang, 'File'), value: file },
            { label: tr(lang, 'Checksum'), value: `sha256 ${t.source.sha256.slice(0, 4)}…${t.source.sha256.slice(-4)}` },
            { label: tr(lang, 'Size'), value: sizeText(t.size) },
            runsAs,
          ],
        };
      }
      return {
        title: tr(lang, 'Install {tool} for {bot}?', { tool: t.name, bot: botName }),
        meta: asked,
        body: [t.summary, why].filter(Boolean).join('\n\n'),
        facts: [
          version,
          { label: tr(lang, 'Source'), value: toolSource(lang) },
          { label: tr(lang, 'Size'), value: sizeText(t.size) },
          runsAs,
          { label: tr(lang, 'Stays'), value: tr(lang, 'across botdot updates') },
        ],
      };
    },
    text: (a, { lang }) => around(a.tool?.name, (name) => (a.tool?.source?.type === 'link' ? tr(lang, 'Asks to install {name} from a link', { name }) : tr(lang, 'Asks to install {name}', { name }))),
    same: (a, ask) => a.tool.name === ask.tool.name,
    no: (a, on) => on.decline(a, () => on.tools.decline(a)),
    holds: (a) => [{ tool: a.tool.name }],
    onCard: (a) => a.tool.source?.type === 'link', // its card has the warning, whose link it is, the address and the checksum (the owner's decision of 2026-10-03)
    startsNothing: () => true,
    brief: (a) => ({ tool: a.tool.name }),
    // Its pinned list stays on the server: the card shows how many packages it is, not which.
    shown: (a) => (a.tool.list ? { ...a, tool: { ...a.tool, list: undefined, packages: a.tool.list.length } } : a),
    // The card is answered now; the install goes on by itself and its result reaches the Chief chat that asked.
    yes(a, body, on) { on.tools.approve(a); return { ok: true, installing: true }; },
  },
};

module.exports = { KINDS };
