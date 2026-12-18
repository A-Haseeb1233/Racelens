// Each scenario describes one endpoint to attack, how to reset its data,
// which tables to snapshot and which rules (invariants) must always hold.
// An invariant is a SQL query that returns the violating rows (no rows = the rule holds).

const walletRules = {
  watch: [{ table: 'wallets', key: 'user_id' }],
  invariants: [
    {
      name: 'No negative balance',
      violationsSql: 'SELECT user_id, balance FROM wallets WHERE balance < 0'
    }
  ]
};

const couponRules = {
  watch: [
    { table: 'coupons', key: 'id' },
    { table: 'redemptions', key: 'id' }
  ],
  invariants: [
    {
      name: 'Coupon used at most once',
      violationsSql:
        'SELECT coupon_id, count(*) AS times FROM redemptions GROUP BY coupon_id HAVING count(*) > 1'
    }
  ]
};

const inventoryRules = {
  watch: [
    { table: 'products', key: 'id' },
    { table: 'inventory_orders', key: 'id' }
  ],
  invariants: [
    {
      name: 'Stock never negative',
      violationsSql: 'SELECT id, stock FROM products WHERE stock < 0'
    },
    {
      name: 'Orders never exceed the initial stock (5)',
      violationsSql:
        'SELECT product_id, count(*) AS orders FROM inventory_orders GROUP BY product_id HAVING count(*) > 5'
    }
  ]
};

const bookingRules = (table) => ({
  watch: [{ table, key: 'id' }],
  invariants: [
    {
      name: 'One booking per seat',
      violationsSql:
        `SELECT seat_id, count(*) AS bookings FROM ${table} GROUP BY seat_id HAVING count(*) > 1`
    }
  ]
});

const referralRules = {
  watch: [{ table: 'referrals', key: 'user_id' }],
  invariants: [
    {
      name: 'Bonus granted at most once (50)',
      violationsSql: 'SELECT user_id, bonus_balance FROM referrals WHERE bonus_balance > 50'
    }
  ]
};

module.exports = {
  'withdraw':          { path: '/withdraw',            reset: '/reset',           body: { amount: 100 }, ...walletRules },
  'withdraw-fixed':    { path: '/withdraw-fixed',      reset: '/reset',           body: { amount: 100 }, ...walletRules },
  'coupon':            { path: '/coupon/apply',        reset: '/coupon/reset',    body: {}, ...couponRules },
  'coupon-fixed':      { path: '/coupon/apply-fixed',  reset: '/coupon/reset',    body: {}, ...couponRules },
  'inventory':         { path: '/inventory/buy',       reset: '/inventory/reset', body: {}, ...inventoryRules },
  'inventory-fixed':   { path: '/inventory/buy-fixed', reset: '/inventory/reset', body: {}, ...inventoryRules },
  'booking':           { path: '/booking/book',        reset: '/booking/reset',   body: {}, ...bookingRules('bookings') },
  'booking-fixed':     { path: '/booking/book-fixed',  reset: '/booking/reset',   body: {}, ...bookingRules('bookings_safe') },
  'referral':          { path: '/referral/claim',      reset: '/referral/reset',  body: {}, ...referralRules },
  'referral-fixed':    { path: '/referral/claim-fixed', reset: '/referral/reset', body: {}, ...referralRules }
};