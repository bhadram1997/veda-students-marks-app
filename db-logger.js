const mysql = require('mysql2/promise');

const logPool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'root',
    database: process.env.DB_NAME || 'vedasabhalu',
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0
});

module.exports = logPool;