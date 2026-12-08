// The words of the screen viewer (screen/viewer.html, ADR 279) in the account's language (ADR 108): the viewer is a page
// of its own, with no dictionary, so botdot writes its words into the page it serves, and the notes it shows in the
// frame while the computer is off. The language is the account's (Settings), as for every other page.
const { tr } = require('./i18n');
const screenDrop = require('./screen-drop');

// By state (the names the page tells its frame): the words the viewer says; then the words of its controls.
const words = (lang) => ({
  starting: tr(lang, 'Starting the computer…'),
  watching: tr(lang, 'Viewing'),
  control: tr(lang, 'You have control'),
  reconnecting: tr(lang, 'Reconnecting…'),
  off: tr(lang, 'Turned off'),
  // The two buttons that are there while the owner has control, and the name of the menu of keys.
  keyboard: tr(lang, 'Keyboard'),
  keys: tr(lang, 'Keys'),
  // Copy and paste (screen/viewer/clipboard.js, #1734): the chip, and "Type it" with its form.
  copied: tr(lang, "Copied on the bot's screen, tap to copy"),
  typeIt: tr(lang, 'Type it'),
  typeText: tr(lang, "Text to type on the bot's screen"),
});

// The notes of a frame whose computer is off or whose screen failed.
// `awaySince`: when the own PC went away ("2026-12-08 09:15 UTC", or '' when unknown), for the note of a PC that is away.
const notes = (lang, awaySince = '') => ({
  start: tr(lang, "This bot's screen starts when it first uses its computer."),
  off: tr(lang, "This bot's computer is turned off."),
  failed: tr(lang, "This bot's screen couldn't be shown. Try again in a moment."),
  // The screen of an own PC whose connector is older than botdot needs (#2125): the owner runs the PC's line again.
  // An own PC that is away (#2125): said as it is, never as a computer that is turned off.
  away: awaySince
    ? tr(lang, "Your own PC is away since {since}. Its screen can't be shown now.", { since: awaySince })
    : tr(lang, "Your own PC is away. Its screen can't be shown now."),
  old: tr(lang, 'The connector on your own PC is older than this botdot needs. Run the line from Settings → Computer on the PC again to update it.'),
});

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The viewer's page for `lang`, for the bot `botId` ({ boat }: its computer is on boat.dev): its {lang}, {title},
// {words} and {drop} filled.
function page(html, lang, botId, { boat = false } = {}) {
  return html
    .replace('{lang}', () => escape(lang))
    .replace('{title}', () => escape(tr(lang, 'Screen')))
    .replace('{words}', () => escape(JSON.stringify(words(lang))))
    .replace('{drop}', () => escape(screenDrop.data(lang, botId, { boat })));
}

module.exports = { page, notes, words };
