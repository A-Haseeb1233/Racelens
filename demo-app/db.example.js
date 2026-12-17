const { Pool } = require('pg');

// Copy this file to db.js and put your own PostgreSQL password below.
// db.js is listed in .gitignore and must never be committed.

const pool = new Pool({
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'YOUR_PASSWORD_HERE',
  database: 'racelens_demo'
});

module.exports = pool;