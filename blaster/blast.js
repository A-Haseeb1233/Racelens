const config = require('./racelens.config');
const { takeSnapshot, diffSnapshots, printDiff, checkInvariants } = require('./snapshot');
const { fetchEvents, printTimeline } = require('./timeline');

const BASE = config.baseUrl;
const N = 20; // number of simultaneous requests
const name = process.argv[2] || 'withdraw';
const WARM = process.argv[3] !== 'cold'; // pass 'cold' to skip the connection warm-up
const sc = config.scenarios[name];

if (!sc) {
  console.error(`Scenario '${name}' not found. Options: ${Object.keys(config.scenarios).join(', ')}`);
  process.exit(1);
}
const ctx = { db: config.db, watch: sc.watch, invariants: sc.invariants };

// Preconnect: open N connections first (the server answers 404, which is fine)
async function warmUpConnections() {
  await Promise.all(
    Array.from({ length: N }, () =>
      fetch(`${BASE}/__warmup`).then(r => r.text())
    )
  );
}

// Difference between the first-query start times of the requests (arrival spread at the server)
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

  // Reset the data and clear old events
  await fetch(`${BASE}${sc.reset}`, { method: 'POST' });
  await fetch(`${BASE}/__racelens/clear`, { method: 'POST' });

  // Snapshot 1: before the test
  const before = await takeSnapshot(ctx);

  // Send N requests at the same time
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
  console.log(`${N} requests sent: ${ok} succeeded (200), ${rejected} rejected (400), ${other} other`);

  // Snapshot 2: after the test
  const after = await takeSnapshot(ctx);

  console.log('\n--- Database diff (before -> after) ---');
  printDiff(diffSnapshots(before, after));

  console.log('\n--- Invariants ---');
  const findings = await checkInvariants(ctx);
  if (findings.length === 0) {
    console.log('All invariants hold.');
  } else {
    for (const f of findings) {
      console.log(`VIOLATED: ${f.name}`);
      console.log('  Violating rows:', JSON.stringify(f.rows));
    }
  }

  console.log('\n--- Query timeline ---');
  const events = await fetchEvents(BASE);
  if (events === null) {
    console.log('The agent is off. Start the demo app with RACELENS=1.');
  } else {
    console.log(`Arrival spread of the requests at the server: ${arrivalSpread(events, sc.path).toFixed(0)} ms`);
    printTimeline(events, sc.path);
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Are the demo app (node server.js) and PostgreSQL running?');
});