// A line botdot writes in a chat itself, for the owner in the account's language and for the Chief in English (#2578): the
// Chief's next prompt quotes the lines it has not read, and what a prompt says does not change with the language.
// words(lang) -> the line. Where the two are the same (English): the line itself. Else a message with both, `told` being the
// Chief's, which the apps are not sent (chief.js sentMessage). chief.js post() and tell() take either.
function notice(lang, words) {
  const [text, told] = [words(lang), words('en')];
  return text === told ? text : { role: 'chief', text, told, notice: true };
}
// A message's line as a prompt quotes it.
const toldText = (m) => m.told || m.text;

module.exports = { notice, toldText };
