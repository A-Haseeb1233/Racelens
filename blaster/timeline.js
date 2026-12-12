async function fetchEvents(base) {
  const res = await fetch(`${base}/__racelens/events`);
  if (!res.ok) return null; // agent band hai
  return res.json();
}

const isSelect = (e) => e.sql.trim().toUpperCase().startsWith('SELECT');
const isUpdate = (e) => e.sql.trim().toUpperCase().startsWith('UPDATE');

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

  console.log(`Waqt: 0 se ${(tEnd - t0).toFixed(0)} ms   (S = SELECT, U = UPDATE)`);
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

  // Nateeja: kitne requests ne UPDATE shuru hone se pehle hi balance parh liya?
  const selects = mine.filter(isSelect);
  const updates = mine.filter(isUpdate);
  console.log('');
  if (selects.length === 0) {
    console.log('Is endpoint mein alag SELECT nahi hai: check aur update ek hi query mein hain.');
    return;
  }
  if (updates.length === 0) {
    console.log('Kisi request ne UPDATE nahi kiya.');
    return;
  }
  const firstUpdateStart = Math.min(...updates.map(e => e.start));
  const updatedReqs = new Set(updates.map(e => e.request));
  const stale = selects.filter(
    s => s.end <= firstUpdateStart && updatedReqs.has(s.request));
  console.log(
    `${stale.length} requests ne balance tab parha jab tak koi bhi UPDATE shuru nahi hua tha, ` +
    `aur phir un sab ne UPDATE kar diya.`);
  if (stale.length > 1) {
    console.log('Yahi race condition ki wajah hai: check aur update ke beech gap.');
  }
}

module.exports = { fetchEvents, printTimeline };