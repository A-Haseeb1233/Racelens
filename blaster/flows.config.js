function orderFlow(prefix) {
  return {
    create: { method: 'POST', path: prefix },
    start: 'created',
    states: ['created', 'paid', 'confirmed', 'shipped'],
    actions: {
      pay:     { from: 'created',   to: 'paid',      method: 'POST', path: `${prefix}/:id/pay` },
      confirm: { from: 'paid',      to: 'confirmed', method: 'POST', path: `${prefix}/:id/confirm` },
      ship:    { from: 'confirmed', to: 'shipped',   method: 'POST', path: `${prefix}/:id/ship` }
    },
    // Query that reads the entity's real state from the database
    stateSql: 'SELECT status FROM orders WHERE id = $1'
  };
}

module.exports = {
  'order-buggy': orderFlow('/orders-buggy'),
  'order-fixed': orderFlow('/orders-fixed')
};