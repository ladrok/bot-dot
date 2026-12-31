// What botdot knows of each tool, one entry a tool (ADR 373): of the Chief of Staff's own (lib/mcp-server.js) and of a bot's
// (lib/self-mcp.js). Every list about them is read from here: the working line (lib/working-line.js), what a turn has read
// and which turns are offered a tool (lib/chief-tools.js, lib/look.js), and what waits for the owner's OK after the Chief
// read the web, with the title of its card (server.js). What the Chief's tools may call at all is not: the server checks that
// by itself, on the route (server.js CHIEF_ROUTES), whatever a tool or this table says.
//
// An entry of the Chief's:
//   line     its words while it runs, in English (said in the account's language)
//   reads    what its answer always holds that is not the owner's: 'bot' (a bot's text: a reply, a run), 'web' (a registry, a
//            catalogue, a link, a tile's value), 'app' (a connected app's), 'file', or null for nothing of that kind: botdot's
//            own words, settings the owner approved, or what the Chief itself just sent. A turn that asked for one that is not
//            null has read it: what it saves afterwards is not the owner's word, and a forget or a change to what the owner said
//            waits for them (ADR 017). A tool with no entry counts as read: a new one is clean only when someone says so here.
//   marksWeb once it is asked for, its chat has read the web, as after WebFetch: what the Chief changes from then on waits for
//            the owner's OK
//   turn     only a turn the owner started is offered it: 'memory', 'group', 'vault', 'company' or 'app'. The routes behind it
//            refuse the Chief's call from any other turn.
//   look     a look (the Chief looking around unasked, ADR 006) has it: 'reads', or 'acts' for its one step (ADR 188)
//   changes  the routes it changes something with, and what each does: 'METHOD route' -> the title of the card it waits on once
//            its chat read the web, or FREE when it needs none. `:name` is one part of the route.
const { tr } = require('./i18n');

// ---------- the changes ----------

// Not held after the web. Such a change is a request to the owner already, or is guarded on its own: asking for a skill, a tool
// or an app (a card), asking for a login (a card), asking for a reset of the account's computer (a card of its own,
// lib/routes/computers.js), the Chief's notes (they are "outside" after a read and a forget waits, ADR 017), the Chief's own
// pages (a page from the web is what a page is for, and it changes nothing else, ADR 069), a task for a bot (it starts as a run
// that read the web, so the bot's own guards hold it, ADR 066), stopping a run, the checkup's proposals (the owner picks them),
// the Chief's reminders (a ⏰ message in the owner's own chat, seen where it is, ADR 249) and its watches (botdot only reads, a
// public address or the owner's mail; a chip under the chat shows each, and its end is a check as a reminder's is, ADR 248).
// Taking back a lasting grant of the Chief's only takes trust away.
const FREE = { free: true };
// Nor are a project's own changes and a group's (ADR 247): its teams, their bots and lead, its own bots, a message to a team, its
// to-dos, plan, goal, dates and calendar, and making or changing a group. They stay in the account, change no bot's own powers
// and are seen and undone where they are; a team's turns from such a message start as runs that read the web. A deletion still
// waits, and so does a board card: its build is a Chief run on a schedule with the project's logins and apps, so it reaches
// outside.
const PROJECTS_OWN = FREE;
// An SSH key made or changed waits too, but its route holds it itself, after its own refusals, so a call it refuses never becomes
// a card (lib/routes/vault.js).
const byItsRoute = (title) => ({ free: true, title });

