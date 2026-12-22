// Answer buttons (lib/choices.js): [[choices: …]] leaves the text and becomes buttons.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { split, NOTE, asText } = require('../lib/choices');
const { startServer, makeBot, feed } = require('./helpers');

test('split takes the last line off and returns its choices', () => {
  assert.deepEqual(split('Should I send it?\n\n[[choices: Yes | No]]'), { text: 'Should I send it?', choices: ['Yes', 'No'], questions: null });
  assert.deepEqual(split('Wysłać?\n[[choices: Tak | Nie]]  '), { text: 'Wysłać?', choices: ['Tak', 'Nie'], questions: null });
  assert.deepEqual(split('No question here.'), { text: 'No question here.', choices: null, questions: null });
  assert.equal(split('[[choices: A | B | C | D | E]]').choices.length, 4, 'at most 4');
  assert.equal(split('Pick\n[[choices: Only one]]').choices, null, 'one choice is not a choice');
  assert.equal(split('Mid [[choices: Yes | No]] text').choices, null, 'only as the last line');
  assert.deepEqual(split(null), { text: null, choices: null, questions: null });
});

test('a choices line with text after it still becomes buttons (#38)', () => {
  assert.deepEqual(
    split('Mam zaproponować więcej?\n\n[[choices: Tak, zaproponuj | Nie, na razie wystarczy]]\n\nZapamiętałem: Bart chce przypomnień o otwartych sprawach.'),
    { text: 'Mam zaproponować więcej?\n\nZapamiętałem: Bart chce przypomnień o otwartych sprawach.', choices: ['Tak, zaproponuj', 'Nie, na razie wystarczy'], questions: null },
  );
  assert.deepEqual(split('Send it?\n[[choices: Yes | No]]\nNoted.'), { text: 'Send it?\n\nNoted.', choices: ['Yes', 'No'], questions: null });
  assert.deepEqual(split('Pick\n[[choices: Only one]]\nNoted.'), { text: 'Pick\n\nNoted.', choices: null, questions: null }, 'one choice: no buttons, and the marker is still hidden');
  const two = split('A?\n[[choices: Yes | No]]\nB?\n[[choices: Now | Later]]');
  assert.deepEqual(two, { text: 'A?\n\nB?', choices: ['Now', 'Later'], questions: null }, 'the last one wins and every marker line leaves the text');
});

test('split takes several [[ask: …]] lines off as questions', () => {
  assert.deepEqual(split('A few things first.\n\n[[ask: Which account?]]\n[[ask: Who is in copy? [cc]]]\n'), { text: 'A few things first.', choices: null, questions: ['Which account?', 'Who is in copy? [cc]'] });
  assert.deepEqual(split('[[ask: A?]] [[ask: B?]]').questions, ['A?', 'B?'], 'two on one line');
  assert.deepEqual(split('Hm.\n[[ask: A?]]\n[[ask: B?]]\n[[choices: Yes | No]]'), { text: 'Hm.', choices: null, questions: ['A?', 'B?'] }, 'the card wins over the buttons');
  assert.deepEqual(split('Hm.\n[[choices: Yes | No]]\n[[ask: A?]]\n[[ask: B?]]'), { text: 'Hm.', choices: null, questions: ['A?', 'B?'] });
  assert.deepEqual(split('Hm.\n[[ask: Send it?]]\n[[choices: Yes | No]]'), { text: 'Hm.\n\nSend it?', choices: ['Yes', 'No'], questions: null }, 'one question stays text');
  const many = split(`Hm.\n${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `[[ask: Q${n}?]]`).join('\n')}`);
  assert.equal(many.questions.length, 6, 'at most 6 in the card');
  assert.equal(many.text, 'Hm.\n\nQ7?\n\nQ8?', 'the rest stay in the reply');
  assert.equal(split('[[ask: A?]] and more\n[[ask: B?]]').text, 'A? and more\n\nB?', 'a marker inside a sentence is no question, and no brackets show');
});

