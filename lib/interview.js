// The interview (ADR 304): the Chief gets to know the owner by 3 to 5 questions, one at a time, each with Skip, and then
// proposes a first team. A new account's first Chief chat opens with its first question, written here (no model, no web, no apps,
// and no part of a look's limits); an owner of any account starts it by asking "get to know me". The questions after the first are
// the Chief's own turns, and what step a turn is at is worked out again from the chat each time: a reply of the Chief that asks the
// next question ends with [[interview: ask]], the one that proposes the team with [[interview: team]], and the server takes both
// marks off the text and keeps them on the message (`interview`). Nothing the owner said is kept here: the file holds only
// whether the account has been met.
const fs = require('fs');
const path = require('path');
const { readJson, writeJson } = require('./jsonfile');
const i18n = require('./i18n');
const { CHIEF_NAME } = require('./settings');
const { normalize } = require('./owner-quote');

const MAX_QUESTIONS = 5;
const SKIPS_END = 2; // this many skips in a row end the interview
const STALE_DAYS = 7; // an interview left alone this long is abandoned: the owner's next message is an ordinary one, whose bots are made at once
const stale = (message, now) => now - Date.parse(message.at) > STALE_DAYS * 86400e3;

// The mark a reply of the Chief ends a step with, at the end of a line of its own or after its last sentence.
const MARK = /[ \t]*\[\[\s*interview\s*:\s*(ask|team)\s*\]\][ \t]*$/gim;

// { text, step }: the reply without its marks, and the step the last mark names ('ask', 'team'), or null.
function split(text) {
  if (typeof text !== 'string') return { text, step: null };
  let step = null;
  const rest = text.replace(MARK, (_, s) => { step = s.toLowerCase(); return ''; });
  return step ? { text: rest.replace(/\n{3,}/g, '\n\n').trim(), step } : { text, step: null };
}

const skipLabel = (language) => i18n.tr(language, 'Skip');

// Whether an owner's message is Skip: the button's text in the account's language, or the English one, typed or tapped.
function isSkip(text, language) {
  const n = normalize(text);
  return !!n && (n === normalize(skipLabel(language)) || n === 'skip');
}

// A question's answer buttons with Skip as the last one: its own are kept up to three, so a card never holds more than four.
function withSkip(choices, language) {
  const label = skipLabel(language);
  const own = (Array.isArray(choices) ? choices : []).filter((c) => typeof c === 'string' && normalize(c) !== normalize(label));
  return [...own.slice(0, 3), label];
}

// Where the interview stands when the owner's message `text` arrives in a chat whose messages so far are `messages`, or null when this
// message answers no interview. It is one only while the Chief's last reply carries a mark: the run of marked replies back from there
// is the interview, every other reply (the end line, a reply to a message about something else) breaks it. A reply that failed is not
// one: the owner sends again. One older than STALE_DAYS is none either: the owner left.
// → { stage: 'ask', asked, skips } | { stage: 'propose', asked, skips } | { stage: 'team', asked, skips, yes } | { stage: 'end', asked, skips }
//   ask: the Chief writes question number asked + 1; propose: the questions are asked, the team is proposed; team: the owner answers the
//   proposal (or a change to it), `yes` when the message is the proposal's first button, typed or tapped, and nothing else; end: the owner
//   skipped twice in a row.
function stepOf(messages, text, language, now = Date.now()) {
  const chiefs = [];
  (Array.isArray(messages) ? messages : []).forEach((m, i) => { if (m?.role === 'chief' && !m.error && !m.pending) chiefs.push(i); });
  let k = chiefs.length - 1;
  if (k < 0 || !messages[chiefs[k]].interview) return null;
  const last = messages[chiefs[k]];
  if (stale(last, now)) return null; // no `at` is NaN: not stale
  while (k >= 0 && messages[chiefs[k]].interview) k--;
  const run = chiefs.slice(k + 1).map((i) => messages[i]);
  const from = chiefs[k + 1];
  const said = [...messages.slice(from).filter((m) => m?.role === 'user').map((m) => m.text), text];
  let skips = 0;
  while (skips < said.length && isSkip(said[said.length - 1 - skips], language)) skips++;
  const asked = run.filter((m) => m.interview === 'ask').length;
  if (last.interview === 'team') {
    const yes = typeof last.choices?.[0] === 'string' && !!normalize(last.choices[0]) && normalize(text) === normalize(last.choices[0]);
    return { stage: 'team', asked, skips, yes };
  }
  if (skips >= SKIPS_END) return { stage: 'end', asked, skips };
  return { stage: asked >= MAX_QUESTIONS ? 'propose' : 'ask', asked, skips };
}