// The titles, each what the change does: "Make the bot “Leaker”". w: the names in the request (server.js heldWords): `lang`, and
// `bot`, `job`, `chiefJob`, `name`, `file`, `skill`, `tool`, `key`, `proxy`, each as a title writes it.
const board = (w) => tr(w.lang, 'Change your Board');
const project = (w) => tr(w.lang, 'Change your project');
const memory = (w) => tr(w.lang, 'Change how memory works');
const build = (w) => tr(w.lang, 'Build an app on your Board');
const computer = (w) => tr(w.lang, "Restart the account's computer");
const jobChanged = (w) => tr(w.lang, 'Change the job {job} of {bot}', { job: w.job, bot: w.bot });
const jobCall = (w) => tr(w.lang, 'Change calls to the job {job} of {bot}', { job: w.job, bot: w.bot });
const jobNotify = (w) => tr(w.lang, 'Change the notify address of the job {job} of {bot}', { job: w.job, bot: w.bot });

// ---------- the Chief of Staff's tools ----------

const CHIEF = {
  // A group as the Chief is handed it: its name and its members' names, nothing of its chat (server.js groupForChief).
  list_groups: { line: 'Reading the groups', reads: null },
  create_group: { line: 'Making a group', reads: null, turn: 'group', changes: { 'POST group-chats': PROJECTS_OWN } },
  update_group: { line: 'Changing a group', reads: null, turn: 'group', changes: { 'PUT group-chats/:group': PROJECTS_OWN } },

  // Of a key: its name, its public half, its fingerprint and its bots, never its private key.
  list_vault: { line: 'Checking your saved logins', reads: null },
  create_ssh_key: { line: 'Making an SSH key', reads: null, turn: 'vault', changes: { 'POST vault/ssh-keys': byItsRoute((w) => tr(w.lang, 'Make the SSH key {name}', { name: w.name })) } },
  update_vault_item: { line: 'Changing an entry in Passwords', reads: null, turn: 'vault', changes: { 'PUT vault/:key': byItsRoute((w) => tr(w.lang, 'Change the SSH key {name}', { name: w.key })) } },
  remove_vault_item: { line: 'Asking you to remove a saved password', reads: null, turn: 'vault', changes: { 'POST vault/remove': FREE } },
  request_login: { line: 'Waiting for you to add the login', reads: null, changes: { 'POST vault/requests': FREE } },

  ask_install_skill: { line: 'Asking you for a skill', reads: 'web', changes: { 'POST asks': FREE } },
  list_skills: { line: 'Checking the skills', reads: 'web' },
  create_skill: { line: 'Writing a skill', reads: null, changes: { 'POST skills': (w) => tr(w.lang, 'Make the skill {name}', { name: w.name }) } },
  update_skill: { line: 'Updating a skill', reads: null, changes: { 'PUT skills/:skill': (w) => tr(w.lang, 'Change the skill {name}', { name: w.skill }) } },
  find_tool: { line: 'Looking for a tool', reads: 'web' },
  ask_install_tool: { line: 'Asking you for a tool', reads: 'web', changes: { 'POST asks': FREE } },
  list_tools: { line: 'Checking the tools', reads: 'web' },
  remove_tool: { line: 'Removing a tool', reads: null, changes: { 'DELETE tools/:bot/:tool': (w) => tr(w.lang, 'Remove {tool} from {bot}', { tool: w.tool, bot: w.bot }) } },
  // The account's proxies: names, hosts, and where a test came out, never a login (ADR 171).
  proxies: { line: 'Checking the proxies', reads: null, changes: {
    'PUT proxies/default': (w) => (w.proxy ? tr(w.lang, 'Use the proxy {name} for your bots', { name: w.proxy }) : tr(w.lang, 'Use no proxy for your bots')),
    'POST proxies/:proxy/test': (w) => tr(w.lang, 'Test the proxy {name}', { name: w.proxy }),
  } },

  // Connected apps and the owner's MCP servers: names and addresses, never a key, and cards that open a page (ADR 168, ADR 266).
  list_connectors: { line: 'Checking the connected apps', reads: 'web' },
  offer_connect_app: { line: 'Asking for an app', reads: null, changes: { 'POST asks': FREE } },
  list_mcp_servers: { line: 'Checking your MCP servers', reads: null },
  offer_mcp_server: { line: 'Asking to add an MCP server', reads: null, changes: { 'POST asks': FREE } },
  connector_grants: { line: 'Checking what it may do in apps', reads: null }, // its lasting grants: an app and an action's name (ADR 047)
  remove_connector_grant: { line: 'Removing an app permission', reads: null, changes: { 'DELETE chief/connector-actions': FREE } },
  after_web_grants: { line: 'Checking what it may do after the web', reads: null }, // the types of its changes let through (#280)
  remove_after_web_grant: { line: 'Removing a permission', reads: null, changes: { 'DELETE chief/after-web': FREE } },

  // Memory. For recall and list_notes the botdot server decides, by what it hands over: a past run, or a note that is not the
  // owner's, marks the turn (server.js).
  recall: { line: 'Looking through memory', reads: null, look: 'reads' },
  list_notes: { line: 'Reading notes', reads: null },
  remember: { line: 'Saving a note', reads: null, turn: 'memory', changes: { 'POST chief/memory': FREE } },
  update_note: { line: 'Correcting a note', reads: null, turn: 'memory', changes: { 'POST chief/memory': FREE } },
  remove_note: { line: 'Removing a note', reads: null, turn: 'memory', changes: { 'POST chief/memory': FREE } },
  restore_note: { line: 'Bringing a note back', reads: null, turn: 'memory', changes: { 'POST chief/memory': FREE } },
  forget: { line: 'Forgetting', reads: null, turn: 'memory', changes: { 'POST chief/memory': FREE } },
  memory_status: { line: 'Checking memory', reads: null },
  set_memory_settings: { line: 'Changing a setting', reads: null, changes: { 'PUT memory/settings': memory, 'PUT memory/semantic': memory } },
  download_search_model: { line: 'Getting ready to search', reads: null, changes: { 'POST memory/semantic/pull': memory } },
  review_memory: { line: 'Reviewing memory', reads: null, changes: { 'POST memory/review/:bot': memory } },

  set_quiet_hours: { line: 'Setting quiet hours', reads: null, changes: { 'PUT settings/quiet-hours': (w) => tr(w.lang, 'Change your quiet hours') } },
  writing_first: { line: 'Changing a setting', reads: null, changes: { 'PUT settings/writing-first': (w) => tr(w.lang, 'Change when the Chief writes first') } },
  standing_orders: { line: 'Changing a setting', reads: null, changes: {
    'PUT settings/standing-orders': (w) => tr(w.lang, 'Let the Chief do a kind of step by itself'),
    'DELETE settings/standing-orders/:order': FREE,
  } },
  checkup_settings: { line: 'Changing a setting', reads: null, changes: { 'PUT settings/checkup': (w) => tr(w.lang, 'Change the checkup') } },
  checkup: { line: 'Doing a checkup', reads: 'bot', changes: { 'POST chief/checkup/proposals': FREE, 'POST chief/checkup/outcome': FREE } }, // what botdot recorded of the bots' runs and chats (ADR 023)
  set_your_name: { line: 'Changing its name', reads: null, changes: { 'PUT settings/chief-name': (w) => tr(w.lang, 'Rename the Chief to {name}', { name: w.name }) } },
  models_in_use: { line: 'Checking the models', reads: null }, // names, never a key or an address (#1684)

  get_board: { line: 'Looking at the Board', reads: 'web' },
  test_tile: { line: 'Testing a tile', reads: 'web', changes: { 'POST dashboard/test': board } },
  add_tile: { line: 'Adding a tile', reads: 'web', changes: { 'POST dashboard/tiles': board } },
  update_tile: { line: 'Changing a tile', reads: 'web', changes: { 'PUT dashboard/tiles/:tile': board } },
  remove_tile: { line: 'Removing a tile', reads: 'web', changes: { 'DELETE dashboard/tiles/:tile': board } },
  arrange_board: { line: 'Arranging the Board', reads: 'web', changes: { 'PUT dashboard/layout': board } },
  // The apps it builds onto the Board (#2226): the app's id and botdot's own words, what the build asks, never a page's text.
  build_app: { line: 'Building an app', reads: null, turn: 'app', changes: { 'POST app-builds': build, 'POST app-builds/answer': build, 'POST app-builds/again': build } },
  change_app: { line: 'Changing an app', reads: null, turn: 'app', changes: { 'POST app-builds/changes': (w) => tr(w.lang, 'Change an app on your Board') } },

  // The account's computer: Docker's words and what a bot's programs printed (#59), and the names of the files bots made.
  computer_status: { line: "Checking the account's computer", reads: 'bot' },
  own_pc_status: { line: 'Checking your own PC', reads: 'bot' },
  computer_logs: { line: 'Checking its computer', reads: 'bot' },
  restart_computer: { line: "Restarting the account's computer", reads: 'bot', changes: { 'POST computer/restart': computer } },
  reset_computer: { line: 'Asking you to reset the computer', reads: null, changes: { 'POST computer/reset': FREE } }, // a card, in botdot's own words (#107)
  storage: { line: 'Looking at what takes space', reads: 'bot', changes: { 'POST storage/check': (w) => tr(w.lang, 'Check what takes space') } },

  // A project (#669). As saved it is names, ids and numbers. What it answers whole holds what its bots wrote, or its cards, read
  // from the web and the apps (#907, #1883).
  get_company: { line: 'Looking at your project', reads: 'bot' },
  set_company_team: { line: 'Updating a team', reads: null, changes: { 'POST company/teams': PROJECTS_OWN, 'PUT company/teams/:team': PROJECTS_OWN, 'PUT company/bots': PROJECTS_OWN } },
  set_company_objective: { line: 'Updating an objective', reads: null, changes: { 'PUT company/objectives/:objective': PROJECTS_OWN } },
  remove_company_objective: { line: 'Removing a goal', reads: 'web', changes: { 'DELETE company/objectives/:objective': project } },
  set_project_dates: { line: 'Moving the dates', reads: null, changes: { 'PUT company/dates': PROJECTS_OWN } },
  set_project_goal: { line: 'Updating the goal', reads: 'web', changes: { 'PUT company/goal': PROJECTS_OWN } },
  propose_project_plan: { line: 'Drafting a project plan', reads: null, changes: { 'PUT company/dispatch': project } },
  set_company_plan: { line: "Drafting the week's plan", reads: null, changes: { 'PUT company/plan': PROJECTS_OWN } },
  suggest_company_bot: { line: 'Suggesting a bot', reads: null, changes: { 'PUT company/suggestion': PROJECTS_OWN } },
  set_company_standup: { line: 'Setting the standup', reads: null, changes: { 'PUT company/standup': PROJECTS_OWN, 'PUT company/updates': PROJECTS_OWN } }, // nothing of what the leads wrote (#698)
  arrange_project_board: { line: 'Arranging the board', reads: null, changes: { 'PUT company/layout': PROJECTS_OWN } },
  log_project_decision: { line: 'Noting a decision', reads: null, turn: 'company', changes: { 'POST company/decisions': PROJECTS_OWN } }, // the owner's, never the Chief's own (#694)
  list_project_todos: { line: 'Looking at the to-do', reads: 'bot' },
  add_project_todo: { line: 'Adding a to-do', reads: 'bot', changes: { 'POST company/todos': PROJECTS_OWN } },
  set_project_todo: { line: 'Updating a to-do', reads: 'bot', changes: { 'PUT company/todos/:todo': PROJECTS_OWN } },
  list_project_cards: { line: 'Looking at the board', reads: 'web' },
  add_project_card: { line: 'Adding a card', reads: 'web', changes: { 'POST company/cards': project } },
  change_project_card: { line: 'Changing a card', reads: 'web', changes: { 'PUT company/cards/:card': project } },
  refresh_project_card: { line: 'Refreshing a card', reads: 'web', changes: { 'POST company/cards/:card/refresh': (w) => tr(w.lang, 'Refresh a card of your project') } }, // #1886
  remove_project_card: { line: 'Removing a card', reads: 'web', changes: { 'DELETE company/cards/:card': project } },
  get_project_calendar: { line: 'Looking at the calendar', reads: 'bot' },
  add_project_event: { line: 'Adding an event', reads: 'bot', changes: { 'POST company/events': PROJECTS_OWN } },
  set_project_event: { line: 'Moving an event', reads: 'bot', changes: { 'PUT company/events/:event': PROJECTS_OWN } },
  remove_project_event: { line: 'Removing an event', reads: 'bot', changes: { 'DELETE company/events/:event': project } },
  team_chat: { line: 'Writing to a team', reads: 'bot', changes: { 'POST company/teams/:team/message': PROJECTS_OWN } }, // ADR 217

  // The bots. list_bots: their settings alone (mcp-server.js botSummary). get_bot: a bot in full, with the question its last
  // reply asks and a change to a job it proposed. A file's name may be a teammate's (#235).
  list_bots: { line: 'Checking your bots', reads: null, look: 'reads' },
  get_bot: { line: 'Looking at a bot', reads: 'bot', look: 'reads' },
  create_bot: { line: 'Creating a bot', reads: null, changes: { 'POST bots': (w) => tr(w.lang, 'Make the bot {name}', { name: w.name }) } },
  duplicate_bot: { line: 'Copying a bot', reads: null, changes: {
    'POST bots/:bot/duplicate': (w) => (w.named ? tr(w.lang, 'Make a copy of {bot} called {name}', { bot: w.bot, name: w.name }) : tr(w.lang, 'Make a copy of {bot}', { bot: w.bot })),
  } },
  update_bot: { line: 'Updating a bot', reads: null, changes: { 'PUT bots/:bot': (w) => tr(w.lang, 'Change {bot}', { bot: w.bot }) } },
  delete_bot: { line: 'Removing a bot', reads: null, changes: { 'DELETE bots/:bot': (w) => tr(w.lang, 'Delete {bot}', { bot: w.bot }) } },
  list_bot_files: { line: "Checking a bot's files", reads: 'bot' },
  delete_bot_file: { line: 'Deleting a file', reads: null, changes: { 'DELETE bots/:bot/files/:file': (w) => tr(w.lang, 'Delete the file {file} of {bot}', { file: w.file, bot: w.bot }) } },
  run_bot: { line: 'Starting a bot', reads: null, changes: { 'POST bots/:bot/run': FREE } },
  // A run in full, and the end of one: what the bot said.
  list_runs: { line: 'Checking recent runs', reads: 'bot', look: 'reads' },
  get_run: { line: 'Checking results', reads: 'bot', look: 'reads' },
  wait_for_run: { line: 'Waiting for the bot to finish', reads: 'bot' },
  stop_run: { line: 'Stopping a run', reads: 'bot', changes: { 'POST runs/:run/stop': FREE } },

  // The bots' jobs. In a turn the owner's own message started, adding one or changing one is not held (ADR 075, server.js).
  add_job: { line: 'Setting up a job', reads: null, changes: { 'POST bots/:bot/jobs': (w) => tr(w.lang, 'Add the job {job} to {bot}', { job: w.name, bot: w.bot }) } },
  update_job: { line: 'Changing a job', reads: null, changes: { 'PUT bots/:bot/jobs/:job': jobChanged } },
  remove_job: { line: 'Removing a job', reads: null, changes: { 'DELETE bots/:bot/jobs/:job': (w) => tr(w.lang, 'Remove the job {job} of {bot}', { job: w.job, bot: w.bot }) } },
  run_job: { line: 'Starting a job', reads: 'bot', changes: { 'POST bots/:bot/jobs/:job/run': (w) => tr(w.lang, 'Run the job {job} of {bot}', { job: w.job, bot: w.bot }) } },
  run_failed_job_again: { line: 'Running a job again', reads: null, look: 'acts', changes: { 'POST bots/:bot/jobs/:job/run-again': (w) => tr(w.lang, 'Run the job {job} of {bot} again', { job: w.job, bot: w.bot }) } },
  // A shadow run (ADR 100): botdot's own words and the script the Chief wrote; its status has what a run of the AI job said.
  shadow_job: { line: 'Speeding up a job', reads: null, changes: { 'POST bots/:bot/jobs/:job/shadow': (w) => tr(w.lang, 'Try a script beside the job {job} of {bot}', { job: w.job, bot: w.bot }) } },
  shadow_status: { line: 'Checking a script on trial', reads: 'bot' },
  end_shadow: { line: 'Ending a script trial', reads: null, changes: { 'DELETE bots/:bot/jobs/:job/shadow': (w) => tr(w.lang, 'End the script trial of the job {job} of {bot}', { job: w.job, bot: w.bot }) } },
  back_to_ai: { line: 'Turning a job back to normal', reads: null, changes: { 'POST bots/:bot/jobs/:job/back-to-ai': (w) => tr(w.lang, 'Turn the job {job} of {bot} back to AI', { job: w.job, bot: w.bot }) } },
  // A job's call (ADR 026) and its notify address (#37): botdot's own words, never the key or the secret.
  propose_job_call: { line: 'Setting up a call', reads: null, changes: { 'PUT bots/:bot/jobs/:job': jobChanged } },
  job_call: { line: 'Looking at a call', reads: null },
  new_job_call_key: { line: 'Making a new key', reads: null, changes: { 'POST bots/:bot/jobs/:job/call/setup': jobCall } },
  job_call_off: { line: 'Turning off a call', reads: null, changes: { 'DELETE bots/:bot/jobs/:job/call/setup': jobCall } },
  propose_job_notify: { line: 'Setting up a notify address', reads: null, changes: { 'PUT bots/:bot/jobs/:job': jobChanged } },
  new_job_notify_secret: { line: 'Making a new secret', reads: null, changes: { 'POST bots/:bot/jobs/:job/notify/setup': jobNotify } },
  job_notify_off: { line: 'Turning off a notify address', reads: null, changes: { 'DELETE bots/:bot/jobs/:job/notify/setup': jobNotify } },

  // The Chief's own jobs (#408), files (#383), pages, reminders and watches (ADR 248: what botdot read of a page or a mail).
  list_my_jobs: { line: 'Checking its jobs', reads: null },
  add_my_job: { line: 'Setting up a job of its own', reads: null, changes: { 'POST chief/jobs': (w) => tr(w.lang, 'Give the Chief the job {name}', { name: w.name }) } },
  update_my_job: { line: 'Changing a job of its own', reads: null, changes: { 'PUT chief/jobs/:chiefJob': (w) => tr(w.lang, "Change the Chief's job {name}", { name: w.chiefJob }) } },
  remove_my_job: { line: 'Removing a job of its own', reads: null, changes: { 'DELETE chief/jobs/:chiefJob': (w) => tr(w.lang, "Remove the Chief's job {name}", { name: w.chiefJob }) } },
  run_my_job: { line: 'Starting a job of its own', reads: null, changes: { 'POST chief/jobs/:chiefJob/run': (w) => tr(w.lang, "Run the Chief's job {name} now", { name: w.chiefJob }) } },
  save_page: { line: 'Saving a page', reads: null, changes: { 'POST chief/pages': FREE } },
  pin_file: { line: 'Keeping a file in mind', reads: null, changes: { 'PUT chief/files/:file': (w) => tr(w.lang, 'Change what the Chief keeps in mind: {file}', { file: w.file }) } },
  remind_me: { line: 'Setting a reminder', reads: null, changes: { 'POST chief/reminders': FREE } },
  list_reminders: { line: 'Checking the reminders', reads: null },
  cancel_reminder: { line: 'Cancelling a reminder', reads: null, changes: { 'DELETE chief/reminders/:reminder': FREE } },
  // What bots keep after in the background (ADR 381): the list quotes what they read outside.
  background_work: { line: 'Checking your bots', reads: 'web', marksWeb: true, changes: { 'POST bots/:bot/pursuits': (w) => tr(w.lang, 'Change {bot}', { bot: w.bot }), 'PUT bots/:bot/pursuits/:pursuit': (w) => tr(w.lang, 'Change {bot}', { bot: w.bot }), 'PUT chief/pursuits': FREE } },
  watch: { line: 'Setting a watch', reads: 'web', marksWeb: true, changes: { 'POST chief/watches': FREE } },
  list_watches: { line: 'Checking the watches', reads: 'web', marksWeb: true },
  stop_watch: { line: 'Stopping a watch', reads: null, changes: { 'DELETE chief/watches/:watch': FREE } },
};

