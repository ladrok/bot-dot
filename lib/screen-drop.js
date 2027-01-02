// What the screen viewer needs to take a file dropped onto it (#1736, ADR 279): the words of it in the account's
// language, and the size and number the upload route takes (lib/uploads.js). botdot writes it into the page it serves
// (lib/screen-page.js), as it does the words of the states, and hands it to the web page with the address of a Boat PC's
// own stream (#1747, lib/routes/computers.js), which is not botdot's viewer.
const { tr } = require('./i18n');
const uploads = require('./uploads');

// By name (the names screen/viewer/drop.js asks for), with {placeholders} the page fills.
const words = (lang) => ({
  hint: tr(lang, "Drop the file to put it in the bot's folder"),
  watching: tr(lang, 'Take control to drop a file onto the screen.'),
  notice: tr(lang, 'Tap Continue on the notice in botdot first.'),
  sending: tr(lang, 'Sending {name}…'),
  done: tr(lang, "{name} is in the bot's folder."),
  many: tr(lang, "{count} files are in the bot's folder."),
  failed: tr(lang, "{name} didn't go to the bot's folder."),
  big: tr(lang, "{name} is over {mb} MB: it wasn't sent."),
  folder: tr(lang, '{name} is a folder: drop files, not folders.'),
  tooMany: tr(lang, 'Drop at most {count} files at once.'),
});

const config = (lang, botId) => ({ bot: botId, maxBytes: uploads.MAX_BYTES, maxFiles: uploads.MAX_FILES, words: words(lang) });
// The viewer's `data-drop`: the same as JSON.
const data = (lang, botId) => JSON.stringify(config(lang, botId));

module.exports = { config, data, words };
