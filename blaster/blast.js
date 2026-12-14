const config = require('./racelens.config');
const { takeSnapshot, diffSnapshots, printDiff, checkInvariants } = require('./snapshot');
const { fetchEvents, printTimeline } = require('./timeline');

const BASE = config.baseUrl;
const N = 20; // kitni requests ek saath
const name = process.argv[2] || 'withdraw';
const WARM = process.argv[3] !== 'cold'; // 'cold' likhein to warm-up skip hoga
const sc = config.scenarios[name];

if (!sc) {
  console.error(`Scenario '${name}' nahi mila. Options: ${Object.keys(config.scenarios).join(', ')}`);
  process.exit(1);
}
const ctx = { db: config.db, watch: sc.watch, invariants: sc.invariants };

// Preconnect: N connections pehle se khol do (jawab 404 aata hai, koi masla nahi)
async function warmUpConnections() {
  await Promise.all(
    Array.from({ length: N }, () =>
      fetch(`${BASE}/__warmup`).then(r => r.text())
    )
  );
}

// Har request ki pehli query ki shuruaat mein farq (server tak pohanchne ka farq)
function arrivalSpread(events, path) {
  const mine = events.filter(e => e.route === `POST ${path}`);
  const first = new Map();
  for (const e of mine) {
    if (!first.has(e.request) || e.start < first.get(e.request)) {
      first.set(e.request, e.start);
    }
  }
  const starts = [...first.values()];
  if (starts.length === 0) return 0;
  return Math.max(...starts) - Math.min(...starts);
}

async function main() {
  console.log(`Scenario: ${name} (${sc.path}) | connections: ${WARM ? 'warm' : 'cold'}`);

  if (WARM) await warmUpConnections();

  // Data reset karo aur purane events saaf karo
  await fetch(`${BASE}${sc.reset}`, { method: 'POST' });
  await fetch(`${BASE}/__racelens/clear`, { method: 'POST' });

  // Tasveer 1: test se pehle
  const before = await takeSnapshot(ctx);

  // N requests EK SAATH bhejo
  const requests = Array.from({ length: N }, () =>
    fetch(`${BASE}${sc.path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sc.body)
    }).then(r => r.status)
  );
  const statuses = await Promise.all(requests);

  const ok = statuses.filter(s => s === 200).length;
  const rejected = statuses.filter(s => s === 400).length;
  const other = statuses.length - ok - rejected;
  console.log(`${N} requests bheji: ${ok} kamyab (200), ${rejected} reject (400), ${other} dusre`);

  // Tasveer 2: test ke baad
  const after = await takeSnapshot(ctx);

  console.log('\n--- Database Diff (pehle -> baad) ---');
  printDiff(diffSnapshots(before, after));

  console.log('\n--- Invariants ---');
  const findings = await checkInvariants(ctx);
  if (findings.length === 0) {
    console.log('Sab invariants theek hain.');
  } else {
    for (const f of findings) {
      console.log(`TOOT GAYA: ${f.name}`);
      console.log('  Galat rows:', JSON.stringify(f.rows));
    }
  }

  console.log('\n--- Query Timeline ---');
  const events = await fetchEvents(BASE);
  if (events === null) {
    console.log('Agent band hai. Server ko RACELENS=1 ke saath chalayein.');
  } else {
    console.log(`Requests ke server tak pohanchne mein farq: ${arrivalSpread(events, sc.path).toFixed(0)} ms`);
    printTimeline(events, sc.path);
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Kya server (node server.js) aur PostgreSQL chal rahe hain?');
});