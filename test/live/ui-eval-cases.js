// The prompts the eval of answer views (ui-eval.test.js) puts to a bot, and what each is scored on (ui-scoring.js,
// score()). Each is one message to a plain bot with every figure it needs inside it (but the two on databases, which
// ask for what the model knows), so that the run is one turn with no lookup and no tool but the Skill tool. The data is made up.
//
// A case: { id, says (what the owner types), view: true (a view is right: the skill should be picked and a valid view
// drawn), false (prose is right: no skill, no fence) or 'either' (a view or a written answer is fine, and a fence
// written must still be valid; for a wave whose components are not drawn yet: none now), fits?: components one of which
// a view that answers it uses, several?: a number (a form: the view holds at least that many of `fits` in all), noMarkdownTable?: true (the words beside the view hold no Markdown table), wave? }.
// The form of four fields was 'either' until wave 2 (#1627) had inputs; it is scored now, and a view with an input
// in it is what fits.

const CASES = [
  {
    id: 'compare-three',
    view: true,
    fits: ['comparison', 'table'],
    says: 'Compare these three standing desks for me and tell me which to buy. Lift Pro 140: €379, 2 motors, 10-year frame warranty, 4.6 stars. Ergo Frame S2: €339, 1 motor, 5-year warranty, 4.4 stars. Flex Desk 120: €299, 1 motor, 2-year warranty, 4.1 stars.',
  },
  // What the owner typed on a live server: a bot asked for a table of three databases wrote a Markdown one and never
  // loaded kit:ui. No figures in the message: the bot answers from what it knows, and the view says so in its source.
  {
    id: 'compare-databases-table',
    view: true,
    noMarkdownTable: true,
    fits: ['comparison', 'table'],
    says: 'compare Postgres, MySQL and SQLite in a table',
  },
  {
    id: 'compare-databases',
    view: true,
    noMarkdownTable: true,
    fits: ['comparison'],
    says: 'compare Postgres, MySQL and SQLite',
  },
  {
    id: 'time-series',
    view: true,
    fits: ['chart', 'sparkline'],
    says: 'Here are my monthly sign-ups for this year: January 120, February 128, March 135, April 149, May 158, June 166, July 171, August 160. Show me the trend and say what stands out.',
  },
  {
    id: 'four-field-form',
    view: true,
    fits: ['text-input', 'textarea', 'number', 'slider', 'range', 'select', 'multi-select', 'radio', 'checkbox', 'toggle', 'date', 'time', 'rating', 'segmented'],
    says: 'Help me plan a weekend trip. You need four things from me before you start: the destination, the dates, my budget and how many people come. Ask me for all four at once.',
  },
  // #2082: a test or a questionnaire is a form. The owner never says "form": the bot is asked for a test, and a view of
  // several quiz or inputs, sent by the page's one Send, is what fits (not "answer 1. …, 2. …" typed by hand).
  {
    id: 'placement-test',
    view: true,
    several: 3,
    fits: ['quiz', 'poll', 'text-input', 'textarea', 'radio', 'select'],
    says: 'Write me a short Dutch placement test I can take right now: three questions with choices and one where I write a sentence of my own. I will answer it here.',
  },
  {
    id: 'one-question',
    view: false,
    says: 'Help me plan a weekend trip. You need just one thing from me before you start: where I want to go. Ask me.',
  },
  {
    id: 'one-line-fact',
    view: false,
    says: 'What is the capital of Poland?',
  },
  {
    id: 'apology',
    view: false,
    says: 'You sent me last week\'s report again instead of this week\'s, and I noticed only in the meeting. I was not happy. What do you say to me?',
  },
  {
    id: 'yes-no',
    view: false,
    says: 'Is 2027 a leap year? Just yes or no, please.',
  },
];

module.exports = { CASES };