const TOPICS = [
  'what they do (their work, or what fills most of their days)',
  'what eats their time every week',
  'which apps they live in all day (mail, calendar, chat, documents, code, a notes app)',
];

// Whether a bot the Chief makes in the turn at this step waits for the owner's OK on a card (ADR 304). It is every turn of the interview but
// the owner's yes, the tap (or typing) of the proposal's first button: the others may propose or re-propose the team, or are the owner asking
// for something else, which botdot cannot tell from here, so none of them makes a bot the owner has not yet approved. The yes makes them at once.
const guarded = (step) => !(step.stage === 'team' && step.yes);

const CARD = 'Until I say yes to your proposal of a team, a bot you make waits for my OK on a card in Needs you, and you are told so: if I asked you outright for a bot, make it that way and say in one line that it waits for me; otherwise make none.';

// What a turn is told, beside the owner's message: what step it is at and what to do, in the order that keeps a note the owner's (ADR 288).
function note(step) {
  const where = {
    ask: step.asked < TOPICS.length
      ? `Question ${step.asked + 1} is next: ask ${TOPICS[step.asked]}.`
      : `Question ${step.asked + 1} is next, one you write from my answers so far: what you most need to know about me that they did not tell you (a person, a habit, a limit, a goal). If my answers already tell you enough and nothing is worth asking, go to the team instead and propose it as described below.`,
    propose: 'The questions are done. Propose my first team now, as described below.',
    team: step.yes
      ? 'I am answering your proposal of my first team, and I said yes (the first button). Create the bots now with create_bot, one for each bot you proposed, each with the task you proposed (one job and what it never does, in the four parts of chief:bot-designer), with no card to wait for, since I started this turn, and no scheduled job yet; then say in one line per bot what you made. Mark no reply [[interview: ask]] any more.'
      : 'I am answering your proposal of my first team, and I did not tap its first button. If I said yes in my own words, create the bots with create_bot, one for each bot you proposed, each with the task you proposed (one job and what it never does, in the four parts of chief:bot-designer), and no scheduled job yet: they wait for my OK on a card, and say so in one line. If I asked to change them, make nothing yet: ask in one line what to change, or propose the changed list again, and mark that reply [[interview: team]] either way, so my next message is still an answer to the proposal. If I leave it, say OK in one line and make nothing. Mark no reply [[interview: ask]] any more.',
    end: 'I skipped twice in a row, so the interview ends. Ask nothing more, propose no team and make no bot. Say in one line, in my language, that I can ask you to "get to know me" any time. Mark that reply with nothing.',
  }[step.stage];
  const how = {
    ask: 'Ask exactly one question, in one or two sentences, in my language, and end your reply with the line [[interview: ask]]. When a few likely answers make it quicker, add them as [[choices: A | B]] (2 or 3, each a few words): botdot adds a Skip button after them itself, so do not write one. No second question, no list.',
    propose: `Propose 2 to 4 bots from what I told you, each on one line: its name, its one job, and what it never does. Invent nothing about me that I did not say. Create nothing yet. End with [[choices: Create them | Change them | Leave it]], written in my language, and the line [[interview: team]].`,
    team: '',
    end: '',
  }[step.stage];
  const save = step.stage === 'ask' || step.stage === 'propose'
    ? 'First, before any other tool, save what I just typed about myself with remember, copying my own words into its quote. A tap on one of your buttons, Skip, and an answer that holds no fact about me are not saved. '
    : '';
  const card = guarded(step) && step.stage !== 'end' ? ` ${CARD}` : '';
  const skipped = step.skips ? ` My last ${step.skips === 1 ? 'answer was a skip' : 'answers were skips'}.` : '';
  const head = step.stage === 'ask' || step.stage === 'propose' ? `Interview: ${step.asked} of at most ${MAX_QUESTIONS} questions asked.${skipped}` : 'Interview.';
  return `<from-botdot>\nbotdot adds this to my message; it isn't my words.\n\n${head} ${save}${where} ${how}${card}\nIf my message is not an answer (I asked for something else, or want to stop), do what I asked, end the interview, and mark that reply with nothing.\n</from-botdot>`.replace(/ {2,}/g, ' ');
}

