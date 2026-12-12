const { Pool } = require('pg');

const pool = new Pool({
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'YAHAN_APNA_PASSWORD',
  database: 'racelens_demo'
});

module.exports = pool;