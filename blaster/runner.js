const fs = require('fs');
const path = require('path');
const config = require('./racelens.config');
const { checkInvariants } = require('./snapshot');

const BASE = config.baseUrl;
const arg = process.argv[2] || 'withdraw';      // withdraw ya withdraw-fixed
const PATH = '/' + arg.replace(/^\/+/, '');
const RUNS = Number(process.argv[3]) || 50;     // kitne runs
const N = Number(process.argv[4]) || 20;        // har run mein kitni requests
const MODE = process.argv[5] === 'sequential' ? 'sequential' : 'concurrent';

async function send() {
  const r = await fetch(`${BASE}${PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: 100 })
  });
  return r.status;
}

// Ek poora test: reset, N requests, phir rules check
async function runOnce() {
  await fetch(`${BASE}/reset`, { method: 'POST' });

  let statuses;
  if (MODE === 'sequential') {
    statuses = [];
    for (let i = 0; i < N; i++) statuses.push(await send()); // ek ek karke
  } else {
    statuses = await Promise.all(Array.from({ length: N }, () => send())); // ek saath
  }

  const ok = statuses.filter(s => s === 200).length;
  const rejected = statuses.filter(s => s === 400).length;
  const findings = await checkInvariants(config);
  return {
    ok,
    rejected,
    other: N - ok - rejected,
    violated: findings.length > 0
  };
}

async function main() {
  console.log(`Endpoint: ${PATH} | runs: ${RUNS} | concurrency: ${N} | mode: ${MODE}`);
  console.log('Warm-up run (ginti mein nahi)...');
  await runOnce();

  const results = [];
  for (let i = 1; i <= RUNS; i++) {
    const r = await runOnce();
    results.push({ run: i, ...r });
    process.stdout.write(r.violated ? 'X' : '.');
  }
  console.log('\n(X = invariant toota, . = theek)\n');

  const violated = results.filter(r => r.violated).length;
  const oks = results.map(r => r.ok);
  const avgOk = (oks.reduce((a, b) => a + b, 0) / oks.length).toFixed(1);
  const otherTotal = results.reduce((a, r) => a + r.other, 0);

  console.log('--- Summary ---');
  console.log(`Invariant toota: ${violated} / ${RUNS}  (${((violated / RUNS) * 100).toFixed(0)}%)`);
  console.log(`Kamyab (200) har run mein: average ${avgOk}, min ${Math.min(...oks)}, max ${Math.max(...oks)}`);
  if (otherTotal > 0) {
    console.log(`Khabardar: ${otherTotal} requests ka status 200/400 ke ilawa tha (server errors?)`);
  }

  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${PATH.slice(1)}-n${N}-${MODE}.csv`);
  const rows = results
    .map(r => `${r.run},${r.ok},${r.rejected},${r.other},${r.violated}`)
    .join('\n');
  fs.writeFileSync(file, 'run,ok,rejected,other,violated\n' + rows + '\n');
  console.log(`Results save hui: ${file}`);
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Kya server (node server.js) aur PostgreSQL chal rahe hain?');
});