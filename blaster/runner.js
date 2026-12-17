const fs = require('fs');
const path = require('path');
const config = require('./racelens.config');
const { checkInvariants } = require('./snapshot');

const BASE = config.baseUrl;
const name = process.argv[2] || 'withdraw';
const RUNS = Number(process.argv[3]) || 50;     // number of runs
const N = Number(process.argv[4]) || 20;        // requests per run
const MODE = process.argv[5] === 'sequential' ? 'sequential' : 'concurrent';
const sc = config.scenarios[name];

if (!sc) {
  console.error(`Scenario '${name}' not found. Options: ${Object.keys(config.scenarios).join(', ')}`);
  process.exit(1);
}
const ctx = { db: config.db, watch: sc.watch, invariants: sc.invariants };

async function send() {
  const r = await fetch(`${BASE}${sc.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sc.body)
  });
  return r.status;
}

// One full test: reset, send N requests, then check the rules
async function runOnce() {
  await fetch(`${BASE}${sc.reset}`, { method: 'POST' });

  let statuses;
  if (MODE === 'sequential') {
    statuses = [];
    for (let i = 0; i < N; i++) statuses.push(await send()); // one after another
  } else {
    statuses = await Promise.all(Array.from({ length: N }, () => send())); // all at once
  }

  const ok = statuses.filter(s => s === 200).length;
  const rejected = statuses.filter(s => s === 400).length;
  const findings = await checkInvariants(ctx);
  return { ok, rejected, other: N - ok - rejected, violated: findings.length > 0 };
}

async function main() {
  console.log(`Scenario: ${name} | runs: ${RUNS} | concurrency: ${N} | mode: ${MODE}`);
  console.log('Warm-up run (not counted)...');
  await runOnce();

  const results = [];
  for (let i = 1; i <= RUNS; i++) {
    const r = await runOnce();
    results.push({ run: i, ...r });
    process.stdout.write(r.violated ? 'X' : '.');
  }
  console.log('\n(X = invariant violated, . = ok)\n');

  const violated = results.filter(r => r.violated).length;
  const oks = results.map(r => r.ok);
  const avgOk = (oks.reduce((a, b) => a + b, 0) / oks.length).toFixed(1);
  const otherTotal = results.reduce((a, r) => a + r.other, 0);

  console.log('--- Summary ---');
  console.log(`Invariants violated: ${violated} / ${RUNS}  (${((violated / RUNS) * 100).toFixed(0)}%)`);
  console.log(`Successful (200) per run: average ${avgOk}, min ${Math.min(...oks)}, max ${Math.max(...oks)}`);
  if (otherTotal > 0) {
    console.log(`Warning: ${otherTotal} requests had a status other than 200/400 (server errors?)`);
  }

  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}-n${N}-${MODE}.csv`);
  const rows = results
    .map(r => `${r.run},${r.ok},${r.rejected},${r.other},${r.violated}`)
    .join('\n');
  fs.writeFileSync(file, 'run,ok,rejected,other,violated\n' + rows + '\n');
  console.log(`Results saved: ${file}`);
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Are the demo app (node server.js) and PostgreSQL running?');
});