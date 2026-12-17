const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');

// The agent only runs when RACELENS=1 is set, so it cannot run in production by accident
const ENABLED = process.env.RACELENS === '1';
const MAX_EVENTS = 10000;

const als = new AsyncLocalStorage(); // holds the context of the current request
let events = [];
let nextRequestId = 1;

function record(ev) {
  events.push(ev);
  if (events.length > MAX_EVENTS) events.shift();
}

function sqlText(arg) {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg.text === 'string') return arg.text;
  return '';
}

// Wraps pool.query so that every query is recorded together with the request that issued it
function instrumentPool(pool) {
  if (!ENABLED) return pool;
  const original = pool.query.bind(pool);

  pool.query = function (...args) {
    const ctx = als.getStore(); // which request sent this query?
    const start = performance.now();
    const result = original(...args);
    if (!ctx || !result || typeof result.then !== 'function') return result;

    const done = (error) => record({
      request: ctx.id,
      route: ctx.route,
      sql: sqlText(args[0]).replace(/\s+/g, ' ').trim(),
      start,
      end: performance.now(),
      error: error ? error.message : null
    });
    return result.then(
      (r) => { done(); return r; },
      (e) => { done(e); throw e; }
    );
  };
  return pool;
}

// Express middleware
function devInspector() {
  return (req, res, next) => {
    if (!ENABLED) return next();

    if (req.path === '/__racelens/events') return res.json(events);
    if (req.path === '/__racelens/clear' && req.method === 'POST') {
      events = [];
      return res.json({ ok: true });
    }

    const ctx = { id: nextRequestId++, route: `${req.method} ${req.path}` };
    als.run(ctx, next); // the rest of this request runs inside this context
  };
}

module.exports = { devInspector, instrumentPool };