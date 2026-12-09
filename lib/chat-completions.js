// Adapt the text and function-tool subset of Responses. Codex still owns the tool loop.
const { createHash, randomUUID } = require('node:crypto');

const protocol = 'chat-completions';
const resource = 'chat/completions';
const unsupported = () => Object.assign(new Error('Unsupported Chat Completions input or tool'), { code: 'chat-completions-unsupported', status: 400 });
const badStream = () => new Error('Invalid Chat Completions stream');
const roles = new Map([['system', 'system'], ['developer', 'system'], ['user', 'user'], ['assistant', 'assistant']]);
const textParts = new Set(['input_text', 'output_text', 'text']);

function text(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || !content.every((part) => textParts.has(part?.type) && typeof part.text === 'string')) throw unsupported();
  return content.map((part) => part.text).join('');
}

// Keep an alias stable when replaying history and distinct across MCP servers, within the API's 64-character limit.
function alias(namespace, name) {
  if (typeof name !== 'string' || (namespace !== undefined && typeof namespace !== 'string')) throw unsupported();
  const suffix = createHash('sha256').update(JSON.stringify([namespace, name])).digest('hex').slice(0, 16);
  return `${name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 47)}_${suffix}`;
}

function requestBody({ model, input, instructions, tools, tool_choice, parallel_tool_calls }) {
  const functions = new Map();
  const chatTools = tools.flatMap(({ name: namespace, tools: members }) => members.map((member) => {
    if (member.type !== 'function') throw unsupported();
    const name = alias(namespace, member.name);
    functions.set(name, { namespace, name: member.name });
    return { type: 'function', function: { name, description: member.description, parameters: member.parameters } };
  }));

  const messages = [];
  if (instructions) messages.push({ role: 'system', content: text(instructions) });
  const items = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
  if (!Array.isArray(items)) throw unsupported();
  let pending;
  for (const item of items) {
    if ((!item?.type || item.type === 'message') && roles.has(item?.role)) {
      if (pending?.size) throw unsupported();
      messages.push({ role: roles.get(item.role), content: text(item.content) });
    } else if (item?.type === 'function_call') {
      if (typeof item.call_id !== 'string' || !item.call_id || typeof item.arguments !== 'string') throw unsupported();
      if (!pending) {
        pending = new Set();
        const previous = messages.at(-1);
        if (previous?.role === 'assistant' && !previous.tool_calls) previous.tool_calls = [];
        else messages.push({ role: 'assistant', content: null, tool_calls: [] });
      }
      const last = messages.at(-1);
      if (last.role !== 'assistant' || !last.tool_calls || pending.has(item.call_id)) throw unsupported();
      pending.add(item.call_id);
      last.tool_calls.push({ id: item.call_id, type: 'function', function: { name: alias(item.namespace, item.name), arguments: item.arguments } });
    } else if (item?.type === 'function_call_output') {
      if (!pending?.delete(item.call_id)) throw unsupported();
      messages.push({ role: 'tool', tool_call_id: item.call_id, content: text(item.output) });
      if (!pending.size) pending = undefined;
    } else throw unsupported();
  }
  if (pending?.size || !messages.length) throw unsupported();
  return { functions, body: {
    model, messages, stream: true,
    ...(chatTools.length ? { tools: chatTools, tool_choice, ...(parallel_tool_calls === undefined ? {} : { parallel_tool_calls }) } : {}),
  } };
}

function redactor(key) {
  let tail = '';
  return (value, final = false) => {
    value = tail + value;
    tail = '';
    if (!key) return value;
    value = value.replaceAll(key, '[key]');
    if (!final) {
      const start = Math.max(0, value.length - key.length + 1);
      for (let i = value.indexOf(key[0], start); i >= 0; i = value.indexOf(key[0], i + 1)) {
        if (!key.startsWith(value.slice(i))) continue;
        tail = value.slice(i);
        value = value.slice(0, i);
        break;
      }
    }
    return value;
  };
}

