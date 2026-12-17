const { Client } = require('pg');

// Snapshot shape: { table: { key: row } }. Read inside one transaction so it is consistent.
async function takeSnapshot(config) {
  const client = new Client(config.db);
  await client.connect();
  const snap = {};
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const { table, key } of config.watch) {
      const { rows } = await client.query(`SELECT * FROM ${table}`);
      snap[table] = {};
      for (const row of rows) snap[table][row[key]] = row;
    }
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  return snap;
}

// Difference between two snapshots
function diffSnapshots(before, after) {
  const changes = [];
  for (const table of Object.keys(after)) {
    const b = before[table] || {};
    const a = after[table];
    for (const key of Object.keys(a)) {
      if (!(key in b)) {
        changes.push({ table, key, type: 'ADDED', after: a[key] });
      } else if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
        changes.push({ table, key, type: 'CHANGED', before: b[key], after: a[key] });
      }
    }
    for (const key of Object.keys(b)) {
      if (!(key in a)) changes.push({ table, key, type: 'REMOVED', before: b[key] });
    }
  }
  return changes;
}

function printDiff(changes) {
  if (changes.length === 0) {
    console.log('No changes in the database.');
    return;
  }
  for (const c of changes) {
    if (c.type === 'CHANGED') {
      for (const col of Object.keys(c.after)) {
        if (c.before[col] !== c.after[col]) {
          console.log(`  ${c.table}[${c.key}].${col}: ${c.before[col]} -> ${c.after[col]}`);
        }
      }
    } else if (c.type === 'ADDED') {
      console.log(`  ${c.table}[${c.key}] ADDED:`, JSON.stringify(c.after));
    } else {
      console.log(`  ${c.table}[${c.key}] REMOVED:`, JSON.stringify(c.before));
    }
  }
}

// Invariant check: each query returns the violating rows, so any returned row means the rule is broken
async function checkInvariants(config) {
  const client = new Client(config.db);
  await client.connect();
  const findings = [];
  try {
    for (const inv of config.invariants) {
      const { rows } = await client.query(inv.violationsSql);
      if (rows.length > 0) findings.push({ name: inv.name, rows });
    }
  } finally {
    await client.end();
  }
  return findings;
}

module.exports = { takeSnapshot, diffSnapshots, printDiff, checkInvariants };