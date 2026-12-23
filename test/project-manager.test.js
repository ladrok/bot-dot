// The Project Manager (ADR 217, ADR 230): with no bot picked, the Chief in a project's own chat writes in a team's chat,
// the team's turns know the message is the Chief's and not the owner's, the team's answer comes back to that chat as a
// turn of the Chief's, and a turn there is told the project's teams. With a bot picked, that bot does it from its own
// chat, and the project's chat stays the Chief's. Against a real botdot server and the stand-in for Claude.
process.env.BOT_DOT_RUNS_MAX = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, makeBot, waitFor, self } = require('./helpers');
const { shortName } = require('../public/mentions.js');
const chatHistory = require('../lib/chat-history');

let srv;
after(() => srv?.stop());

const reply = (bot, text) => fs.writeFileSync(path.join(srv.out, `result-${shortName(bot.name)}.txt`), text);
const teamChat = async (teamId) => (await srv.api('/group-chats')).data.find((g) => g.team === teamId) || null;

let lead, writer, team, pmChat, projectId;
before(async () => {
  srv = await startServer({ env: { BOT_DOT_GROUP_ROUTER: 'off', BOT_DOT_LEAD_DELAY_MS: 'off' } });
  lead = await makeBot(srv, { name: 'Planner', emoji: '🗂️', prompt: 'Plans the launch.' });
  writer = await makeBot(srv, { name: 'Copy', emoji: '📝', prompt: 'Writes the posts.' });
  await srv.api('/company', { method: 'POST', body: { start: 'A meal planner' } });
  projectId = (await srv.api('/company')).data.company.id;
  const r = await srv.api('/company/teams', { method: 'POST', body: { name: 'Launch', bots: [lead.id, writer.id], lead: lead.id } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  team = r.data.teams[0];
  pmChat = (await srv.api('/company/chief-chat', { method: 'POST' })).data.chatId;
  await waitFor(() => teamChat(team.id), { what: 'the team chat' });
});

test('the server says a project has its Project Manager', async () => {
  assert.ok((await srv.api('/version')).data.features.includes('project-manager'));
});

test("the Project Manager's message goes to the lead, as the Chief's, and the team's answer comes back to its chat", async () => {
  reply(lead, 'The launch post goes out Friday.');
  const asChief = (p, opts = {}) => srv.asChief(p, { ...opts, headers: { 'X-Chief-Chat': pmChat, ...opts.headers } });
  const sent = await asChief(`/company/teams/${encodeURIComponent('launch')}/message`, { method: 'POST', body: { text: 'When does the launch post go out?' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.equal(sent.data.by, 'chief');
  assert.deepEqual(sent.data.to, [lead.id], 'a message that names nobody goes to the lead');
  // The lead's turn is told the Project Manager wrote it, and is no run the owner started.
  const turn = await srv.nextRun((x) => x.args.includes(`${lead.emoji} ${lead.name}`), "the lead's turn");
  assert.match(turn.system + turn.stdin, /The Project Manager wrote the message below, not the owner/);
  const g = await teamChat(team.id);
  const chat = await waitFor(async () => {
    const c = (await srv.api(`/group-chats/${g.id}/chat`)).data;
    return c.items.some((x) => x.type === 'reply') && !c.working.length ? c : null;
  }, { what: "the lead's reply" });
  const m = chat.items.find((x) => x.type === 'message');
  assert.equal(m.by, 'chief', 'the apps draw it as the Chief\'s');
  const run = chat.items.find((x) => x.type === 'reply').run;
  assert.equal(chatHistory.ownerStarted((await srv.api(`/runs/${run.id}`)).data), false);
  // The team's answer: a turn of the Chief's in the project's own chat, told the lead's words as bots' text.
  const told = await srv.nextRun((x) => x.stdin.includes('<team-answer>'), "the Chief's turn about the team's answer");
  assert.match(told.stdin, /Launch, a team of the project, has answered your message/);
  assert.match(told.stdin, /The launch post goes out Friday\./);
  // The Chief reads the team's chat: who said what.
  const lines = await asChief(`/company/teams/${team.id}/chat`);
  assert.equal(lines.status, 200, JSON.stringify(lines.data));
  assert.deepEqual(lines.data.lines.map((l) => l.who), ['Project Manager', lead.name]);
});

test('a team that is not there, and the owner writing through the route, are refused', async () => {
  const none = await srv.asChief('/company/teams/nope/message', { method: 'POST', headers: { 'X-Chief-Chat': pmChat }, body: { text: 'Hi' } });
  assert.equal(none.status, 404);
  assert.match(none.data.error, /Its teams: "Launch"/);
  const owner = await srv.api(`/company/teams/${team.id}/message`, { method: 'POST', body: { text: 'Hi' } });
  assert.equal(owner.status, 403);
});

test("botdot's turns may write to teams a few times in a row, then the Chief tells the owner", async () => {
  fs.writeFileSync(path.join(srv.out, `result-${shortName(lead.name)}.txt`), 'PASS');
  const sent = [];
  for (let i = 0; i < 4; i++) sent.push(await srv.asChief(`/company/teams/${team.id}/message`, { method: 'POST', headers: { 'X-Chief-Chat': pmChat }, body: { text: `Ping ${i}` } }));
  const last = sent.at(-1);
  assert.equal(last.status, 429);
  assert.match(last.data.error, /Tell the owner where it stands/);
  // The lead takes those that were sent one at a time. They end here: one still going when a later test holds the runs would
  // be held too, and the lead's turn that test waits for would never start (#2569).
  const { id } = await teamChat(team.id);
  const chat = async () => (await srv.api(`/group-chats/${id}/chat`)).data;
  const pings = (await chat()).items.filter((x) => x.type === 'message' && /^Ping \d$/.test(x.text));
  assert.ok(pings.length > 0 && pings.length === sent.filter((x) => x.status === 201).length, `${pings.length} pings`);
  for (const ping of pings) {
    await srv.nextRun((x) => x.who === 'Planner' && x.stdin.includes(ping.text), `the lead's turn for "${ping.text}"`);
    await waitFor(async () => !(await chat()).working.some((w) => w.messageId === ping.id), { what: `the lead's turn for "${ping.text}" to end` });
  }
});

test("the owner's message in the project's own chat tells the Chief it is the Project Manager, with its teams", async () => {
  const r = await srv.api(`/chief/chats/${pmChat}/messages`, { method: 'POST', body: { text: 'How is the launch going?' } });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const turn = await srv.nextRun((x) => x.stdin.includes('How is the launch going?'), "the Chief's turn");
  assert.match(turn.stdin, /you are its Project Manager/);
  assert.match(turn.stdin, new RegExp(`"Launch" \\(team id ${team.id}\\): lead 🗂️ Planner \\(id ${lead.id}\\); members 📝 Copy \\(id ${writer.id}\\)`));
  assert.match(turn.stdin, new RegExp(`project id ${projectId}`));
  assert.match(turn.stdin, /My message: How is the launch going\?/);
});

test("the owner picks a bot as the Project Manager: it talks to the teams from its own chat, and the project's chat stays the Chief's (ADR 230)", async () => {
  const features = (await srv.api('/version')).data.features;
  assert.ok(features.includes('project-lead') && features.includes('project-manager-bot'));
  const boss = await makeBot(srv, { name: 'Boss', emoji: '🧭', prompt: 'Runs the meal planner launch.' });
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { lead: 'no-such-bot' } })).status, 400);
  const set = await srv.api('/company', { method: 'PATCH', body: { lead: boss.id } });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  assert.equal(set.data.lead, boss.id);
  // The project's own chat is the Chief's: no bot's head on it, and the Chief hands the teams' work to the bot.
  assert.equal((await srv.api('/chief')).data.chats.find((c) => c.id === pmChat)?.lead, undefined);
  await srv.api(`/chief/chats/${pmChat}/messages`, { method: 'POST', body: { text: 'Who runs the teams?' } });
  const chiefTurn = await srv.nextRun((x) => x.stdin.includes('Who runs the teams?'), "the Chief's turn in the project chat");
  assert.match(chiefTurn.stdin, new RegExp(`you are the owner's Chief of Staff in it\\. Its Project Manager is 🧭 Boss \\(bot id ${boss.id}\\)`));
  assert.match(chiefTurn.stdin, /goes to the Project Manager with run_bot/);
  assert.doesNotMatch(chiefTurn.stdin, /speak as that bot|you are its Project Manager/);

  // The bot's own run, the owner's message: told the project's teams, with team_chat.
  srv.hold();
  await srv.api(`/bots/${boss.id}/run`, { method: 'POST', body: { prompt: 'Ask Launch when the post goes out.' } });
  const own = await srv.nextRun((x) => x.self?.env && x.stdin.includes('Ask Launch when the post goes out.'), "the Project Manager's run");
  assert.equal(own.self.env.SELF_PM, '1');
  assert.match(own.stdin + own.system, new RegExp(`The owner picked you as the Project Manager of their project "A meal planner" \\(project id ${projectId}\\)`));
  assert.match(own.stdin + own.system, new RegExp(`"Launch" \\(team id ${team.id}\\): lead 🗂️ Planner`));
  reply(lead, 'Friday at nine.');
  const sent = await self(srv, own.self.env.RUN_TOKEN, 'team-chat', { team: 'Launch', text: 'When does the post go out?' });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.deepEqual([sent.data.by, sent.data.as], ['chief', boss.id], 'drawn with its own head and name');
  srv.release(own); // held still: each run below waits until it is let go, so its key stays good
  // The team's turn is told the bot wrote it, not the owner.
  const turn = await srv.nextRun((x) => x.args.includes(`${lead.emoji} ${lead.name}`) && (x.stdin + x.system).includes('When does the post go out?'), "the lead's turn");
  assert.match(turn.system + turn.stdin, /the Project Manager\] 🧭 Boss/);
  assert.match(turn.system + turn.stdin, /The Project Manager wrote the message below, not the owner/);
  assert.equal(turn.self.env.SELF_PM, '0', "a team's turn answers as a member");
  // In a turn of a team's chat no bot writes with team_chat, the Project Manager neither, and a bot that runs no
  // project never does.
  await srv.api('/company', { method: 'PATCH', body: { lead: lead.id } });
  const inTurn = await self(srv, turn.self.env.RUN_TOKEN, 'team-chat', { team: team.id });
  assert.equal(inTurn.status, 403);
  assert.match(inTurn.data.error, /not a turn in a team's chat/);
  assert.throws(() => require('../lib/project-manager').projectOfManager(writer.id, { team: team.id }), /no project's Project Manager/);
  await srv.api('/company', { method: 'PATCH', body: { lead: boss.id } });
  srv.release(turn);
  // The team's answer comes back to the bot's own chat, in a run botdot starts.
  const told = await srv.nextRun((x) => x.args.includes(`${boss.emoji} ${boss.name}`) && x.stdin.includes('<team-answer>'), "the Project Manager's run with the team's answer");
  assert.match(told.stdin, /Launch, a team of the project "A meal planner", has answered your message in its chat/);
  assert.match(told.stdin, /Friday at nine\./);
  assert.equal(told.self.env.SELF_PM, '1');
  // It reads the team's chat; a bot that runs no project may not.
  const read = await self(srv, told.self.env.RUN_TOKEN, 'team-chat', { team: team.id });
  assert.equal(read.status, 200, JSON.stringify(read.data));
  assert.ok(read.data.lines.some((l) => l.text === 'When does the post go out?'));
  srv.unhold();
  srv.release(told);

  // None again, or its bot deleted: the Chief is the Project Manager in the project's chat.
  assert.equal((await srv.api('/company', { method: 'PATCH', body: { lead: null } })).data.lead, undefined);
  await srv.api('/company', { method: 'PATCH', body: { lead: boss.id } });
  await waitFor(async () => !(await srv.api(`/bots/${boss.id}`)).data.running, { what: "the Project Manager's run to end" });
  assert.equal((await srv.api(`/bots/${boss.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await srv.api('/company')).data.company.lead, undefined);
});

test("a bot that manages two projects has its own count of botdot's writes in each (#1828)", async () => {
  const boss = await makeBot(srv, { name: 'Dual', emoji: '🎛️', prompt: 'Runs two projects.' });
  const made = await srv.api('/company', { method: 'POST', body: { start: 'A second project' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const second = made.data.id;
  const at = (p, id) => `${p}?project=${encodeURIComponent(id)}`;
  const t2 = (await srv.api(at('/company/teams', second), { method: 'POST', body: { name: 'Side', bots: [lead.id, writer.id], lead: lead.id } })).data.teams[0];
  await waitFor(() => teamChat(t2.id), { what: "the second project's team chat" });
  assert.equal((await srv.api(at('/company', projectId), { method: 'PATCH', body: { lead: boss.id } })).status, 200);
  assert.equal((await srv.api(at('/company', second), { method: 'PATCH', body: { lead: boss.id } })).status, 200);
  // A run botdot starts counts; one the owner starts does not. So the team's answer, a run botdot starts, writes.
  reply(lead, 'Both are on track.');
  srv.hold();
  await srv.api(`/bots/${boss.id}/run`, { method: 'POST', body: { prompt: 'Keep both projects going.' } });
  const own = await srv.nextRun((x) => x.self?.env && x.stdin.includes('Keep both projects going.'), "the Project Manager's run");
  assert.equal((await self(srv, own.self.env.RUN_TOKEN, 'team-chat', { project: projectId, team: team.id, text: 'How is it going?' })).status, 201);
  srv.release(own);
  const turn = await srv.nextRun((x) => x.args.includes(`${lead.emoji} ${lead.name}`) && (x.stdin + x.system).includes('How is it going?'), "the lead's turn");
  srv.release(turn);
  const told = await srv.nextRun((x) => x.args.includes(`${boss.emoji} ${boss.name}`) && x.stdin.includes('<team-answer>'), "the Project Manager's run with the team's answer");
  const write = (project, team, i) => self(srv, told.self.env.RUN_TOKEN, 'team-chat', { project, team, text: `Ping ${i}` });
  const hops = require('../lib/project-manager').MAX_HOPS;
  // The first project's allowance is used up: its next write is refused...
  for (let i = 0; i < hops; i++) assert.equal((await write(projectId, team.id, i)).status, 201, `write ${i + 1} in the first project`);
  const refused = await write(projectId, team.id, hops);
  assert.equal(refused.status, 429);
  assert.match(refused.data.error, /Tell the owner where it stands/);
  // ...and the second project still has its whole one.
  for (let i = 0; i < hops; i++) assert.equal((await write(second, t2.id, i)).status, 201, `write ${i + 1} in the second project`);
  assert.equal((await write(second, t2.id, hops)).status, 429);
  srv.unhold();
  srv.release(told);
});

test("the owner writing to the bot starts its count again in every project, not only the one its run writes to (#1828)", async () => {
  const boss = await makeBot(srv, { name: 'Owned', emoji: '🪑', prompt: 'Runs two projects.' });
  const made = await srv.api('/company', { method: 'POST', body: { start: 'A third project' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const other = made.data.id;
  const at = (p, id) => `${p}?project=${encodeURIComponent(id)}`;
  const t3 = (await srv.api(at('/company/teams', other), { method: 'POST', body: { name: 'Third', bots: [lead.id, writer.id], lead: lead.id } })).data.teams[0];
  await waitFor(() => teamChat(t3.id), { what: "the third project's team chat" });
  assert.equal((await srv.api(at('/company', projectId), { method: 'PATCH', body: { lead: boss.id } })).status, 200);
  assert.equal((await srv.api(at('/company', other), { method: 'PATCH', body: { lead: boss.id } })).status, 200);
  const hops = require('../lib/project-manager').MAX_HOPS;
  // Lets every run that is held go, until nothing has run or waited for two seconds: a turn's end may start the next
  // one (a team's answer comes back as a run). groups=1: the lead's turns in its teams' chats too, which else are not listed.
  const idle = async () => {
    let since = Date.now();
    await waitFor(async () => {
      for (const x of srv.runs()) srv.release(x);
      if (((await srv.api('/runs?groups=1')).data || []).some((r) => ['running', 'queued'].includes(r.status))) since = Date.now();
      return Date.now() - since > 2000;
    }, { timeout: 40_000, what: 'the queued turns to end' });
  };
  srv.unhold();
  await idle(); // the earlier test's queued turns
  const ownRun = async (prompt) => {
    srv.hold();
    await srv.api(`/bots/${boss.id}/run`, { method: 'POST', body: { prompt } });
    return srv.nextRun((x) => x.self?.env && x.stdin.includes(prompt), "the Project Manager's run");
  };
  const told = (answer, what) => srv.nextRun((x) => x.args.includes(`${boss.emoji} ${boss.name}`) && x.stdin.includes('<team-answer>') && x.stdin.includes(answer), what);
  const write = (run, project, team, text) => self(srv, run.self.env.RUN_TOKEN, 'team-chat', { project, team, text });
  reply(lead, 'Noted once.');
  // The owner starts a run; its write brings the team's answer back as a run botdot starts. That run uses up the second project's allowance.
  const own = await ownRun('Keep both going.');
  assert.equal((await write(own, projectId, team.id, 'Status?')).status, 201);
  srv.release(own);
  srv.release(await srv.nextRun((x) => x.args.includes(`${lead.emoji} ${lead.name}`) && (x.stdin + x.system).includes('Status?'), "the lead's turn"));
  const first = await told('Noted once.', "the Project Manager's run with the team's answer");
  for (let i = 0; i < hops; i++) assert.equal((await write(first, other, t3.id, `Ping ${i}`)).status, 201);
  assert.equal((await write(first, other, t3.id, 'One more')).status, 429, 'the third project is used up');
  srv.release(first);
  srv.unhold();
  await idle();
  // The owner writes to the bot again and its run writes in the FIRST project: that must start the third project's count too.
  reply(lead, 'Noted twice.');
  const own2 = await ownRun('Back again.');
  assert.equal((await write(own2, projectId, team.id, 'Status again?')).status, 201);
  srv.release(own2);
  srv.release(await srv.nextRun((x) => x.args.includes(`${lead.emoji} ${lead.name}`) && (x.stdin + x.system).includes('Status again?'), "the lead's turn"));
  const second = await told('Noted twice.', "the Project Manager's run with the next answer");
  assert.equal((await write(second, other, t3.id, 'After the owner wrote')).status, 201, 'no 429 right after the owner wrote');
  srv.unhold();
  srv.release(second);
});

test("a Chief chat has one count across the projects it writes to (#1828, ADR 217)", async () => {
  const made = await srv.api('/company', { method: 'POST', body: { start: 'A fourth project' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const at = (p, id) => `${p}?project=${encodeURIComponent(id)}`;
  const t4 = (await srv.api(at('/company/teams', made.data.id), { method: 'POST', body: { name: 'Fourth', bots: [lead.id, writer.id], lead: lead.id } })).data.teams[0];
  await waitFor(() => teamChat(t4.id), { what: "the fourth project's team chat" });
  const hops = require('../lib/project-manager').MAX_HOPS;
  // A project's own Chief chat no turn of the owner's stands in: botdot's turns there write alternately in two projects.
  const chat = (await srv.api(at('/company/chief-chat', made.data.id), { method: 'POST' })).data.chatId;
  const chief = (id, i) => srv.asChief(`/company/teams/${id}/message`, { method: 'POST', headers: { 'X-Chief-Chat': chat }, body: { text: `Chief ping ${i}` } });
  const results = [];
  for (let i = 0; i < hops + 1; i++) results.push((await chief(i % 2 ? t4.id : team.id, i)).status);
  assert.deepEqual(results, [...Array(hops).fill(201), 429], 'three writes in all, not three in each project');
});
