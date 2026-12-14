const express = require('express');
const pool = require('./db');
const { devInspector, instrumentPool } = require('../agent');

const app = express();
instrumentPool(pool);
app.use(express.json());
app.use(devInspector()); // express.json() ke BAAD

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const DELAY = Number(process.env.RACE_DELAY_MS ?? 50);

// BUGGY: pehle check, phir update (do alag steps)
app.post('/withdraw', async (req, res) => {
  const { amount } = req.body;
  const userId = 1;

  // Step 1: CHECK
  const { rows } = await pool.query(
    'SELECT balance FROM wallets WHERE user_id = $1', [userId]);

  // Demo ke liye: check aur update ke beech thoda kaam (race window)
  await sleep(DELAY);

  // Step 2: USE
  if (rows[0].balance >= amount) {
    await pool.query(
      'UPDATE wallets SET balance = balance - $1 WHERE user_id = $2',
      [amount, userId]);
    return res.json({ ok: true });
  }
  return res.status(400).json({ error: 'Insufficient balance' });
});

// FIXED: check aur update ek hi atomic SQL mein
app.post('/withdraw-fixed', async (req, res) => {
  const { amount } = req.body;
  const userId = 1;

  await sleep(DELAY); // wohi delay, taake muqabla barabar ho

  const { rows } = await pool.query(
    `UPDATE wallets
     SET balance = balance - $1
     WHERE user_id = $2 AND balance >= $1
     RETURNING balance`,
    [amount, userId]);

  if (rows.length === 0) {
    return res.status(400).json({ error: 'Insufficient balance' });
  }
  return res.json({ ok: true });
});

// Balance dekhne ke liye
app.get('/balance', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT balance FROM wallets WHERE user_id = 1');
  res.json(rows[0]);
});

// Test dobara karne ke liye balance 100 par wapas
app.post('/reset', async (req, res) => {
  await pool.query('UPDATE wallets SET balance = 100 WHERE user_id = 1');
  res.json({ ok: true });
});

// ---- Scenario 2: single-use coupon ----
// BUGGY: pehle check, phir redeem
app.post('/coupon/apply', async (req, res) => {
  const couponId = 1;
  const { rows } = await pool.query(
    'SELECT used FROM coupons WHERE id = $1', [couponId]);

  await sleep(DELAY); // check aur update ke beech gap

  if (rows[0].used) {
    return res.status(400).json({ error: 'Coupon already used' });
  }
  await pool.query('INSERT INTO redemptions (coupon_id) VALUES ($1)', [couponId]);
  await pool.query('UPDATE coupons SET used = true WHERE id = $1', [couponId]);
  return res.json({ ok: true });
});

// FIXED: coupon ko ek hi atomic UPDATE se "claim" karo
app.post('/coupon/apply-fixed', async (req, res) => {
  const couponId = 1;
  await sleep(DELAY);

  const { rows } = await pool.query(
    'UPDATE coupons SET used = true WHERE id = $1 AND used = false RETURNING id',
    [couponId]);
  if (rows.length === 0) {
    return res.status(400).json({ error: 'Coupon already used' });
  }
  await pool.query('INSERT INTO redemptions (coupon_id) VALUES ($1)', [couponId]);
  return res.json({ ok: true });
});

app.post('/coupon/reset', async (req, res) => {
  await pool.query('DELETE FROM redemptions');
  await pool.query('UPDATE coupons SET used = false WHERE id = 1');
  res.json({ ok: true });
});

// ---- Scenario 6: order flow (state machine) ----
// created -> paid -> confirmed -> shipped
function orderRoutes(prefix, confirmIsChecked) {
  // Naya order banao
  app.post(prefix, async (req, res) => {
    const { rows } = await pool.query(
      'INSERT INTO orders DEFAULT VALUES RETURNING id, status');
    res.json(rows[0]);
  });

  // Ek step: 'from' halat se 'to' halat mein jana
  const move = (action, from, to, checked) =>
    app.post(`${prefix}/:id/${action}`, async (req, res) => {
      const id = Number(req.params.id);
      const { rows } = checked
        ? await pool.query(
            'UPDATE orders SET status = $2 WHERE id = $1 AND status = $3 RETURNING id',
            [id, to, from])
        : await pool.query(
            'UPDATE orders SET status = $2 WHERE id = $1 RETURNING id',
            [id, to]);
      if (rows.length === 0) {
        return res.status(409).json({ error: `Order par ${action} nahi ho sakta` });
      }
      return res.json({ ok: true });
    });

  move('pay', 'created', 'paid', true);
  move('confirm', 'paid', 'confirmed', confirmIsChecked); // buggy mein check nahi
  move('ship', 'confirmed', 'shipped', true);
}

orderRoutes('/orders-buggy', false);  // confirm bina check ke
orderRoutes('/orders-fixed', true);   // confirm sirf paid se

app.listen(3000, () => console.log(`Demo app: http://localhost:3000 | delay: ${DELAY} ms`));