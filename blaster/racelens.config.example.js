// Local settings. This file contains the database password and is not committed to git.
module.exports = {
  baseUrl: 'http://localhost:3000',
  db: {
    host: '127.0.0.1',
    port: 5432,
    user: 'postgres',
    password: 'YOUR_PASSWORD_HERE',
    database: 'racelens_demo'
  },
  scenarios: require('./scenarios.config')
};