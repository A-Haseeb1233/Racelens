const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');

// Agent sirf tab chalta hai jab RACELENS=1 set ho (galti se production mein na chale)
const ENABLED = process.env.RACELENS === '1';
const MAX_EVENTS = 10000;

const als = new AsyncLocalStorage(); // har request ka "context" yahan rehta hai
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

// pool.query ko wrap karta hai taake har query record ho
function instrumentPool(pool) {
  if (!ENABLED) return pool;
  const original = pool.query.bind(pool);

  pool.query = function (...args) {
    const ctx = als.getStore(); // kis request ne ye query bheji?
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
    als.run(ctx, next); // is request ka baqi sara kaam isi context mein chalega
  };
}

module.exports = { devInspector, instrumentPool };