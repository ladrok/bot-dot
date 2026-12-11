const { StringDecoder } = require('node:string_decoder');

// Read complete SSE frames and bound an unfinished line as well as a whole event.
async function* events(res, frameLimit, totalLimit = Infinity) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let data = [];
  let frameSize = 0;
  let total = 0;
  for await (const chunk of res) {
    if ((total += chunk.length) > totalLimit) throw new Error('Model stream is too large');
    pending += decoder.write(chunk);
    let start = 0;
    for (let end; (end = pending.indexOf('\n', start)) !== -1; start = end + 1) {
      if ((frameSize += end - start + 1) > frameLimit) throw new Error('Model event is too large');
      const line = pending.slice(start, end).replace(/\r$/, '');
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line) continue;
      frameSize = 0;
      if (!data.length) continue;
      const raw = data.join('\n');
      data = [];
      if (raw === '[DONE]') return;
      yield JSON.parse(raw);
    }
    pending = pending.slice(start);
    if (pending.length + frameSize > frameLimit) throw new Error('Model event is too large');
  }
}

module.exports = { events };
