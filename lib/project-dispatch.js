// An approved project plan runs in order. Only the recorded run, not a checked box or a chat message,
// can release the next step. The run IDs are assigned before any work is started.
const { randomUUID } = require('node:crypto');
const error = (message, status) => Object.assign(new Error(message), { status });
const validText = (v, max) => typeof v === 'string' && v.trim() && v.trim().length <= max;
const terminal = new Set(['done', 'failed', 'stopped']);
const active = (p) => p?.approved && !p.steps.every((s) => terminal.has(s.status)) && !p.steps.some((s) => ['failed', 'stopped'].includes(s.status));

function propose(current, steps, { manager = null, members, id = randomUUID(), scope = null }) {
  if (active(current)) throw error('This project already has an approved plan in progress.', 409);
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 3) throw error('A project plan has two or three ordered steps.', 400);
  const items = steps.map((s) => {
    if (!s || !members.includes(s.bot) || !validText(s.task, 1000) || !Array.isArray(s.tools) || s.tools.length > 8 || s.tools.some((x) => !validText(x, 100))) {
      throw error('Each step needs a project bot, an assignment, and its required tools (or an empty list).', 400);
    }
    const approvals = s.approvals ?? [];
    if (!Array.isArray(approvals) || approvals.length > 8 || approvals.some((x) => !validText(x, 160))) throw error('List the required approvals for each step, or leave the list empty.', 400);
    return { bot: s.bot, ...(validText(s.team, 64) ? { team: s.team } : {}), task: s.task.trim(), tools: s.tools.map((x) => x.trim()), approvals: approvals.map((x) => x.trim()) };
  });
  return { id, manager, scope, steps: items };
}
function approve(plan, id, runId = () => randomUUID()) {
  if (!plan || plan.id !== id) throw error('This project plan changed. Review it again.', 409);
  if (plan.approved) return plan;
  return { ...plan, approved: true, steps: plan.steps.map((s, i) => ({ ...s, status: 'queued', runId: runId(i) })) };
}

function advance(plan, { read, readOutput = read, start }) {
  if (!active(plan)) return plan;
  const i = plan.steps.findIndex((s) => s.status !== 'done');
  const step = plan.steps[i];
  const recorded = read(step.runId, step.bot);
  let status = recorded?.status;
  if (!recorded) {
    const previous = i ? readOutput(plan.steps[i - 1].outputRunId, plan.steps[i - 1].bot, plan.steps[i - 1].runId) : null;
    if (i && (previous?.status !== 'done' || !previous.output)) status = 'failed';
    else {
      const result = start(step, previous?.output);
      status = ({ started: 'running', queued: 'queued', already_queued: 'queued', full: 'queued' })[result] || 'failed';
    }
  }
  if (status === 'done' && step.waitedRunId && (recorded?.id || step.runId) === step.waitedRunId) status = 'needs-approval';
  if (status === 'done' && !recorded?.output) status = 'failed';
  const waitedRunId = status === 'needs-approval' && recorded?.ended ? recorded.id || step.runId : step.waitedRunId;
  if (!status || (status === step.status && waitedRunId === step.waitedRunId)) return plan;
  const steps = plan.steps.slice();
  steps[i] = { ...step, status, ...(waitedRunId ? { waitedRunId } : {}), ...(status === 'done' ? { outputRunId: recorded.id || step.runId } : {}) };
  return { ...plan, steps };
}
function clean(plan) {
  try {
    if (!plan || !validText(plan.id, 64)) return null;
    const items = propose(null, plan.steps, { id: plan.id, scope: /^[a-f0-9]{64}$/.test(plan.scope || '') ? plan.scope : null, manager: validText(plan.manager, 64) ? plan.manager : null,
      members: plan.steps.map((s) => s?.bot).filter((b) => validText(b, 64)) });
    if (plan.approved !== true) return items;
    const statuses = ['queued', 'running', 'needs-approval', ...terminal];
    return { ...items, approved: true, steps: items.steps.map((s, i) => {
      const was = plan.steps[i];
      if (!/^[\w-]{1,80}$/.test(was.runId || '') || !statuses.includes(was.status)) throw error('Invalid saved project step.', 400);
      return { ...s, runId: was.runId, status: was.status, ...(Array.isArray(was.logins) ? { logins: was.logins.filter((x) => /^[a-f0-9]{8}$/.test(x)) } : {}), ...(was.waitedRunId && /^[\w-]{1,80}$/.test(was.waitedRunId) ? { waitedRunId: was.waitedRunId } : {}), ...(was.outputRunId && /^[\w-]{1,80}$/.test(was.outputRunId) ? { outputRunId: was.outputRunId } : {}) };
    }) };
  } catch { return null; }
}
function stop(plan, root) {
  if (!active(plan)) return plan;
  const i = plan.steps.findIndex((s) => s.status !== 'done');
  if (plan.steps[i]?.runId !== root) return plan;
  const steps = plan.steps.slice();
  steps[i] = { ...steps[i], status: 'stopped' };
  return { ...plan, steps };
}
function login(plan, root, id, pending) {
  if (!active(plan)) return plan;
  const i = plan.steps.findIndex((s) => s.status !== 'done');
  const step = plan.steps[i];
  if (step?.runId !== root || !!step.logins?.includes(id) === pending) return plan;
  const steps = plan.steps.slice();
  steps[i] = { ...step, logins: pending ? [...(step.logins || []), id] : step.logins.filter((x) => x !== id) };
  return { ...plan, steps };
}
function view(plan) {
  if (!plan) return null;
  const { scope, ...shown } = plan;
  return { ...shown, steps: shown.steps.map(({ waitedRunId, logins, ...step }) => step) };
}
module.exports = { propose, approve, advance, clean, active, stop, login, view };
