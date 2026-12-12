// The interview (ADR 304): the marks of a reply, Skip, where the interview stands in a chat, what a turn is told, and the first message
// of a new account, with no server running.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const interview = require('../lib/interview');

const chief = (text, interview, choices) => ({ role: 'chief', text, ...(interview ? { interview } : {}), ...(choices ? { choices } : {}) });
const owner = (text) => ({ role: 'user', text });

test('a reply\'s mark is taken off its text and says the step', () => {
  assert.deepEqual(interview.split('What eats your time?\n[[interview: ask]]'), { text: 'What eats your time?', step: 'ask' });
  assert.deepEqual(interview.split('What eats your time? [[interview: ask]]'), { text: 'What eats your time?', step: 'ask' });
  assert.deepEqual(interview.split('Three bots.\n\n[[choices: Create them | Leave it]]\n[[interview: team]]'), { text: 'Three bots.\n\n[[choices: Create them | Leave it]]', step: 'team' });
  assert.deepEqual(interview.split('No mark here.'), { text: 'No mark here.', step: null });
  assert.equal(interview.split('[[interview: other]]').step, null, 'only the two steps are marks');
});

test('Skip is the button in the account\'s language, or the English one, tapped or typed', () => {
  assert.equal(interview.isSkip('Skip', 'en'), true);
  assert.equal(interview.isSkip(' skip. ', 'en'), true);
  assert.equal(interview.isSkip('Pomiń', 'pl'), true);
  assert.equal(interview.isSkip('Skip', 'pl'), true, 'the English word still is one');
  assert.equal(interview.isSkip('Pomiń', 'en'), false, 'a word of another language than the account\'s is an answer');
  assert.equal(interview.isSkip('I skip lunch', 'en'), false);
  assert.equal(interview.isSkip('', 'en'), false);
});

test('Skip is the last answer button, in the account\'s language, and a card never holds more than four', () => {
  assert.deepEqual(interview.withSkip(null, 'en'), ['Skip']);
  assert.deepEqual(interview.withSkip(['Alone', 'In a team'], 'pl'), ['Alone', 'In a team', 'Pomiń']);
  assert.deepEqual(interview.withSkip(['Skip', 'A'], 'en'), ['A', 'Skip'], 'its own Skip is moved last, not doubled');
  assert.deepEqual(interview.withSkip(['A', 'B', 'C', 'D'], 'en'), ['A', 'B', 'C', 'Skip']);
});

test('the interview stands where the run of marked replies says, and no message answers it after a reply without a mark', () => {
  assert.equal(interview.stepOf([], 'hello', 'en'), null);
  assert.equal(interview.stepOf([chief('Hi.')], 'hello', 'en'), null);
  const first = chief('What do you do?', 'ask');
  assert.deepEqual(interview.stepOf([first], 'I run a bakery', 'en'), { stage: 'ask', asked: 1, skips: 0 });
  const second = chief('What eats your time?', 'ask');
  assert.deepEqual(interview.stepOf([first, owner('I run a bakery'), second], 'Invoices and orders', 'en'), { stage: 'ask', asked: 2, skips: 0 });
  assert.equal(interview.stepOf([first, owner('I run a bakery'), chief('Nice.'), chief('Another thing?', 'ask')].slice(0, 3), 'x', 'en'), null, 'a reply with no mark ended it');
  // A bot's message, or a reply that failed, between them changes nothing.
  assert.equal(interview.stepOf([first, owner('a'), { role: 'report', text: 'done' }, second, { role: 'chief', text: '', error: 'failed' }], 'b', 'en').asked, 2);
});

test('five questions end in the proposal, and the answer to the proposal is its own step', () => {
  const asks = [1, 2, 3, 4, 5].flatMap((n) => [chief(`Question ${n}?`, 'ask'), owner(`Answer ${n}`)]);
  assert.deepEqual(interview.stepOf(asks.slice(0, 9), 'Answer 5', 'en'), { stage: 'propose', asked: 5, skips: 0 });
  assert.deepEqual(interview.stepOf(asks.slice(0, 7), 'Answer 4', 'en'), { stage: 'ask', asked: 4, skips: 0 });
  const team = [...asks, chief('Three bots.', 'team', ['Create them', 'Change them', 'Leave it'])];
  assert.deepEqual(interview.stepOf(team, 'Create them', 'en'), { stage: 'team', asked: 5, skips: 0, yes: true }, 'the first button is the yes');
  assert.deepEqual(interview.stepOf(team, ' create them. ', 'en'), { stage: 'team', asked: 5, skips: 0, yes: true }, 'typed as well');
  for (const text of ['Change them', 'Leave it', 'yes, but drop the order watcher', 'Skip', 'make me an inbox bot']) assert.equal(interview.stepOf(team, text, 'en').yes, false, text);
  assert.equal(interview.stepOf([...asks, chief('Three bots.', 'team')], 'yes', 'en').yes, false, 'a proposal with no buttons has no tap that is a yes');
  assert.equal(interview.stepOf([...team, owner('Change them'), chief('What should change?')], 'x', 'en'), null, 'a reply with no mark left the interview');
  // The Chief's question about the change is marked too, so the owner's change is still an answer to the proposal.
  assert.deepEqual(interview.stepOf([...team, owner('Change them'), chief('What should change?', 'team')], 'drop the order watcher', 'en'), { stage: 'team', asked: 5, skips: 0, yes: false });
});

