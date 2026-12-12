const config = require('./racelens.config');
const { takeSnapshot, diffSnapshots, printDiff, checkInvariants } = require('./snapshot');
const { fetchEvents, printTimeline } = require('./timeline');

const BASE = config.baseUrl;
const N = 20; // kitni requests ek saath
const arg = process.argv[2] || 'withdraw'; // withdraw ya withdraw-fixed
const PATH = '/' + arg.replace(/^\/+/, '');

async function main() {
  console.log('Test endpoint:', PATH);

  // Balance wapas 100 karo, aur purane events saaf karo
  await fetch(`${BASE}/reset`, { method: 'POST' });
  await fetch(`${BASE}/__racelens/clear`, { method: 'POST' });

  // Tasveer 1: test se pehle
  const before = await takeSnapshot(config);

  // N requests EK SAATH bhejo
  const requests = Array.from({ length: N }, () =>
    fetch(`${BASE}${PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 100 })
    }).then(r => r.status)
  );
  const statuses = await Promise.all(requests);

  const ok = statuses.filter(s => s === 200).length;
  const rejected = statuses.filter(s => s === 400).length;
  const other = statuses.length - ok - rejected;
  console.log(`${N} requests bheji: ${ok} kamyab (200), ${rejected} reject (400), ${other} dusre`);

  // Tasveer 2: test ke baad
  const after = await takeSnapshot(config);

  console.log('\n--- Database Diff (pehle -> baad) ---');
  printDiff(diffSnapshots(before, after));

  console.log('\n--- Invariants ---');
  const findings = await checkInvariants(config);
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
    printTimeline(events, PATH);
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Kya server (node server.js) aur PostgreSQL chal rahe hain?');
});