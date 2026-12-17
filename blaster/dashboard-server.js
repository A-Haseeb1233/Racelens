const path = require('path');
const express = require('express');
const config = require('./racelens.config');
const flows = require('./flows.config');
const { runBlast, runFlowCheck } = require('./engine');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/options', (req, res) => {
  res.json({ scenarios: Object.keys(config.scenarios), flows: Object.keys(flows) });
});

app.post('/api/blast', async (req, res) => {
  try {
    const { scenario, warm } = req.body;
    const n = Math.min(Math.max(Number(req.body.n) || 20, 1), 100); // keep between 1 and 100
    res.json(await runBlast(scenario, { n, warm: warm !== false }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/flowcheck', async (req, res) => {
  try {
    res.json(await runFlowCheck(req.body.flow));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Only reachable from this machine (localhost)
app.listen(4000, '127.0.0.1', () => console.log('RaceLens dashboard: http://localhost:4000'));