async function* responseEvents(events, { model, functions, key }) {
  const id = randomUUID();
  const base = { id: `resp_${id}`, model };
  const output = [];
  const calls = new Map();
  const callIds = new Set();
  const redact = redactor(key);
  let message;
  let finish;
  let usage;
  let created = false;
  const event = (type, fields) => ({ type, ...fields });
  const deltaEvent = (delta) => event('response.output_text.delta', { item_id: message.id, output_index: 0, content_index: 0, delta });
  for await (const chunk of events) {
    if (chunk?.error || !Array.isArray(chunk?.choices) || chunk.choices.length > 1) throw badStream();
    if (Number.isSafeInteger(chunk.usage?.prompt_tokens) && Number.isSafeInteger(chunk.usage?.completion_tokens)) {
      const { prompt_tokens, completion_tokens } = chunk.usage;
      usage = { input_tokens: prompt_tokens, output_tokens: completion_tokens, total_tokens: prompt_tokens + completion_tokens };
    }
    if (!chunk.choices.length) continue; // Providers can send a usage-only chunk after the final choice.
    const { index, delta, finish_reason: reason } = chunk.choices[0] || {};
    if (delta?.function_call || delta?.audio) throw unsupported();
    if (index !== 0 || !delta || typeof delta !== 'object' || finish || delta.refusal ||
        (delta.content != null && typeof delta.content !== 'string')) throw badStream();
    if (!created) {
      yield event('response.created', { response: { ...base, status: 'in_progress', output: [] } });
      created = true;
    }
    if (delta.content) {
      if (!message) {
        message = { type: 'message', id: `msg_${id}`, role: 'assistant', content: [], status: 'in_progress' };
        yield event('response.output_item.added', { output_index: 0, item: message });
        message = { ...message, content: [{ type: 'output_text', text: '', annotations: [] }] };
      }
      const part = redact(delta.content);
      message.content[0].text += part;
      if (part) yield deltaEvent(part);
    }
    if (delta.tool_calls !== undefined) {
      if (!Array.isArray(delta.tool_calls)) throw badStream();
      for (const part of delta.tool_calls) {
        if ((part?.type !== undefined && part.type !== 'function') || part?.custom) throw unsupported();
        if (!Number.isInteger(part?.index) || part.index < 0 || part.index >= 128) throw badStream();
        if (!calls.has(part.index)) calls.set(part.index, { id: '', name: '', args: '' });
        const call = calls.get(part.index);
        for (const [field, fragment] of [['id', part.id], ['name', part.function?.name], ['args', part.function?.arguments]]) {
          if (fragment === undefined) continue;
          if (typeof fragment !== 'string') throw badStream();
          call[field] += fragment;
        }
      }
    }
    if (reason != null) {
      if (!['stop', 'tool_calls'].includes(reason)) throw badStream();
      finish = reason;
    }
  }
  // Some compatible servers end a completed function batch with 'stop'.
  if (!finish || (finish === 'tool_calls' && !calls.size) || (!message && !calls.size)) throw badStream();
  // Validate the entire batch before emitting any executable function call.
  const items = [...calls.entries()].sort(([a], [b]) => a - b).map(([index, call]) => {
    const fn = functions.get(call.name);
    if (!fn) throw unsupported();
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(call.id) || callIds.has(call.id) || (key && call.id.includes(key))) throw badStream();
    const args = JSON.parse(call.args);
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw badStream();
    if (key && JSON.stringify(args).includes(JSON.stringify(key).slice(1, -1))) throw badStream();
    callIds.add(call.id);
    return { type: 'function_call', id: `fc_${id}_${index}`, status: 'completed', ...fn, call_id: call.id, arguments: call.args };
  });
  if (message) {
    const tail = redact('', true);
    message.content[0].text += tail;
    if (tail) yield deltaEvent(tail);
    const item = { ...message, status: 'completed', phase: calls.size ? 'commentary' : 'final_answer' };
    output.push(item);
    yield event('response.output_item.done', { output_index: 0, item });
  }
  for (const item of items) {
    const output_index = output.length;
    yield event('response.output_item.added', { output_index, item: { ...item, arguments: '', status: 'in_progress' } });
    yield event('response.function_call_arguments.delta', { output_index, item_id: item.id, delta: item.arguments });
    yield event('response.function_call_arguments.done', { output_index, item_id: item.id, arguments: item.arguments });
    yield event('response.output_item.done', { output_index, item });
    output.push(item);
  }
  yield event('response.completed', { response: { ...base, status: 'completed', output, usage } });
}

module.exports = { protocol, resource, unsupported, requestBody, responseEvents };