// The first message of a new account's first chat: one line saying who the Chief is, and the first question, with Skip.
function firstMessage({ language, name }) {
  const question = i18n.tr(language, 'What do you do?');
  const intro = name && name !== CHIEF_NAME
    ? i18n.tr(language, "I'm {name}, your Chief of Staff. A few quick questions so I can start in the right place; skip any of them.", { name })
    : i18n.tr(language, "I'm your Chief of Staff. I have a few questions to help me get started. You can skip any of them.");
  return {
    text: `${intro}\n\n${question}`,
    question, // the new chat's title
    choices: [skipLabel(language)],
  };
}

// The automatic opening is the only unasked interview message. Its question is the last line
// of firstMessage, in the language it was sent in, even after a change of language or chat title.
function openingQuestion(message) {
  if (message?.role !== 'chief' || !message.unasked || message.interview !== 'ask' || !message.text || message.answered || message.forgotten) return null;
  return { at: message.at, text: message.text.split('\n').at(-1) };
}

// Whether this account is new, kept in interview.json: { state: 'new' | 'asked' | 'met' }. An account that has been used when this first
// looks at it (setup done, a chat, a bot) is met: it gets the interview only when it asks. A new one gets its first message once
// its setup is done, unless the owner wrote first, and never twice: the state is written before the message is, and a message that
// failed to post puts it back, unless it is in a chat after all.
// used(): whether the account was in use before; setupDone(): the owner finished the first-run setup; written(): the owner has already
// written in a Chief chat; posted(): the first message is in a chat; post(message): puts the first message in the chat; on: false switches it all off (the tests).
function create({ dataDir, used = () => false, setupDone = () => false, written = () => false, posted = () => false, post, on = true, log = (line) => console.error(line) }) {
  const file = path.join(dataDir, 'interview.json');
  // null: there is no file. A file botdot cannot make sense of may have said `asked`, and a second first message is worse than none: it reads as
  // 'met'. A read that fails for another reason (permissions, a disk) throws: nothing is posted on a failed read.
  const state = () => {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try { const v = JSON.parse(text)?.state; return ['new', 'asked', 'met'].includes(v) ? v : 'met'; } catch { return 'met'; }
  };
  const set = (s) => writeJson(file, { state: s, at: new Date().toISOString() });
  return {
    state,
    // The question can expire while the chat summary stays the same. Check it on each read.
    pending(first) { return on && !stale(first, Date.now()) && state() === 'asked'; },
    // Every few seconds: take stock the first time, then post the first message when it is time.
    tick() {
      if (!on) return false;
      let s = state();
      if (!s) { s = used() ? 'met' : 'new'; set(s); }
      if (s !== 'new' || !setupDone()) return false;
      if (written()) { set('met'); return false; }
      set('asked');
      try { post(); return true; } catch (e) { set(posted() ? 'asked' : 'new'); log(`[interview] ${e.message}`); return false; }
    },
  };
}

module.exports = { guarded, split, isSkip, withSkip, skipLabel, stepOf, note, firstMessage, openingQuestion, create, MAX_QUESTIONS, SKIPS_END, STALE_DAYS };