// What the Chief's turns change on routes that no tool above calls: the steer hooks reading the owner's own messages (ADR 040), a
// build's own run (by its own key), a connected app's actions, which follow their own grants (ADR 047: a write waits on its own
// card, and an "Always allow" lets it through also after the web), and the last two.
const NO_TOOL = {
  'POST chief/steer': FREE, 'POST chief/steer-stop': FREE,
  'POST app-builds/run': FREE,
  'POST company/card-request': FREE, // a card's GET with its project's logins (#804): it only reads, by the key of that card's run alone
  'POST connectors/session/actions': FREE, 'POST connectors/session/run': FREE, 'POST connectors/session/wait': FREE,
  'POST connectors/session/custom-tools': FREE, 'POST connectors/session/custom-run': FREE,
  'POST bots/:bot/computer/restart': computer,
  'PUT dashboard/tiles/:tile/value': board,
};

// Tools of the Chief's turns that are not botdot's: Claude Code's own, and those of its connected apps and the owner's MCP
// servers (lib/connectors-mcp.js, ADR 047; lib/custom-mcp.js, ADR 266). reads: as above.
const ELSEWHERE = {
  Read: 'file', Grep: 'file',
  WebSearch: 'web', WebFetch: 'web', // a page's text, and what a search found, are the web's
  connector_run: 'app', connector_actions: 'web', // what an action answers is the app's; the list of actions is Composio's catalogue
  remote_call: 'app', remote_tools: 'web', // what a tool answers is the server's, and the tools' own words are its
  // File names, the Chief's skills, which ship with botdot, and its look-up of a tool's schema, which it makes before nearly
  // every call of a botdot tool.
  Glob: null, Skill: null, ToolSearch: null, TodoWrite: null, mcp__workspace__read_skill: null,
};

