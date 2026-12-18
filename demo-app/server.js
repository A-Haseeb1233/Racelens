const express = require('express');
const pool = require('./db');
const { devInspector, instrumentPool } = require('../agent');

const app = express();
instrumentPool(pool);
app.use(express.json());
app.use(devInspector()); // must come AFTER express.json()

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Artificial gap between the check and the update (the race window), in milliseconds
const DELAY = Number(process.env.RACE_DELAY_MS ?? 50);

// ---- Scenario 1: wallet withdrawal ----

// BUGGY: check first, then update (two separate steps)
app.post('/withdraw', async (req, res) => {
  const { amount } = req.body;
  const userId = 1;

  // Step 1: CHECK
  const { rows } = await pool.query(
    'SELECT balance FROM wallets WHERE user_id = $1', [userId]);

  // Demo only: simulated work between the check and the update (the race window)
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

// FIXED: the check and the update happen in one atomic SQL statement
app.post('/withdraw-fixed', async (req, res) => {
  const { amount } = req.body;
  const userId = 1;

  await sleep(DELAY); // same delay, so the comparison is fair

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

// Read the balance
app.get('/balance', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT balance FROM wallets WHERE user_id = 1');
  res.json(rows[0]);
});

// Reset the balance to 100 so a test can be repeated
app.post('/reset', async (req, res) => {
  await pool.query('UPDATE wallets SET balance = 100 WHERE user_id = 1');
  res.json({ ok: true });
});

// ---- Scenario 2: single-use coupon ----

// BUGGY: check first, then redeem
app.post('/coupon/apply', async (req, res) => {
  const couponId = 1;
  const { rows } = await pool.query(
    'SELECT used FROM coupons WHERE id = $1', [couponId]);

  await sleep(DELAY); // gap between the check and the update

  if (rows[0].used) {
    return res.status(400).json({ error: 'Coupon already used' });
  }
  await pool.query('INSERT INTO redemptions (coupon_id) VALUES ($1)', [couponId]);
  await pool.query('UPDATE coupons SET used = true WHERE id = $1', [couponId]);
  return res.json({ ok: true });
});

// FIXED: claim the coupon with a single atomic UPDATE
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
  // Create a new order
  app.post(prefix, async (req, res) => {
    const { rows } = await pool.query(
      'INSERT INTO orders DEFAULT VALUES RETURNING id, status');
    res.json(rows[0]);
  });

  // One step: move from the 'from' state to the 'to' state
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
        return res.status(409).json({ error: `Cannot ${action} this order` });
      }
      return res.json({ ok: true });
    });

  move('pay', 'created', 'paid', true);
  move('confirm', 'paid', 'confirmed', confirmIsChecked); // not checked in the buggy version
  move('ship', 'confirmed', 'shipped', true);
}

orderRoutes('/orders-buggy', false); // confirm without any state check
orderRoutes('/orders-fixed', true);  // confirm only from 'paid'

// ---- Scenario 3: inventory (overselling) ----

// BUGGY: check the stock, then decrement it
app.post('/inventory/buy', async (req, res) => {
  const productId = 1;
  const { rows } = await pool.query(
    'SELECT stock FROM products WHERE id = $1', [productId]);

  await sleep(DELAY); // gap between the check and the update

  if (rows[0].stock < 1) {
    return res.status(400).json({ error: 'Out of stock' });
  }
  await pool.query('INSERT INTO inventory_orders (product_id) VALUES ($1)', [productId]);
  await pool.query('UPDATE products SET stock = stock - 1 WHERE id = $1', [productId]);
  return res.json({ ok: true });
});

// FIXED: atomic conditional decrement
app.post('/inventory/buy-fixed', async (req, res) => {
  const productId = 1;
  await sleep(DELAY);

  const { rows } = await pool.query(
    'UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock >= 1 RETURNING stock',
    [productId]);
  if (rows.length === 0) {
    return res.status(400).json({ error: 'Out of stock' });
  }
  await pool.query('INSERT INTO inventory_orders (product_id) VALUES ($1)', [productId]);
  return res.json({ ok: true });
});

app.post('/inventory/reset', async (req, res) => {
  await pool.query('DELETE FROM inventory_orders');
  await pool.query('UPDATE products SET stock = 5 WHERE id = 1');
  res.json({ ok: true });
});

// ---- Scenario 4: seat booking (double booking) ----
const randomUser = () => 'user-' + Math.random().toString(36).slice(2, 8);

// BUGGY: check whether the seat is taken, then insert
app.post('/booking/book', async (req, res) => {
  const seatId = 1;
  const { rows } = await pool.query(
    'SELECT id FROM bookings WHERE seat_id = $1', [seatId]);

  await sleep(DELAY); // gap between the check and the insert

  if (rows.length > 0) {
    return res.status(400).json({ error: 'Seat already booked' });
  }
  await pool.query(
    'INSERT INTO bookings (seat_id, user_name) VALUES ($1, $2)', [seatId, randomUser()]);
  return res.json({ ok: true });
});

// FIXED: the database enforces uniqueness (UNIQUE constraint on seat_id)
app.post('/booking/book-fixed', async (req, res) => {
  const seatId = 1;
  await sleep(DELAY);

  const { rows } = await pool.query(
    `INSERT INTO bookings_safe (seat_id, user_name) VALUES ($1, $2)
     ON CONFLICT (seat_id) DO NOTHING RETURNING id`,
    [seatId, randomUser()]);
  if (rows.length === 0) {
    return res.status(400).json({ error: 'Seat already booked' });
  }
  return res.json({ ok: true });
});

app.post('/booking/reset', async (req, res) => {
  await pool.query('DELETE FROM bookings');
  await pool.query('DELETE FROM bookings_safe');
  res.json({ ok: true });
});

// ---- Scenario 5: referral bonus (claimed more than once) ----

// BUGGY: check the claimed flag, then credit the bonus
app.post('/referral/claim', async (req, res) => {
  const userId = 1;
  const { rows } = await pool.query(
    'SELECT claimed FROM referrals WHERE user_id = $1', [userId]);

  await sleep(DELAY); // gap between the check and the update

  if (rows[0].claimed) {
    return res.status(400).json({ error: 'Bonus already claimed' });
  }
  await pool.query(
    'UPDATE referrals SET bonus_balance = bonus_balance + 50, claimed = true WHERE user_id = $1',
    [userId]);
  return res.json({ ok: true });
});

// FIXED: claim the bonus with a single atomic UPDATE
app.post('/referral/claim-fixed', async (req, res) => {
  const userId = 1;
  await sleep(DELAY);

  const { rows } = await pool.query(
    `UPDATE referrals SET bonus_balance = bonus_balance + 50, claimed = true
     WHERE user_id = $1 AND claimed = false RETURNING bonus_balance`,
    [userId]);
  if (rows.length === 0) {
    return res.status(400).json({ error: 'Bonus already claimed' });
  }
  return res.json({ ok: true });
});

app.post('/referral/reset', async (req, res) => {
  await pool.query('UPDATE referrals SET claimed = false, bonus_balance = 0 WHERE user_id = 1');
  res.json({ ok: true });
});

app.listen(3000, () => console.log(`Demo app: http://localhost:3000 | delay: ${DELAY} ms`));