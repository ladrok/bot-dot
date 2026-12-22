// The messages that wait for someone busy: a bot at work, or the Chief of Staff in one of its chats (ADR 374).
// One line of items for each of them, on disk before anyone hears of a change. An item the owner steered (ADR 040) is marked for the
// run or turn that goes on; that one reads it at its next tool call, once: here is what makes it once. What an item is, who may
// take one and in what words it is told are the caller's (bots.js, chief.js).
//
// lines: a Map of id -> [items], the caller's own (empty lines are not kept). save(): writes it. idOf(item): the name an item is
// known by to who sent it. label: how the log names whose line it is.
function create({ lines, save, idOf, label }) {
  const of = (id) => lines.get(id) || [];
  // Sets a line without writing it: whoever calls it saves.
  const put = (id, list) => { if (list.length) lines.set(id, list); else lines.delete(id); };
  const flights = new Map(); // who is handed something right now -> { ids, result }

  // Adds an item at the end. One that could not be written does not wait in memory either: what botdot says of it is what a restart would say.
  function add(id, item) {
    const before = of(id);
    put(id, [...before, item]);
    try { save(); } catch (e) { put(id, before); throw e; }
  }
  // Marks an item for the one at work (`to`: its run, or true). Not saved: not marked.
  function mark(item, to) {
    item.steering = to;
    try { save(); } catch (e) { delete item.steering; throw e; }
  }
  // Those marks go: who they were for has ended without reading them, and they wait as any message. Returns them.
  function unmark(id, match) {
    const left = of(id).filter((x) => x.steering && match(x));
    if (!left.length) return left;
    for (const x of left) delete x.steering;
    try { save(); } catch (e) { console.error(`[${label}] ${id}: ${e.message}`); }
    return left;
  }
  // Takes the first item that matches out, of one line or of any. Returns { id, item }, or null when none does.
  function pull(match, only = null) {
    for (const id of only ? [only] : [...lines.keys()]) {
      const list = of(id);
      const item = list.find(match);
      if (!item) continue;
      put(id, list.filter((x) => x !== item));
      try { save(); } catch (e) { put(id, list); throw e; } // it was not taken: it waits on, as on disk
      return { id, item };
    }
    return null;
  }

  // Hands `items` over to `holder`, the run or turn that goes on, so that each is read once:
  // - record() puts them on the holder's own record, and returns what takes them off it again. It comes first: a crash between the two
  //   saves leaves an item on both, and the caller's start drops it from the line then. When it throws, nothing changed.
  // - Then they leave the line. When that can't be saved they come off the record and wait on, except after a delivery (below).
  // deliver(): for an engine botdot hands the text to: resolves true once it was taken. Until then nothing changes, and a Take back of
  // one of them waits for the outcome (inFlight). What was delivered was read, so nothing takes it back once it is on
  // the record. Only when record() throws after a delivery does it wait on, and may be read again: it is on no record then.
  // going(): whether the holder still is the one at work, after the delivery.
  // Returns whether they were handed over: at once, or as a promise with `deliver`.
  function handOver(id, holder, items, { record, deliver = null, going = () => true, ids = items.map(idOf) }) {
    const commit = () => {
      const undo = record();
      if (!items.length) return true;
      const before = of(id);
      put(id, before.filter((x) => !items.includes(x)));
      try { save(); } catch (e) {
        if (deliver) console.error(`[${label}] ${id}: what was delivered is on record, but the line could not be saved: ${e.message}`);
        else { put(id, before); undo(); throw e; }
      }
      return true;
    };
    if (!deliver) return commit();
    const result = new Promise((resolve) => { resolve(deliver()); }).then((taken) => !!taken && going() && commit()).finally(() => { flights.delete(holder); });
    flights.set(holder, { ids: new Set(ids), result });
    return result;
  }
  // Whether something is being handed to it now: it takes nothing else until that has settled.
  const isTaking = (holder) => flights.has(holder);
  // The delivery an item is in, which a Take back waits for, or null.
  const inFlight = (itemId) => [...flights.values()].find((f) => f.ids.has(itemId))?.result || null;

  return { of, put, add, mark, unmark, pull, handOver, isTaking, inFlight };
}

module.exports = { create };