// ---------- a bot's tools ----------

// Their words while they run. A bot's tools have no other fact here: what one may do is decided by its run's token, and what it
// reads by the server.
const BOT = {
  recall: 'Looking through its memory', read_run: 'Reading an earlier run', other_runs: 'Looking at its other runs',
  list_jobs: 'Looking at its jobs', add_job: 'Setting up a job', update_job: 'Changing a job', remove_job: 'Removing a job',
  remind_me: 'Setting a reminder', list_reminders: 'Looking at its reminders', cancel_reminder: 'Cancelling a reminder',
  keep_after: 'Saving a note', log_step: 'Saving a note',
  watch: 'Setting a watch', list_watches: 'Looking at its watches', stop_watch: 'Stopping a watch',
  propose_job_call: 'Setting up a call', job_call: 'Looking at a call', job_call_off: 'Turning off a call',
  propose_job_notify: 'Setting up a notify address', job_notify_off: 'Turning off a notify address',
  withdraw_card: 'Taking back a card', ask_override: 'Asking for your OK', ask_without_proxy: 'Asking for your OK',
  ask_skill: 'Asking for a skill', ask_chief_for_tool: 'Asking the Chief of Staff for a tool', ask_chief_for_app: 'Asking for an app',
  remember: 'Saving a note', update_memory: 'Correcting a note', remove_note: 'Removing a note', restore_note: 'Bringing a note back', forget: 'Forgetting', set_pin: 'Pinning a note',
  create_skill: 'Writing a skill', update_skill: 'Changing a skill', update_instructions: 'Proposing a change to itself',
  // message_bot and ask_bot name the bot when it is known (lib/working-line.js).
  list_teammates: 'Looking at its teammates', message_bot: 'Messaging a teammate', ask_bot: 'Messaging a teammate', read_teammate_reply: "Reading a teammate's reply",
  send_to_chief: 'Writing to the Chief of Staff', hand_to_chief: 'Handing work to the Chief of Staff', list_handed_to_chief: 'Checking what the Chief of Staff has', take_back_from_chief: 'Taking work back from the Chief of Staff',
  post_to_room: 'Writing in a shared room', post_to_group: 'Writing in a group', group_note: 'Writing a note for the group',
  set_tile: 'Updating the Board', suggest_tile: 'Suggesting a tile', change_tile: 'Changing a tile',
  attach_file: 'Attaching a file', answer_file_comment: 'Answering a comment', save_page: 'Saving a page', pin_file: 'Keeping a file in mind', notify_owner: 'Writing to you',
  list_project_decisions: "Reading the project's decisions", log_project_decision: 'Noting a decision', read_project_source: "Reading the project's sources",
  list_project_todos: 'Looking at the to-do', add_project_todo: 'Adding a to-do', set_project_todo: 'Updating a to-do',
  list_project_cards: 'Looking at the board', add_project_card: 'Adding a card', change_project_card: 'Changing a card', refresh_project_card: 'Refreshing a card', remove_project_card: 'Removing a card',
  remove_project_goal: 'Removing a goal', arrange_project_board: 'Arranging the board',
  list_project_calendar: 'Looking at the calendar', add_project_event: 'Adding an event', set_project_event: 'Moving an event', remove_project_event: 'Removing an event',
  list_project_files: "Looking at the project's files", read_project_file: 'Reading a project file', write_project_file: 'Saving a project file', remove_project_file: 'Removing a project file',
  copy_to_project: 'Copying a file to the project', copy_from_project: 'Copying a file from the project',
  propose_project_plan: 'Drafting a project plan', team_chat: 'Writing to a team', set_report_rhythm: 'Setting when reports come', post_team_report: 'Writing a report',
};

