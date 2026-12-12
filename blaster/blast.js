const config = require('./racelens.config');
const { takeSnapshot, diffSnapshots, printDiff, checkInvariants } = require('./snapshot');
const { fetchEvents, printTimeline } = require('./timeline');

const BASE = config.baseUrl;
const N = 20; // kitni requests ek saath
const name = process.argv[2] || 'withdraw';
const sc = config.scenarios[name];

if (!sc) {
  console.error(`Scenario '${name}' nahi mila. Options: ${Object.keys(config.scenarios).join(', ')}`);
  process.exit(1);
}
const ctx = { db: config.db, watch: sc.watch, invariants: sc.invariants };

async function main() {
  console.log(`Scenario: ${name} (${sc.path})`);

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
    printTimeline(events, sc.path);
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Kya server (node server.js) aur PostgreSQL chal rahe hain?');
});