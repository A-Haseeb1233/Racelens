async function fetchEvents(base) {
  const res = await fetch(`${base}/__racelens/events`);
  if (!res.ok) return null; // the agent is off
  return res.json();
}

const isSelect = (e) => e.sql.trim().toUpperCase().startsWith('SELECT');
const isWrite = (e) => /^(UPDATE|INSERT)/i.test(e.sql.trim());

function printTimeline(events, path) {
  const mine = events.filter(e => e.route === `POST ${path}`);
  if (mine.length === 0) {
    console.log('No queries were recorded.');
    return;
  }

  const t0 = Math.min(...mine.map(e => e.start));
  const tEnd = Math.max(...mine.map(e => e.end));
  const WIDTH = 60;
  const scale = (t) =>
    Math.min(WIDTH - 1, Math.floor(((t - t0) / (tEnd - t0 || 1)) * WIDTH));

  // Group events by request
  const byReq = new Map();
  for (const e of mine) {
    if (!byReq.has(e.request)) byReq.set(e.request, []);
    byReq.get(e.request).push(e);
  }
  const reqIds = [...byReq.keys()].sort((a, b) => a - b);

  console.log(`Time: 0 to ${(tEnd - t0).toFixed(0)} ms   (S = SELECT, U = UPDATE/INSERT)`);
  for (const id of reqIds) {
    const line = Array(WIDTH).fill(' ');
    for (const e of byReq.get(id)) {
      const ch = isSelect(e) ? 'S' : 'U';
      const from = scale(e.start);
      const to = Math.max(from, scale(e.end));
      for (let i = from; i <= to; i++) line[i] = ch;
    }
    console.log(`R${String(id).padStart(2)} |${line.join('')}|`);
  }
  console.log(`(${reqIds.length} requests recorded)`);

  const selects = mine.filter(isSelect);
  const writes = mine.filter(isWrite);
  console.log('');
  if (selects.length === 0) {
    console.log('This endpoint has no separate SELECT: the check and the update happen in a single query.');
    return;
  }
  if (writes.length === 0) {
    console.log('No request performed a write.');
    return;
  }

  // After the first write, what had the other writing requests seen?
  const firstWrite = writes.reduce((a, b) => (b.start < a.start ? b : a));
  const writers = new Set(writes.map(e => e.request));
  const others = selects.filter(
    s => s.request !== firstWrite.request && writers.has(s.request));
  const sure = others.filter(s => s.end <= firstWrite.start);
  const maybe = others.filter(s => s.end > firstWrite.start && s.start < firstWrite.end);
  const stale = sure.length + maybe.length;

  console.log(`The first write came from R${firstWrite.request}.`);
  console.log(
    `${stale} other requests also wrote, after reading state that was read before or ` +
    `alongside that first write (certain: ${sure.length}, overlapping: ${maybe.length}).`);
  if (stale > 0) {
    console.log('They acted on stale state: a sign of a race condition.');
  }
}

module.exports = { fetchEvents, printTimeline };