// #1106: the Chief's tools say each field's words once, on the tool that makes the thing (add_tile, create_bot). The
// tools that change or try it (update_tile, test_tile, update_bot) take the same fields with the same types, enums and
// shapes, so a call is checked as before, without the prose.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TOOLS } = require('../lib/mcp-server');

const tool = (name) => TOOLS.find((x) => x.name === name);
const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'description' && typeof v === 'string' ? undefined : v)));

test('a tool that changes another one\'s thing takes its fields without their words', () => {
  for (const [changes, makes] of [['update_tile', 'add_tile'], ['update_bot', 'create_bot']]) {
    const own = tool(changes).inputSchema.properties;
    const made = tool(makes).inputSchema.properties;
    // update_bot alone has the two of a bot's machine on the Boat PC (ADR 263), with their words: a new bot shares the account's.
    const extra = changes === 'update_bot' ? ['boatOwnMachine', 'moveFiles'] : [];
    assert.deepEqual(Object.keys(own), ['id', ...Object.keys(made), ...extra], changes);
    for (const [f, schema] of Object.entries(made)) assert.deepEqual(own[f], strip(schema), `${changes}.${f}`);
    const { boatOwnMachine: _a, moveFiles: _b, ...theRest } = own;
    assert.doesNotMatch(JSON.stringify(theRest), /"description":"/, `${changes} says no field's words`);
    assert.match(tool(changes).description, new RegExp(`Its fields are ${makes}'s`));
  }
  for (const [f, schema] of Object.entries(tool('test_tile').inputSchema.properties)) assert.deepEqual(schema, strip(tool('add_tile').inputSchema.properties[f]), `test_tile.${f}`);
  assert.ok(tool('update_bot').inputSchema.properties.description, 'a field named "description" stays');
});

test("the Chief's tools are about 25k characters shorter", () => {
  const size = TOOLS.reduce((n, x) => n + JSON.stringify(x).length, 0);
  // 111k: set_company_team's proposal lists its bots' fields (a bare object refused every field as unknown).
  // 111.2k: set_project_goal, the goal's sentence and a new objective, which project settings no longer show.
  // 111.3k: arrange_project_board hides and shows pieces, the overview's four among them (ADR 245).
  // 111.4k: update_bot's disabledSkills names the kit's always-on writing style (ADR 246).
  // 113.1k: watch, list_watches and stop_watch, the Chief's waits that botdot reads without AI (ADR 248).
  // 113.2k: change_project_card's textSize, how large a card's text is drawn.
  // 113.4k: create_bot and update_bot take verbatim, a task the owner dictated, which hints leave alone (#1543).
  // 113.8k: update_bot's boatOwnMachine and moveFiles, a bot's machine of its own on boat.dev (ADR 263).
  // 114.9k: list_mcp_servers and offer_mcp_server, the owner's own remote MCP servers (ADR 266).
  // 115.7k: around on add_job, update_job, add_my_job and update_my_job, a job the owner named no clock time for (#1667).
  // 116.3k: models_in_use, which model and provider each bot, the Chief and the background calls run on (#1684).
  // 116.6k: site on remember and update_note, a note about one website that arrives with the page (ADR 274).
  // 117.3k: quote on remember and update_note, the user's words a note rests on (ADR 278).
  // 117.5k: request_login says it replaces the secret of a saved login in place (#1818).
  // 118.7k: list_project_todos and list_project_cards, the to-do and the cards as lines, and the short answers of the write tools (#1883).
  // 118.9k: add_project_card and change_project_card wait for the card's questions and return them (#1885).
  // 119.8k: refresh_project_card and change_project_card's every, a card's own rhythm and a refresh after work (#1886).
  // 121.0k: doing, note and result on add_project_todo and set_project_todo, where an item stands and what came out of it (ADR 286).
  // 122.1k: on, ahead and yearly on remember and update_note, a note about a day that the Chief brings up ahead of it (ADR 289).
  // 122.4k: from and to on list_runs, the runs between two days, for the long hand-off look (#1927).
  // 122.5k: writing_first's answer names the times in use and where they come from (ADR 297).
  // 122.8k: writing_first's weekAhead, where the look at the week ahead goes (ADR 298).
  // 123.4k: folder and names on add_job, update_job, add_my_job and update_my_job, a job that starts when a file arrives (ADR 302).
  // 124.0k: alert on add_tile and update_tile, a value tile that tells the owner when its value passes a mark (ADR 303).
  // 124.3k: questions on writing_first, whether the Chief may ask the owner what it does not know (ADR 305).
  // 125.4k: person, addresses and matters on remember and update_note, a note about a person whose mail may start a look (ADR 307).
  // 125.6k: root on add_job, update_job, add_my_job and update_my_job, a file job's folder on the account's computer (ADR 310).
  // 126.4k: standing_orders, what botdot does by itself for the owner, listed and ended by chat (ADR 322).
  // 126.6k: home on add_tile and update_tile, what a tile shows on Home (ADR 325).
  // 127.0k: own_pc_status, whether the owner's own PC is connected (ADR 330).
  // 128.4k: build_app and change_app, an app built on the Board by a run of the Chief's, and changed (ADR 354).
  // 128.7k: keepModel on create_bot and update_bot, a model the owner named that no connection runs yet (#2609).
  // 129.9k: background_work, what the bots go on with by themselves (ADR 381).
  assert.ok(size < 129_900, `${size} characters`);
});