test('[[ask: …]] lines with text after them still become a card', () => {
  // The shape of a real reply: a list, two ask lines one under the other, then the note the bot saved.
  const reply = 'Here is what I found:\n\n- **New address:** the admin box has a new address.\n- **Server A:** stopped since Friday; I did not touch it.\n\n'
    + '[[ask: Should I start the service on server A and enable it at boot, or did someone stop it on purpose?]]\n'
    + '[[ask: Should I set up the app on server B now, before you add the DNS record and the API key?]]\n\n'
    + 'I saved the new address and the state of server A.';
  assert.deepEqual(split(reply), {
    text: 'Here is what I found:\n\n- **New address:** the admin box has a new address.\n- **Server A:** stopped since Friday; I did not touch it.\n\nI saved the new address and the state of server A.',
    choices: null,
    questions: ['Should I start the service on server A and enable it at boot, or did someone stop it on purpose?', 'Should I set up the app on server B now, before you add the DNS record and the API key?'],
    questionChoices: [null, ['Yes', 'No']], // the either-or gets none, the plain yes / no its Yes and No
  });
  assert.deepEqual(split('Hm.\n[[ask: A?]]\nNoted.\n[[ask: B?]]'), { text: 'Hm.\n\nNoted.', choices: null, questions: ['A?', 'B?'] }, 'apart, too');
  assert.deepEqual(split('Hm.\n[[ask: Send it?]]\nNoted.'), { text: 'Hm.\n\nSend it?\n\nNoted.', choices: null, questions: null }, 'one question stays text where it was');
  for (const t of ['Hm.\n[[ask: A?]]\n[[ask: B?]]\nNoted.', 'See [[ask: this?]] here.', '[[ask: A?]]\n\nok']) {
    assert.doesNotMatch(split(t).text, /\[\[\s*ask/i, `no raw marker in ${JSON.stringify(t)}`);
  }
});

test('a choices marker at the end of its question\'s line becomes buttons, and its words stay', () => {
  assert.deepEqual(
    split('Czy mam ustawić przekierowanie www na botdot.app? [[choices: Tak, przekieruj | Nie, zostaw]]\n\nUsunąłem stare wpisy.'),
    { text: 'Czy mam ustawić przekierowanie www na botdot.app?\n\nUsunąłem stare wpisy.', choices: ['Tak, przekieruj', 'Nie, zostaw'], questions: null },
  );
  assert.deepEqual(split('Send it? [[choices: Yes | No]]'), { text: 'Send it?', choices: ['Yes', 'No'], questions: null });
});

test('a question of the card has its own choices, and a plain yes / no one gets Yes and No in its language', () => {
  const r = split('Two decisions.\n[[ask: Przekierować www.botdot.app na botdot.app? (polecam tak) | Tak | Nie]]\n[[ask: Czy zgadzasz się na płatności na żywo?]]\n[[ask: Which account?]]\n[[ask: Should I send it now or tomorrow?]]');
  assert.deepEqual(r.questions, ['Przekierować www.botdot.app na botdot.app? (polecam tak)', 'Czy zgadzasz się na płatności na żywo?', 'Which account?', 'Should I send it now or tomorrow?']);
  assert.deepEqual(r.questionChoices, [['Tak', 'Nie'], ['Tak', 'Nie'], null, null]);
  assert.deepEqual(split('[[ask: Soll ich es senden?]]\n[[ask: Do you want a copy? (recommended)]]').questionChoices, [['Ja', 'Nein'], ['Yes', 'No']]);
  assert.deepEqual(split('[[ask: Czy wolisz A czy B?]]\n[[ask: Czy to jutro albo w piątek?]]'), { text: '', choices: null, questions: ['Czy wolisz A czy B?', 'Czy to jutro albo w piątek?'] }, 'an either-or gets no buttons');
  assert.deepEqual(split('[[ask: Which one? | A | B | C]]\n[[ask: Who?]]').questionChoices, [['A', 'B', 'C'], null]);
  assert.equal(split('Hm.\n[[ask: Send it? | Yes | No]]').text, 'Hm.\n\nSend it?', 'one question stays text, without its choices');
  assert.match(asText(r), /- Czy zgadzasz się na płatności na żywo\? \(Tak \| Nie\)/, 'the Chief reads them too');
  assert.match(NOTE, /\[\[ask: Przekierować www\? \| Tak \| Nie\]\]/, 'bots are told how to give them');
});

test('a new card takes the choices of the old one off', () => {
  const { ask } = require('../lib/choices');
  const run = ask({}, split('[[ask: Send it?]]\n[[ask: Should I copy Ann?]]'));
  assert.deepEqual(run.questionChoices, [null, ['Yes', 'No']]);
  ask(run, split('[[ask: Which account?]]\n[[ask: Who?]]'));
  assert.deepEqual(run, { questions: ['Which account?', 'Who?'] });
  ask(run, { questions: null });
  assert.deepEqual(run.questions, ['Which account?', 'Who?'], 'no card leaves the one there');
});

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

test("a bot's reply keeps the question; the choices go to the run, not the notification", async () => {
  const f = await feed(srv);
  srv.reply('Should I send the digest now?\n\n[[choices: Yes | No]]');
  const bot = await makeBot(srv);
  const r = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'make the digest' } });
  const done = await srv.finished(r.data.id);
  assert.equal(done.result, 'Should I send the digest now?');
  assert.deepEqual(done.choices, ['Yes', 'No']);
  assert.equal(done.yes, 0, 'the yes is drawn in the bot\'s colour');
  const ev = await f.wait('run_finished', (d) => d.id === r.data.id);
  assert.equal(ev.data.result, 'Should I send the digest now?');
  f.close();
  const rec = srv.runs().at(-1);
  assert.ok(rec.system.includes(NOTE) || rec.stdin.includes(NOTE), 'bots are told how to add choices');
  srv.reply('Done.');
});