test('an interview left alone for a week is abandoned: the next message is an ordinary one', () => {
  const day = 86400e3;
  const at = (days) => new Date(Date.now() - days * day).toISOString();
  const q = { ...chief('Question 4?', 'ask'), at: at(6) };
  assert.equal(interview.stepOf([q], 'a baker', 'en').stage, 'ask', 'six days is still the interview');
  assert.equal(interview.stepOf([{ ...q, at: at(8) }], 'a baker', 'en'), null, 'eight days is not');
  assert.equal(interview.stepOf([{ ...q, at: at(8) }], 'a baker', 'en', Date.now() - 4 * day).stage, 'ask', 'it is measured to the message\'s own time');
});

test('two skips in a row end it, and a skip between answers does not', () => {
  const a = chief('Q1?', 'ask');
  const b = chief('Q2?', 'ask');
  const c = chief('Q3?', 'ask');
  assert.equal(interview.stepOf([a, owner('Skip'), b], 'Skip', 'en').stage, 'end');
  assert.equal(interview.stepOf([a, owner('Pomiń'), b], 'Pomiń', 'pl').stage, 'end', 'in the account\'s language');
  assert.deepEqual(interview.stepOf([a, owner('Skip'), b], 'A real answer', 'en'), { stage: 'ask', asked: 2, skips: 0 });
  assert.deepEqual(interview.stepOf([a, owner('Skip'), b, owner('Something typed'), c], 'Skip', 'en'), { stage: 'ask', asked: 3, skips: 1 });
  assert.equal(interview.stepOf([a, owner('Skip'), b, owner('Something typed'), c, owner('Skip'), chief('Q4?', 'ask')], 'Skip', 'en').stage, 'end', 'the last two');
  // An interview after an ended one starts again with its own run.
  assert.deepEqual(interview.stepOf([a, owner('Skip'), b, owner('Skip'), chief('You can ask me to get to know you.'), owner('get to know me'), chief('What do you do?', 'ask')], 'a baker', 'en'), { stage: 'ask', asked: 1, skips: 0 });
});

test('what a turn is told: save first and quote, the next question, and no more questions after two skips', () => {
  const ask2 = interview.note({ stage: 'ask', asked: 1, skips: 0 });
  assert.match(ask2, /before any other tool, save what I just typed/);
  assert.match(ask2, /copying my own words into its quote/);
  assert.match(ask2, /Question 2 is next: ask what eats their time every week/);
  assert.match(ask2, /\[\[interview: ask\]\]/);
  assert.match(ask2, /botdot adds a Skip button/);
  assert.match(interview.note({ stage: 'ask', asked: 2, skips: 0 }), /which apps they live in/);
  assert.match(interview.note({ stage: 'ask', asked: 3, skips: 1 }), /one you write from my answers so far/);
  assert.match(interview.note({ stage: 'ask', asked: 3, skips: 1 }), /My last answer was a skip/);
  const team = interview.note({ stage: 'propose', asked: 5, skips: 0 });
  assert.match(team, /2 to 4 bots/);
  assert.match(team, /what it never does/);
  assert.match(team, /Create nothing yet/);
  assert.match(team, /\[\[interview: team\]\]/);
  const yes = interview.note({ stage: 'team', asked: 5, skips: 0, yes: true });
  assert.match(yes, /Create the bots now with create_bot/);
  assert.match(yes, /with no card to wait for, since I started this turn/);
  assert.doesNotMatch(yes, /save what I just typed/, 'an answer to a proposal saves nothing');
  const end = interview.note({ stage: 'end', asked: 2, skips: 2 });
  assert.match(end, /get to know me/);
  assert.match(end, /propose no team/);
  assert.doesNotMatch(end, /save what I just typed/);
});

test('every turn of the interview waits on a card for its bots, the owner\'s yes to the proposal apart', () => {
  assert.equal(interview.guarded({ stage: 'ask', asked: 1 }), true, 'an owner who asks for a bot outright at question 2 is asked to confirm');
  assert.equal(interview.guarded({ stage: 'ask', asked: 3 }), true);
  assert.equal(interview.guarded({ stage: 'propose', asked: 5 }), true);
  assert.equal(interview.guarded({ stage: 'team', asked: 5, yes: false }), true, 'Change them and a re-proposal');
  assert.equal(interview.guarded({ stage: 'end', asked: 2 }), true);
  assert.equal(interview.guarded({ stage: 'team', asked: 5, yes: true }), false, 'the yes makes them at once');
  assert.match(interview.note({ stage: 'ask', asked: 3, skips: 0 }), /a bot you make waits for my OK on a card/);
  assert.match(interview.note({ stage: 'propose', asked: 5, skips: 0 }), /if I asked you outright for a bot, make it that way/);
  assert.match(interview.note({ stage: 'team', asked: 5, skips: 0, yes: false }), /mark that reply \[\[interview: team\]\] either way/);
  assert.doesNotMatch(interview.note({ stage: 'team', asked: 5, skips: 0, yes: true }), /waits for my OK on a card/);
});

