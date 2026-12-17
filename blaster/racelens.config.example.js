// Copy this file to racelens.config.js and put your own PostgreSQL password below.
// racelens.config.js is listed in .gitignore and must never be committed.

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

module.exports = {
  baseUrl: 'http://localhost:3000',
  db: {
    host: '127.0.0.1',
    port: 5432,
    user: 'postgres',
    password: 'YOUR_PASSWORD_HERE',
    database: 'racelens_demo'
  },
  scenarios: {
    'withdraw':       { path: '/withdraw',           reset: '/reset',        body: { amount: 100 }, ...walletRules },
    'withdraw-fixed': { path: '/withdraw-fixed',     reset: '/reset',        body: { amount: 100 }, ...walletRules },
    'coupon':         { path: '/coupon/apply',       reset: '/coupon/reset', body: {},              ...couponRules },
    'coupon-fixed':   { path: '/coupon/apply-fixed', reset: '/coupon/reset', body: {},              ...couponRules }
  }
};