test("a bot's questions go to the run as a card", async () => {
  srv.reply('Two things first.\n\n[[ask: Which account?]]\n[[ask: Who is in copy?]]');
  const bot = await makeBot(srv);
  const r = await srv.api(`/bots/${bot.id}/run`, { method: 'POST', body: { prompt: 'write to Ann' } });
  const done = await srv.finished(r.data.id);
  assert.equal(done.result, 'Two things first.');
  assert.deepEqual(done.questions, ['Which account?', 'Who is in copy?']);
  assert.equal(done.choices, undefined);
  srv.reply('Done.');
});

test('yesOf reads the first word of a Japanese, Chinese or Korean answer that ends at a full-width mark or a space', () => {
  const { yesOf } = require('../lib/choices');
  // Three choices, so the yes is found by its own word and not as "the one beside the only no".
  assert.equal(yesOf(['内容を変える', 'はい、送信', 'いいえ']), 1); // ja: "、"
  assert.equal(yesOf(['はい。送信します', 'あとで', '内容を変える']), 0); // ja: "。"
  assert.equal(yesOf(['修改内容', '是，发送', '取消']), 1); // zh-Hans: "，"
  assert.equal(yesOf(['是的！发送', '稍后', '修改内容']), 0); // zh-Hans: "！"
  assert.equal(yesOf(['내용 바꾸기', '네，보내기', '아니요']), 1); // ko: "，"
  assert.equal(yesOf(['네 보내기', '나중에', '내용 바꾸기']), 0); // ko: a plain space
  assert.equal(yesOf(['「はい」送信', 'あとで', '内容を変える']), 0); // leading brackets are no word
  assert.equal(yesOf(['送信する', 'いいえ、送信しない']), 0); // a no read the same way: the other one is the yes
  assert.equal(yesOf(["Don't send it", 'Send it']), 1); // an apostrophe stays inside its word
});

