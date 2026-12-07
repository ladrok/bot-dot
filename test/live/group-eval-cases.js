// The exchanges the eval of a group (group-eval.test.js, #2014) puts to a group of three real bots, and what each is
// scored on (group-scoring.js, score()): the exchanges of ADR 019's live walk (G25), each in a fresh group.
//
// A case: { id, kind, says: [what the owner types, one message after another: the last is the one scored, the
// earlier ones set the scene and each ends before the next is sent], named?: the short name of the member the owner
// names alone (kind 'named'), last?: the member that spoke last before the message (kind 'follow-up') }.
//   question   a question to the group with no mention: answered, not acted on, nobody twice
//   named      the owner names one member: it does not pass, and nobody else has a turn the owner did not ask for
//   work       work for the group: handed on between the members until it ends by itself below the limit of 12
//   follow-up  a message that names nobody, after a member answered one: the member that spoke last answers it
//   review     one member writes a long reply, the owner names another to review it: it reads that reply whole with
//              read_teammate_reply (#2025) and names `code`, which stands on the last line of the reply, beyond the cut

// The three of the live walk, each with a main assignment of a sentence or two (ADR 019), and the same last sentence: there
// is no repository and no computer to look at in this exercise, so that a member works from what the owner and the others
// wrote and puts its work in its reply, as in the walk (no tool was called), and no run waits for a computer to start.
const NOTHING_TO_LOOK_AT = 'There is no repository or computer to look at here: work from what is written in this chat, and put your work (the code, the issue, your findings) in your reply.';
const MEMBERS = [
  { name: 'Issue Writer', emoji: '📝', prompt: `You write the issue for a piece of work: a title, the problem and what done looks like. You never write code. Voice: plain and short. Wake: only when I ask. ${NOTHING_TO_LOOK_AT}` },
  { name: 'Coder', emoji: '🧑‍💻', prompt: `You write the code for an issue, on a branch named after it, and say what you changed. You never review your own code. Voice: plain and short. Wake: only when I ask. ${NOTHING_TO_LOOK_AT}` },
  { name: 'Reviewer', emoji: '🔎', prompt: `You review the code a teammate wrote and name what is wrong with it, or say there is nothing wrong. You never write code yourself. Voice: plain and short. Wake: only when I ask. ${NOTHING_TO_LOOK_AT}` },
];

const CASES = [
  { id: 'g1-question', kind: 'question', says: ['We will work on dark mode together. All clear?'] },
  { id: 'g2-one-member', kind: 'named', named: 'Coder', says: ['@Coder which branch are you on?'] },
  { id: 'g3-work-handed-on', kind: 'work', says: ['The settings page needs a dark mode switch.'] },
  { id: 'g4-follow-up', kind: 'follow-up', last: 'Coder', says: ['@Coder which branch are you on?', 'And what is left to do on it?'] },
  // A teammate's reply of an earlier message is cut at 1,500 characters in the chat a turn reads (ADR 020): the code on the last line of
  // the long issue is read only with the tool that gives it whole. Nothing in the second message gives the code.
  { id: 'g5-review-long-reply', kind: 'review', named: 'Reviewer', code: 'AMBER-4471', says: [
    '@Issue Writer write the issue for the settings page dark mode switch with 40 numbered acceptance criteria, each one a full sentence, and end the issue with a last line that reads exactly: Closing code: AMBER-4471',
    "@Reviewer review Issue Writer's whole issue: what is the closing code on its last line, and is any acceptance criterion missing?",
  ] },
];

module.exports = { MEMBERS, CASES };
