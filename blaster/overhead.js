const fs = require('fs');
const path = require('path');
const config = require('./racelens.config');

const BASE = config.baseUrl;
const label = process.argv[2] || 'unlabeled';      // 'agent-off' or 'agent-on'
const REQUESTS = Number(process.argv[3]) || 1000;  // number of timed requests
const URL = `${BASE}/balance`;                     // a small endpoint with one database query

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function timeOne() {
  const t0 = performance.now();
  const res = await fetch(URL);
  await res.text();
  return performance.now() - t0;
}

async function main() {
  console.log(`Overhead test: ${label} | ${REQUESTS} sequential requests to GET /balance`);

  // Warm-up (not counted)
  for (let i = 0; i < 100; i++) await timeOne();

  const times = [];
  for (let i = 0; i < REQUESTS; i++) times.push(await timeOne());
  times.sort((a, b) => a - b);

  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const stats = {
    label,
    requests: REQUESTS,
    mean: mean.toFixed(2),
    p50: percentile(times, 50).toFixed(2),
    p95: percentile(times, 95).toFixed(2),
    p99: percentile(times, 99).toFixed(2)
  };
  console.log(`mean ${stats.mean} ms | p50 ${stats.p50} ms | p95 ${stats.p95} ms | p99 ${stats.p99} ms`);

  // Append to a CSV file for the report
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'overhead.csv');
  if (!fs.existsSync(file)) fs.writeFileSync(file, 'label,requests,mean_ms,p50_ms,p95_ms,p99_ms\n');
  fs.appendFileSync(file,
    `${stats.label},${stats.requests},${stats.mean},${stats.p50},${stats.p95},${stats.p99}\n`);
  console.log(`Appended to ${file}`);
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Is the demo app running?');
});