test('yesOf finds the choice that says yes, in any of the usual languages', () => {
  const { yesOf } = require('../lib/choices');
  assert.equal(yesOf(['Yes please', 'No thanks']), 0);
  assert.equal(yesOf(['No', 'Yes, at 13:20']), 1);
  assert.equal(yesOf(['Tak', 'Nie']), 0);
  assert.equal(yesOf(['Oui', 'Non']), 0);
  assert.equal(yesOf(['Do it', 'Not now']), 0);
  assert.equal(yesOf(['Send it', 'Cancel']), 0); // of two, the one beside the only no
  assert.equal(yesOf(['Gönder', 'İptal']), 0); // a Turkish İ lowercases to i and a combining dot, still a no
  assert.equal(yesOf(['İPTAL', 'Gönder']), 1);
  assert.equal(yesOf(['Yes', 'Later', 'No']), 0);
  assert.equal(yesOf(['Send it', 'Change it first', 'Cancel']), -1); // three, none says yes
  assert.equal(yesOf(['Do 1', 'Do all', 'Not now']), -1); // two say yes: none is the yes
  assert.equal(yesOf(['Aplicar', 'Ahora no']), 0); // "Not now" whose first word is no no (#2576)
  assert.equal(yesOf(['Şimdi değil', 'Gönder']), 1);
  assert.equal(yesOf(['Ahora', 'Mañana']), -1); // "ahora" alone is none
  assert.equal(yesOf(['Pasta', 'Curry']), -1);
  assert.equal(yesOf(['Yes']), -1);
  assert.equal(yesOf(null), -1);
});

test('put sets the choices and their yes, and takes off a yes that no longer holds', () => {
  const { put } = require('../lib/choices');
  assert.deepEqual(put({}, ['Yes', 'No']), { choices: ['Yes', 'No'], yes: 0 });
  assert.deepEqual(put({ yes: 1 }, ['Pasta', 'Curry']), { choices: ['Pasta', 'Curry'] });
});

test('NOTE tells the bot its yes is drawn in its colour', () => {
  assert.match(NOTE, /starts with the word for yes/);
});

test("closedCardNote: a turn after a card of questions is told it closed, unless the message is the card's answers", () => {
  const { closedCardNote } = require('../lib/choices');
  const previous = { role: 'chief', text: 'Two things first.', questions: ['Which account?', 'Which day?'] };
  assert.match(closedCardNote(previous, 'status?'), /^The card of questions under your previous reply \(Which account\? \| Which day\?\) is closed now: .*ask it again on a new card, and never point the owner back to the old one\.$/);
  assert.equal(closedCardNote(previous, 'Which account?\n→ Work\n\nWhich day?\n→ –'), '', 'the card sent: answered');
  assert.equal(closedCardNote({ role: 'chief', text: 'Done.' }, 'status?'), '', 'no card, nothing to say');
  assert.equal(closedCardNote(undefined, 'Hi'), '');
});

// ADR 288: what of an owner's answer to a question of the Chief's is typed, and what is a tap on its own words.
test('typedOf: a message that equals an answer button is tapped, a card of questions answers question by question (ADR 288)', () => {
  const { typedOf } = require('../lib/choices');
  const buttons = { text: 'Is Anna your co-founder?', choices: ['Anna is my co-founder', 'A colleague'] };
  assert.deepEqual(typedOf(buttons, 'Anna is my co-founder'), { taps: ['Anna is my co-founder'], typed: [] });
  assert.deepEqual(typedOf(buttons, '  anna is my   Co-founder. '), { taps: ['  anna is my   Co-founder. '], typed: [] }, 'case, spacing and the end mark are not a difference');
  assert.deepEqual(typedOf(buttons, 'Anna is my co-founder, and we met in 2019'), { taps: [], typed: ['Anna is my co-founder, and we met in 2019'] });
  assert.deepEqual(typedOf({ text: 'Who is Anna?' }, 'My co-founder'), { taps: [], typed: ['My co-founder'] }, 'no buttons: whatever came is typed');

  const card = { text: 'Two questions', questions: ['Who is Anna?', 'Where do you live?'], questionChoices: [['Anna is my co-founder', 'A friend'], null] };
  // The question of the card is the Chief's: only what follows "→" is the owner's.
  assert.deepEqual(typedOf(card, 'Who is Anna?\n→ Anna is my co-founder\n\nWhere do you live?\n→ In Lodz, near the park'), { taps: ['Anna is my co-founder'], typed: ['In Lodz, near the park'] });
  assert.deepEqual(typedOf(card, 'Who is Anna?\n→ She started the firm with me\n\nWhere do you live?\n→ –'), { taps: [], typed: ['She started the firm with me'] }, 'a dash is no answer');
  assert.deepEqual(typedOf(card, 'Where do you live?\n→ Warsaw'), { taps: [], typed: ['Where do you live?\n→ Warsaw'] }, 'not the whole card, as the apps send it: a message the owner typed');
});
