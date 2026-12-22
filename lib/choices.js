// Quick answers: when a reply ends with a question the owner can answer in a word or two ("Should I
// send it?"), the bot (or the Chief) adds a last line [[choices: Yes | No]]. botdot takes it off the
// text and the chat shows the choices as buttons under the reply, so the owner taps instead of typing.
// Several questions at once go as one last line each, [[ask: …]]: the chat shows them as a card under
// the reply, each with its own box, and sends the answers back as one message. A question of the card that is
// answered with one of a few words gets them after it, [[ask: Send it now? | Yes | No]]: they stand under its box as
// buttons that fill it. A plain yes / no question the bot left without them gets the yes and the no of its language.

const NOTE =
  'When your reply ends with a question the owner can answer with one of a few short choices (above all yes / no), ' +
  'add one last line: [[choices: Yes | No]]. Write the choices in the language of your reply (e.g. [[choices: Tak | Nie]]), ' +
  '2 to 4 of them, each a few words that make sense sent back to you as the answer (e.g. [[choices: Send it | Change it first | Cancel]]). ' +
  'Only for a real question to the owner, never for open questions; the line is shown as buttons, not as text. ' +
  'The yes of a yes / no question starts with the word for yes (Yes, Tak, Ja) and is drawn in your colour.\n' +
  'When you need to ask the owner two or more questions at once, don\'t write them in the reply: end it with one line per question, ' +
  '[[ask: Which account should I send it from?]], 2 to 6 of them, each a whole question that makes sense on its own. ' +
  'When a question can be answered with one of a few short choices (above all yes / no), put them after it: [[ask: Should I redirect www to the main domain? | Yes | No]], in the language of your reply ([[ask: Przekierować www? | Tak | Nie]]). ' +
  'The owner sees them as a card with a box under each (and the choices as buttons that fill it), and their answers come back as one message with each question, then "→" and its answer ("→ –" means they skipped it). ' +
  'Don\'t add [[choices: …]] to such a reply.';

// Proactive, within bounds (#343): check what can be checked, name the next step, and offer to take it once, as one
// Yes/No question. Told to a bot in its own chat and to the Chief; a "No" in the chat is never offered again.
const OFFER =
  'Before you answer, check what you can check quickly with your connected apps and tools, only by reading (did the boarding pass arrive in the mail, was the reply already sent, is the invoice paid), and say what you found. ' +
  'When your answer has a deadline, a time window or something still open, say in one or two lines what the owner should do and when. ' +
  'When you can take that next step for them (a reminder with remind_me, a check at a later time, a draft), end your reply with one short question that offers exactly that one thing, and [[choices: …]] with a yes that names it and a no (e.g. [[choices: Yes, at 13:20 | No]]). ' +
  'At most one offer per reply, only when there is a date, a deadline or something open, never for small talk or a plain answer. ' +
  'Never offer again what the owner turned down in this chat, nor what is listed under "Offers the owner said no to" (what they declined in the last 90 days from you, the Chief or another bot); when they say they never want that kind of offer, save it as a note. ' +
  'A yes to your offer is the owner asking for it: do it then, and confirm in one line with the day and time in words. ' +
  'When the next step waits for something outside that botdot can read (a pull request merged or its checks done, a page that changes, a mail from someone), set watch yourself, without offering it: you are started the moment it happens.';

// A choices line is a line of its own, mostly the last; text the bot wrote after it (a note it saved, #38) stays text.
// One the bot put at the end of its question's line ("Send it? [[choices: Yes | No]]") counts too: its words stay.
const RE = /^([^\n]*?)[ \t]*\[\[\s*choices\s*:([^\]\n]*)\]\][ \t]*$/gim;
// An ask line is a line of its own made of one or more [[ask: …]], mostly at the end; text after them (a note the bot
// saved) stays text. A marker inside a sentence is no question: only its words stay, never the brackets.
const ASK_LINE = /^[ \t]*\[\[\s*ask\s*:(.*)\]\][ \t]*$/i;
const ASK_INLINE = /\[\[\s*ask\s*:\s*(.*?)\s*\]\]/gi;
const MAX_QUESTIONS = 6;

