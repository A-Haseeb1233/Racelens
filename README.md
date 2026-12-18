# RaceLens

**RaceLens** is a local developer tool that finds race conditions and business-logic flaws in backend
applications. Frontend developers have browser DevTools; backend developers usually only have logs and
tools such as Postman, which send one request at a time and therefore cannot show what happens when many
requests hit the same endpoint at once.

> Postman tells you that your API works. RaceLens tells you whether it still works under pressure.

## Features

- **Concurrency Blaster**: sends N simultaneous requests to one endpoint (with an optional connection warm-up).
- **Database diff and invariants**: snapshots the watched tables before and after a test and checks rules written as SQL queries.
- **Query timeline**: a middleware agent records the SQL queries of every request, so you can see how concurrent requests interleaved.
- **State-Flow Checker**: tries every illegal transition of a workflow (for example, confirming an unpaid order) and reports bypasses.
- **Dashboard**: a local web page that runs all of the above and shows the results.

## Requirements

- Node.js 18 or newer
- PostgreSQL

## Setup

1. Create a database named `racelens_demo` and run `demo-app/schema.sql` in it.
2. Copy the example config files and enter your PostgreSQL password:
   - `demo-app/db.example.js` to `demo-app/db.js`
   - `blaster/racelens.config.example.js` to `blaster/racelens.config.js`
3. Install the dependencies:

```
cd demo-app
npm install
cd ../blaster
npm install
```

## Usage

Start the demo app with the agent enabled (PowerShell):

```
cd demo-app
$env:RACELENS = "1"
$env:RACE_DELAY_MS = "50"
node server.js
```

`RACE_DELAY_MS` is the artificial gap between the check and the update in the buggy demo endpoints.

Start the dashboard in a second terminal and open http://localhost:4000:

```
cd blaster
node dashboard-server.js
```

Command-line tools (run from the `blaster` folder):

| Command | What it does |
|---|---|
| `node blast.js withdraw` | One blast with diff, invariants and query timeline |
| `node blast.js withdraw cold` | Same, without the connection warm-up |
| `node runner.js withdraw 50 20` | 50 runs with 20 concurrent requests, saved as CSV in `results/` |
| `node runner.js withdraw 50 20 sequential` | The same, but one request at a time (Postman-style baseline) |
| `node flowcheck.js order-buggy` | State-Flow Checker on the order workflow |

Available scenarios: `withdraw`, `coupon`, `inventory`, `booking`, `referral` (each also has a `-fixed` version). Flows: `order-buggy`, `order-fixed`.

## Project structure

```
agent/          Express middleware that records SQL queries per request
demo-app/       Demo application with vulnerable and fixed endpoints
blaster/        Concurrency engine, snapshots, invariants, flow checker, dashboard
docs/           Project documentation
```

## Results so far

All numbers come from 50 runs on a local machine unless noted otherwise.

| Experiment | Result |
|---|---|
| Wallet, vulnerable endpoint, 20 concurrent requests | Invariant violated in 50 / 50 runs |
| Wallet, fixed endpoint, 20 concurrent requests | 0 / 50 false alarms |
| Wallet, vulnerable endpoint, sequential requests (Postman-style) | 0 / 50 |
| Coupon, vulnerable / fixed / sequential | 50 / 50, 0 / 50, 0 / 50 |
| Race window 0, 5, 20 and 50 ms (20 concurrent requests) | 50 / 50 each |
| Concurrency 2, 5, 10 and 20 (0 ms window) | 50 / 50 each |
| Control, 1 request | 0 / 50 |
| State-Flow Checker, order flow | Vulnerable: 2 of 2 seeded bypasses found (plus 1 warning). Fixed: 0 false alarms |
| Pilot, 5 runs each, 0 ms window: cold vs warm connections | Cold: 1 to 2 successful requests, 27 to 41 ms arrival spread. Warm: 11 to 20, 8 to 11 ms |

## Limitations

- The demo bugs were written by the author (seeded bugs). Results on other applications are not yet known.
- Only Node.js, Express and PostgreSQL (`pg`) are supported.
- All measurements are on localhost; on a remote server, network jitter will make races harder to trigger.
- The query timeline measures from the moment `pool.query` is called, so it includes time spent waiting for a free connection.
- Detection is empirical: a pass means no violation was observed in the tested runs, not that none exists.

## Ethics

RaceLens is designed for testing your own application on your own machine. The dashboard only listens on
localhost and the agent only runs when `RACELENS=1` is set. Use it for authorised testing only.