test('the first message of a new account says who the Chief is, asks the first question and offers Skip, in the account\'s language', () => {
  const en = interview.firstMessage({ language: 'en', name: 'Chief of Staff' });
  assert.equal(en.text, "I'm your Chief of Staff. I have a few questions to help me get started. You can skip any of them.\n\nWhat do you do?");
  assert.deepEqual(en.choices, ['Skip']);
  const unnamed = interview.firstMessage({ language: 'pl', name: 'Chief of Staff' });
  assert.match(unnamed.text, /^Jestem twoim Szefem sztabu\./);
  assert.match(unnamed.text, /Czym się zajmujesz\?$/);
  assert.deepEqual(unnamed.choices, ['Pomiń']);
  const pl = interview.firstMessage({ language: 'pl', name: 'Alfred' });
  assert.match(pl.text, /^Jestem Alfred, twój Szef sztabu\./);
  assert.match(pl.text, /Czym się zajmujesz\?$/);
  assert.deepEqual(pl.choices, ['Pomiń']);
});

// The store: whether an account is new, and the one first message.
function world(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-'));
  const w = { dir, posted: 0, flags: { used: false, setup: false, written: false, fail: false }, ...over };
  w.store = interview.create({
    dataDir: dir, used: () => w.flags.used, setupDone: () => w.flags.setup, written: () => w.flags.written, log: () => {},
    posted: () => w.flags.inChat === true,
    post: () => { if (w.flags.fail) throw new Error('no chat'); w.posted++; },
    ...(over.on === undefined ? {} : { on: over.on }),
  });
  return w;
}

test('a new account gets its first message once its setup is done, and only once', () => {
  const w = world();
  assert.equal(w.store.tick(), false, 'setup is not done');
  assert.equal(w.store.state(), 'new');
  w.flags.setup = true;
  assert.equal(w.store.tick(), true);
  assert.equal(w.posted, 1);
  assert.equal(w.store.state(), 'asked');
  assert.equal(w.store.tick(), false);
  // A restart is a new store on the same file: it posts nothing again.
  const again = interview.create({ dataDir: w.dir, used: () => false, setupDone: () => true, post: () => { w.posted++; }, log: () => {} });
  assert.equal(again.tick(), false);
  assert.equal(w.posted, 1);
});

test('an account that was in use when this first looks is met and gets no first message', () => {
  const w = world();
  w.flags.used = true;
  w.flags.setup = true;
  assert.equal(w.store.tick(), false);
  assert.equal(w.store.state(), 'met');
  assert.equal(w.posted, 0);
  // Not even later, with a state that no longer says used.
  w.flags.used = false;
  assert.equal(w.store.tick(), false);
  assert.equal(w.posted, 0);
});

test('an owner who wrote before the message came is met, not interrupted', () => {
  const w = world();
  w.flags.setup = true;
  w.flags.written = true;
  assert.equal(w.store.tick(), false);
  assert.equal(w.store.state(), 'met');
  assert.equal(w.posted, 0);
});

test('a first message that could not be posted is tried again, and switched off it is never posted', () => {
  const w = world();
  w.flags.setup = true;
  w.flags.fail = true;
  assert.equal(w.store.tick(), false);
  assert.equal(w.store.state(), 'new');
  w.flags.fail = false;
  assert.equal(w.store.tick(), true);
  assert.equal(w.posted, 1);
  // A failure after the message was in a chat (its notification, say) does not post it a second time.
  const late = world();
  late.flags.setup = true;
  late.flags.fail = true;
  late.flags.inChat = true;
  assert.equal(late.store.tick(), false);
  assert.equal(late.store.state(), 'asked');
  late.flags.fail = false;
  assert.equal(late.store.tick(), false);
  assert.equal(late.posted, 0);
  const off = world({ on: false });
  off.flags.setup = true;
  assert.equal(off.store.tick(), false);
  assert.equal(off.store.state(), null, 'it keeps no state while it is off');
});

test('a state file botdot cannot read may have said it was asked: the account is met, not asked again', () => {
  const w = world();
  w.flags.setup = true;
  fs.writeFileSync(path.join(w.dir, 'interview.json'), '{ not json');
  assert.equal(w.store.tick(), false);
  assert.equal(w.store.state(), 'met');
  assert.equal(w.posted, 0);
});
