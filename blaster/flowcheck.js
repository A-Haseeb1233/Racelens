const { Client } = require('pg');
const config = require('./racelens.config');
const flows = require('./flows.config');

const name = process.argv[2] || 'order-buggy';
const flow = flows[name];
if (!flow) {
  console.error(`Flow '${name}' not found. Options: ${Object.keys(flows).join(', ')}`);
  process.exit(1);
}
const BASE = config.baseUrl;

async function call(action, id) {
  const res = await fetch(`${BASE}${action.path.replace(':id', id)}`, {
    method: action.method,
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  return res.status;
}

async function createEntity() {
  const res = await fetch(`${BASE}${flow.create.path}`, {
    method: flow.create.method,
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  const data = await res.json();
  return data.id;
}

async function readState(db, id) {
  const { rows } = await db.query(flow.stateSql, [id]);
  return rows.length ? String(Object.values(rows[0])[0]) : '(not found)';
}

// Legal actions that lead from the start state to the target state
function pathTo(target) {
  const steps = [];
  let cur = flow.start;
  while (cur !== target) {
    if (steps.length > flow.states.length) return null;
    const next = Object.values(flow.actions).find(a => a.from === cur);
    if (!next) return null;
    steps.push(next);
    cur = next.to;
  }
  return steps;
}

// Create a new entity and move it to 'state' using only legal actions
async function reach(state) {
  const steps = pathTo(state);
  if (steps === null) return null;
  const id = await createEntity();
  for (const a of steps) {
    const status = await call(a, id);
    if (status >= 400) throw new Error(`Setup failed: ${a.path} returned ${status}`);
  }
  return id;
}

async function main() {
  const db = new Client(config.db);
  await db.connect();
  console.log(`State-Flow Checker: ${name}\n`);

  // 1. Legal paths: these must work
  console.log('Legal paths (should work):');
  for (const [actName, a] of Object.entries(flow.actions)) {
    const id = await reach(a.from);
    const status = await call(a, id);
    const after = await readState(db, id);
    const ok = status < 400 && after === a.to;
    console.log(`  ${ok ? 'OK    ' : 'WRONG '} ${a.from.padEnd(10)} + ${actName.padEnd(8)} -> ${status}, state ${after} (expected: ${a.to})`);
  }

  // 2. Illegal paths: these must be rejected
  console.log('\nIllegal paths (should be rejected):');
  let tested = 0, bypass = 0, warn = 0;
  for (const state of flow.states) {
    for (const [actName, a] of Object.entries(flow.actions)) {
      if (a.from === state) continue; // this one is legal
      const id = await reach(state);
      if (id === null) continue;
      const before = await readState(db, id);
      const status = await call(a, id);
      const after = await readState(db, id);
      tested++;

      const accepted = status < 400;
      const changed = before !== after;
      let label = 'OK    ';
      if (changed) { label = 'BYPASS'; bypass++; }       // the state changed
      else if (accepted) { label = 'WARN  '; warn++; }   // accepted, but nothing changed

      console.log(
        `  ${label} ${state.padEnd(10)} + ${actName.padEnd(8)} -> ` +
        `${accepted ? 'accepted' : 'rejected'} (${status}), state ${before}${changed ? ' -> ' + after : ''}`);
    }
  }

  console.log(`\nTested ${tested} illegal paths: ${bypass} BYPASS, ${warn} WARN.`);
  await db.end();
}

main().catch(err => {
  console.error('Error:', err.message);
  console.error('Are the demo app (node server.js) and PostgreSQL running?');
});