// The choices of a marker, "Yes | No": 2 to 4 short ones, else null.
function picks(said) {
  const found = [...new Set(String(said).split('|').map((c) => c.trim().replace(/^["']|["']$/g, '')).filter((c) => c && c.length <= 40))].slice(0, 4);
  return found.length >= 2 ? found : null;
}

// The yes and the no of a plain yes / no question the bot gave no choices: one that opens with the word that makes
// it one ("Czy …", "Should I …", "Soll ich …") and offers no either-or ("… or …", "… czy …"). null for any other.
const YES_NO = [
  { opens: /^czy\s/i, or: /\s(czy|albo|lub)\s/i, yes: 'Tak', no: 'Nie' },
  { opens: /^(should|shall|do|does|did|can|could|will|would|is|are|was|were|have|has|may|must|am)\s/i, or: /\sor\s/i, yes: 'Yes', no: 'No' },
  { opens: /^(soll|sollen|darf|dürfen|kann|können|möchtest|möchten|willst|wollen|ist|sind|hast|haben)\s/i, or: /\soder\s/i, yes: 'Ja', no: 'Nein' },
];
function yesNo(q) {
  const t = String(q).trim();
  if (!/[?？]["'”’»)\]]*$/.test(t.replace(/\s*\([^)]*\)$/, ''))) return null;
  const l = YES_NO.find((x) => x.opens.test(t) && !x.or.test(t));
  return l ? [l.yes, l.no] : null;
}

// One question of a card, "Send it? | Yes | No": { q, choices } (choices null when it has none of its own and is no
// plain yes / no question).
function question(said) {
  const [q, ...rest] = said.split('|');
  return { q: q.trim(), choices: picks(rest.join('|')) || yesNo(q) };
}

// { text, choices, questions, questionChoices? }: the reply without those lines, its choices and its questions (null
// when there are none); questionChoices, only with questions of which one has choices: the choices of each, or null.
function split(text) {
  if (typeof text !== 'string') return { text, choices: null, questions: null };
  let rest = text.trimEnd();
  let choices = null;
  // Every choices line leaves the text, and the last one gives the buttons.
  const takeChoices = () => {
    const m = [...rest.matchAll(RE)].at(-1);
    if (!m) return false;
    choices = picks(m[2]);
    const parts = rest.split(RE); // split also returns each line's captured words before the marker and its choices
    const kept = [];
    for (let i = 0; i < parts.length; i += 3) {
      const before = parts[i + 1]?.trim();
      kept.push(parts[i] + (before ? before : ''));
    }
    rest = kept.map((part) => part.replace(/^(?:[ \t]*\n)+/, '').trimEnd()).filter(Boolean).join('\n\n');
    return true;
  };
  const had = takeChoices();
  // The text in blocks: runs of plain lines, and each ask line as the questions on it.
  const blocks = [];
  let plain = [];
  const flush = () => { const t = plain.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd(); if (t) blocks.push(t); plain = []; };
  for (const l of rest.split('\n')) {
    const m = l.match(ASK_LINE);
    if (!m) { plain.push(l); continue; }
    flush();
    blocks.push(m[1].split(/\]\]\s*\[\[\s*ask\s*:/i).map(question).filter((x) => x.q)); // two on one line
  }
  flush();
  const all = new Map(); // a question asked twice is one
  for (const x of blocks.filter(Array.isArray).flat()) if (!all.has(x.q)) all.set(x.q, x);
  const asked = [...all.keys()];
  const inline = /\[\[\s*ask\s*:/i.test(rest);
  if (!asked.length && !inline) return { text: had ? rest : text, choices, questions: null };
  // One question is no card, and a card holds 6: the rest stay in the reply as text, where they were.
  const questions = asked.length >= 2 ? asked.slice(0, MAX_QUESTIONS) : null;
  const shown = new Set(questions);
  rest = blocks.flatMap((b) => (Array.isArray(b) ? b.filter((x) => !shown.has(x.q)).map((x) => x.q) : [b])).join('\n\n')
    .replace(ASK_INLINE, (_, q) => q.split('|')[0].trim());
  const out = { text: rest, choices: questions ? null : choices, questions };
  const each = questions?.map((q) => all.get(q).choices);
  if (each?.some(Boolean)) out.questionChoices = each;
  return out;
}

const { normalize } = require('./owner-quote');

// Put a card of questions on a run or a message: its `questions`, and `questionChoices` when one of them has choices.
// A new card replaces the old one whole: choices of the old one never stay on the new one's questions.
function ask(target, answer) {
  if (!answer?.questions) return target;
  target.questions = answer.questions;
  if (answer.questionChoices) target.questionChoices = answer.questionChoices; else delete target.questionChoices;
  return target;
}

// Whether a message is the answers of a card of questions as the apps send them: each question, then "→" and its answer.
const answersCard = (questions, text) => questions.every((q) => String(text || '').includes(`${q}\n→ `));
// What a turn after a reply with a card of questions is told when the card is closed now (the apps draw a card under
// the newest reply only, and the questions as text once it is not): '' when that reply had no card, or when the
// message is its answers. Said so that the turn asks again rather than points the owner back to a card that is gone.
function closedCardNote(previous, text) {
  const questions = Array.isArray(previous?.questions) ? previous.questions.filter((q) => typeof q === 'string' && q.trim()) : [];
  if (!questions.length || answersCard(questions, text)) return '';
  return `The card of questions under your previous reply (${oneLine(questions.join(' | '))}) is closed now: the owner can no longer answer on it, and sees those questions only as text under that reply. What the message below does not answer is unanswered: when you still need it, ask it again on a new card, and never point the owner back to the old one.`;
}

// Whether a run's or a message's reply holds a question: answer buttons or a card of questions.
const holds = (reply) => !!(reply?.choices?.length || reply?.questions?.length);

const LINE_MAX = 200;
const oneLine = (t) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > LINE_MAX ? `${t.slice(0, LINE_MAX)}…` : t; };
// The question of a reply that holds one, in one line (docs/api.md, "A bot that asks"): of a card its first
// question, with " (+2 more)" when there are more; of answer buttons the last sentence of the reply that ends in
// a question mark, else the reply's last line. A reply that is only its buttons has them as its line.
function line(reply) {
  if (reply.questions?.length) return oneLine(reply.questions[0]) + (reply.questions.length > 1 ? ` (+${reply.questions.length - 1} more)` : '');
  const lines = String(reply.result ?? reply.text ?? '').split('\n').map((l) => l.replace(/^[\s>#*_-]+/, '').replace(/[\s*_]+$/, '')).filter(Boolean);
  const sentences = lines.flatMap((l) => l.split(/(?<=[.!?…？。！])\s+/));
  const asked = sentences.filter((x) => /[?？]["'”’»)\]]*$/.test(x)).at(-1);
  return oneLine(asked || lines.at(-1) || (reply.choices || []).join(' / '));
}

// A reply's questions as text, for a reader who gets no buttons: the Chief, for a run it started (bots.js).
// `answer` is what split returned.
function asText(answer) {
  const asked = answer.questions ? `Questions:\n${answer.questions.map((q, i) => `- ${q}${answer.questionChoices?.[i] ? ` (${answer.questionChoices[i].join(' | ')})` : ''}`).join('\n')}` : answer.choices ? `Possible answers: ${answer.choices.join(' | ')}` : '';
  return asked ? [answer.text, asked].filter(Boolean).join('\n\n') : answer.text;
}

// The yes among answer buttons, drawn in the bot's colour (docs/api.md, "yes"): the one choice whose first word says
// yes, or, of two, the one beside the only no ("Send it | Cancel"). -1 when none or more than one says yes.
// The words of many languages, and those of each offered language's lib/i18n/<code>/phrases.json (yes, no; ADR 280).
// Lowercase the same in every locale: a Turkish "İ" lowercases to "i" plus a combining dot (U+0307), folded back to "i".
const lower = (s) => String(s).toLowerCase().replace(/i\u0307/gu, 'i');
const fromPhrases = (kind) => require('./i18n/phrases').list(kind).map(lower);
const BUILT_IN_YES = ['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'please', 'go', 'do', 'ja', 'jawohl', 'gerne', 'klar', 'oui', 'sí', 'si', 'sì', 'sim', 'claro', 'certo', 'da', 'да', 'так', 'ano', 'áno', 'igen', 'kyllä', 'joo', 'evet', 'はい', '是', '好', '好的', '네', '예', 'نعم', 'כן'];
const BUILT_IN_NO = ['no', 'nope', 'nah', 'not', 'never', 'cancel', 'skip', 'later', 'stop', "don't", 'dont', 'nein', 'nicht', 'non', 'nee', 'nej', 'nei', 'ei', 'ne', 'nem', 'не', 'нет', 'ні', 'hayır', 'いいえ', '不', '不要', '아니', '아니요', 'لا', 'לא'];
const YES = new Set([...fromPhrases('yes'), ...BUILT_IN_YES]);
const NO = new Set([...fromPhrases('no'), ...BUILT_IN_NO]);
// A word ends at any space or punctuation of Unicode, the full-width ones of Japanese, Chinese and Korean included
// ("はい、送信", "是，发送"), but not at an apostrophe: "don't" is one word.
const WORD_END = /(?:[\s\p{Z}]|(?!['’])\p{P})+/u;
// "Not now" is a no in every language, also where its first word is none ("Ahora no", "Şimdi değil", "暂不"; #2576).
const i18n = require('./i18n');
const NOT_NOW = new Set(i18n.offered().map((lang) => lower(i18n.tr(lang, 'Not now'))));
const firstWord = (c) => lower(String(c).trim()).split(WORD_END).find(Boolean) || '';
function yesOf(choices) {
  if (!Array.isArray(choices) || choices.length < 2) return -1;
  const words = choices.map(firstWord);
  const yes = words.flatMap((w, i) => (YES.has(w) ? [i] : []));
  if (yes.length) return yes.length === 1 ? yes[0] : -1;
  const no = words.flatMap((w, i) => (NO.has(w) || NOT_NOW.has(lower(String(choices[i]).trim())) ? [i] : []));
  return choices.length === 2 && no.length === 1 ? 1 - no[0] : -1;
}

// What of the owner's message to a question of the Chief's is theirs (ADR 288). `asked` is the Chief's message with its
// buttons (`choices`) or its card (`questions`, with `questionChoices`). A message that equals one of the buttons is a tap:
// the words are the Chief's, not typed. Of a card's answers (each question, then "→" and the answer) the question is the
// Chief's too, and an answer that equals a choice of that question is a tap. { taps, typed }: the texts of the message that
// were taps (a quote found in them is still the Chief's text), and the texts the owner typed ("–", the card's mark for an empty box, is none).
function typedOf(asked, text) {
  const same = (a, b) => normalize(a) === normalize(b);
  const heldBy = (list) => (Array.isArray(list) ? list : []).filter((c) => typeof c === 'string');
  const t = String(text ?? '');
  const questions = heldBy(asked?.questions);
  if (questions.length) {
    const marks = [];
    let at = 0;
    for (const q of questions) {
      const mark = `${q}\n→ `;
      const found = t.indexOf(mark, at);
      if (found < 0) break;
      marks.push({ from: found, start: found + mark.length });
      at = found + mark.length;
    }
    if (marks.length === questions.length) {
      const typed = [];
      const taps = [];
      marks.forEach((m, i) => {
        const answer = t.slice(m.start, i + 1 < marks.length ? marks[i + 1].from : undefined).trim();
        if (heldBy(asked.questionChoices?.[i]).some((c) => same(c, answer))) taps.push(answer);
        else if (answer && answer !== '–') typed.push(answer);
      });
      return { taps, typed };
    }
  }
  const buttons = [...heldBy(asked?.choices), ...(Array.isArray(asked?.questionChoices) ? asked.questionChoices.flatMap(heldBy) : [])];
  if (t.trim() && buttons.some((c) => same(c, t))) return { taps: [t], typed: [] };
  return { taps: [], typed: t.trim() ? [t] : [] };
}

// Put answer buttons on a run or a message: its `choices`, and `yes` when one of them says yes.
function put(target, choices) {
  target.choices = choices;
  const yes = yesOf(choices);
  if (yes >= 0) target.yes = yes; else delete target.yes;
  return target;
}

module.exports = { lower, OFFER, NOTE, split, holds, line, asText, yesOf, put, ask, yesNo, typedOf, closedCardNote, answersCard, BUILT_IN_YES, BUILT_IN_NO };
