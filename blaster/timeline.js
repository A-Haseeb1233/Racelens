async function fetchEvents(base) {
  const res = await fetch(`${base}/__racelens/events`);
  if (!res.ok) return null; // agent band hai
  return res.json();
}

const isSelect = (e) => e.sql.trim().toUpperCase().startsWith('SELECT');
const isWrite = (e) => /^(UPDATE|INSERT)/i.test(e.sql.trim());

function printTimeline(events, path) {
  const mine = events.filter(e => e.route === `POST ${path}`);
  if (mine.length === 0) {
    console.log('Koi query record nahi hui.');
    return;
  }

  const t0 = Math.min(...mine.map(e => e.start));
  const tEnd = Math.max(...mine.map(e => e.end));
  const WIDTH = 60;
  const scale = (t) =>
    Math.min(WIDTH - 1, Math.floor(((t - t0) / (tEnd - t0 || 1)) * WIDTH));

  // request ke hisaab se group
  const byReq = new Map();
  for (const e of mine) {
    if (!byReq.has(e.request)) byReq.set(e.request, []);
    byReq.get(e.request).push(e);
  }
  const reqIds = [...byReq.keys()].sort((a, b) => a - b);

  console.log(`Waqt: 0 se ${(tEnd - t0).toFixed(0)} ms   (S = SELECT, U = UPDATE/INSERT)`);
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
  console.log(`(${reqIds.length} requests ki queries record hui)`);

  const selects = mine.filter(isSelect);
  const writes = mine.filter(isWrite);
  console.log('');
  if (selects.length === 0) {
    console.log('Is endpoint mein alag SELECT nahi hai: check aur update ek hi query mein hain.');
    return;
  }
  if (writes.length === 0) {
    console.log('Kisi request ne write nahi kiya.');
    return;
  }

  // Pehli write ke baad likhne wali baqi requests ne kya dekha tha?
  const firstWrite = writes.reduce((a, b) => (b.start < a.start ? b : a));
  const writers = new Set(writes.map(e => e.request));
  const others = selects.filter(
    s => s.request !== firstWrite.request && writers.has(s.request));
  const sure = others.filter(s => s.end <= firstWrite.start);
  const maybe = others.filter(s => s.end > firstWrite.start && s.start < firstWrite.end);
  const stale = sure.length + maybe.length;

  console.log(`Pehli write R${firstWrite.request} ki thi.`);
  console.log(
    `Us ke ilawa ${stale} aur requests ne write kiya, jin ka SELECT pehli write se pehle ` +
    `ya us ke saath ho chuka tha (pakka: ${sure.length}, overlap: ${maybe.length}).`);
  if (stale > 0) {
    console.log('Yani unhon ne purani state dekh kar faisla kiya: race condition ka nishan.');
  }
}

module.exports = { fetchEvents, printTimeline };