// ---------- a change by its route ----------

const CHANGES = new Map(); // 'METHOD route' -> { free, title }
const ROUTES = []; // the same, to match a request with: [method, parts, change]
for (const changes of [...Object.values(CHIEF).map((t) => t.changes || {}), NO_TOOL]) {
  for (const [route, said] of Object.entries(changes)) {
    if (CHANGES.has(route)) continue;
    const change = typeof said === 'function' ? { free: false, title: said } : { free: said?.free === true, title: said?.title || null };
    const [method, at] = route.split(' ');
    CHANGES.set(route, change);
    ROUTES.push([method, at.split('/'), change]);
  }
}
// The change a request of the Chief's makes, by its method and the parts of its path: { free, title, at }, `at` the parts its
// route names ({ bot, job }). null for one no entry names: it is held, under the title of any change, until someone says otherwise.
function chiefChangeOf(method, parts) {
  // A route written out goes before one with a name in that place: vault/remove before vault/:key.
  const fits = ROUTES.filter(([m, at]) => m === method && at.length === parts.length && at.every((p, i) => (p.startsWith(':') ? parts[i] : p === parts[i])));
  const [found] = fits.sort((a, b) => a[1].filter((p) => p.startsWith(':')).length - b[1].filter((p) => p.startsWith(':')).length);
  return found ? { ...found[2], at: Object.fromEntries(found[1].flatMap((p, i) => (p.startsWith(':') ? [[p.slice(1), parts[i]]] : []))) } : null;
}

module.exports = { CHIEF, BOT, ELSEWHERE, NO_TOOL, chiefChangeOf };
