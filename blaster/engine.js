const { Client } = require('pg');
const config = require('./racelens.config');
const flows = require('./flows.config');
const { takeSnapshot, diffSnapshots, checkInvariants } = require('./snapshot');
const { fetchEvents } = require('./timeline');

const BASE = config.baseUrl;
const isSelect = (sql) => /^SELECT/i.test(sql.trim());
const isWrite = (sql) => /^(UPDATE|INSERT)/i.test(sql.trim());

// Turn the snapshot diff into table rows for the dashboard
function diffRows(changes) {
  const rows = [];
  for (const c of changes) {
    if (c.type === 'CHANGED') {
      for (const col of Object.keys(c.after)) {
        if (c.before[col] !== c.after[col]) {
          rows.push({ table: c.table, key: c.key, type: 'CHANGED', column: col,
                      before: c.before[col], after: c.after[col] });
        }
      }
    } else if (c.type === 'ADDED') {
      rows.push({ table: c.table, key: c.key, type: 'ADDED', column: '-',
                  before: '-', after: JSON.stringify(c.after) });
    } else {
      rows.push({ table: c.table, key: c.key, type: 'REMOVED', column: '-',
                  before: JSON.stringify(c.before), after: '-' });
    }
  }
  return rows;
}

// Timeline data computed from the agent's events
function analyzeTimeline(events, path) {
  const mine = events.filter((e) => e.route === `POST ${path}`);
  if (mine.length === 0) return null;

  const t0 = Math.min(...mine.map((e) => e.start));
  const tEnd = Math.max(...mine.map((e) => e.end));

  const byReq = new Map();
  for (const e of mine) {
    if (!byReq.has(e.request)) byReq.set(e.request, []);
    byReq.get(e.request).push(e);
  }
  const lanes = [...byReq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([request, evs]) => ({
      request,
      events: evs.map((e) => ({
        kind: isSelect(e.sql) ? 'read' : 'write',
        start: e.start - t0,
        end: e.end - t0,
        sql: e.sql
      }))
    }));

  // Difference in when the requests reached the server
  const firstStarts = [...byReq.values()].map((evs) => Math.min(...evs.map((e) => e.start)));
  const spread = Math.max(...firstStarts) - Math.min(...firstStarts);

  const selects = mine.filter((e) => isSelect(e.sql));
  const writes = mine.filter((e) => isWrite(e.sql));
  const summary = { noSelect: selects.length === 0, noWrite: writes.length === 0 };
  if (!summary.noSelect && !summary.noWrite) {
    const firstWrite = writes.reduce((a, b) => (b.start < a.start ? b : a));
    const writers = new Set(writes.map((e) => e.request));
    const others = selects.filter((s) => s.request !== firstWrite.request && writers.has(s.request));
    const sure = others.filter((s) => s.end <= firstWrite.start).length;
    const maybe = others.filter((s) => s.end > firstWrite.start && s.start < firstWrite.end).length;
    Object.assign(summary, { firstWriter: firstWrite.request, sure, maybe, stale: sure + maybe });
  }
  return { lanes, duration: tEnd - t0, spread, requests: lanes.length, summary };
}

// Concurrency Blaster: returns the result as data
async function runBlast(name, { n = 20, warm = true } = {}) {
  const sc = config.scenarios[name];
  if (!sc) throw new Error(`Scenario '${name}' not found`);
  const ctx = { db: config.db, watch: sc.watch, invariants: sc.invariants };

  // Open connections up front (preconnect) so the burst arrives together
  if (warm) {
    await Promise.all(
      Array.from({ length: n }, () => fetch(`${BASE}/__warmup`).then((r) => r.text())));
  }
  await fetch(`${BASE}${sc.reset}`, { method: 'POST' });
  await fetch(`${BASE}/__racelens/clear`, { method: 'POST' });

  const before = await takeSnapshot(ctx);

  const statuses = await Promise.all(
    Array.from({ length: n }, () =>
      fetch(`${BASE}${sc.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sc.body)
      }).then((r) => r.status)));

  const after = await takeSnapshot(ctx);
  const findings = await checkInvariants(ctx);
  const events = await fetchEvents(BASE);

  const ok = statuses.filter((s) => s === 200).length;
  const rejected = statuses.filter((s) => s === 400).length;
  return {
    scenario: name, path: sc.path, n, warm,
    counts: { ok, rejected, other: n - ok - rejected },
    diff: diffRows(diffSnapshots(before, after)),
    findings,
    timeline: events === null ? null : analyzeTimeline(events, sc.path)
  };
}

// State-Flow Checker: returns the result as data
async function runFlowCheck(name) {
  const flow = flows[name];
  if (!flow) throw new Error(`Flow '${name}' not found`);
  const db = new Client(config.db);
  await db.connect();

  const headers = { 'Content-Type': 'application/json' };
  const call = async (action, id) =>
    (await fetch(`${BASE}${action.path.replace(':id', id)}`,
      { method: action.method, headers, body: '{}' })).status;
  const createEntity = async () => {
    const res = await fetch(`${BASE}${flow.create.path}`,
      { method: flow.create.method, headers, body: '{}' });
    return (await res.json()).id;
  };
  const readState = async (id) => {
    const { rows } = await db.query(flow.stateSql, [id]);
    return rows.length ? String(Object.values(rows[0])[0]) : '(not found)';
  };
  // Legal actions that lead from the start state to the target state
  const pathTo = (target) => {
    const steps = [];
    let cur = flow.start;
    while (cur !== target) {
      if (steps.length > flow.states.length) return null;
      const next = Object.values(flow.actions).find((a) => a.from === cur);
      if (!next) return null;
      steps.push(next);
      cur = next.to;
    }
    return steps;
  };
  // Create a new entity and move it to 'state' using only legal actions
  const reach = async (state) => {
    const steps = pathTo(state);
    if (steps === null) return null;
    const id = await createEntity();
    for (const a of steps) {
      const status = await call(a, id);
      if (status >= 400) throw new Error(`Setup failed: ${a.path} returned ${status}`);
    }
    return id;
  };

  try {
    const legal = [];
    for (const [actName, a] of Object.entries(flow.actions)) {
      const id = await reach(a.from);
      const status = await call(a, id);
      const after = await readState(id);
      legal.push({ state: a.from, action: actName, status, after, expected: a.to,
                   ok: status < 400 && after === a.to });
    }

    const illegal = [];
    for (const state of flow.states) {
      for (const [actName, a] of Object.entries(flow.actions)) {
        if (a.from === state) continue;
        const id = await reach(state);
        if (id === null) continue;
        const before = await readState(id);
        const status = await call(a, id);
        const after = await readState(id);
        const accepted = status < 400;
        const changed = before !== after;
        illegal.push({ state, action: actName, status, accepted, before, after,
                       verdict: changed ? 'BYPASS' : accepted ? 'WARN' : 'OK' });
      }
    }
    return {
      flow: name, legal, illegal,
      bypass: illegal.filter((x) => x.verdict === 'BYPASS').length,
      warn: illegal.filter((x) => x.verdict === 'WARN').length
    };
  } finally {
    await db.end();
  }
}

module.exports = { runBlast, runFlowCheck };