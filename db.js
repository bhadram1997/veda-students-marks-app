// const mysql = require('mysql2/promise');
// const { dbQueryLogger } = require('./logger');

// const pool = mysql.createPool({
//     host: process.env.DB_HOST || 'localhost',
//     user: process.env.DB_USER || 'root',
//     password: process.env.DB_PASSWORD || 'root',
//     database: process.env.DB_NAME || 'vedasabhalu',
//     waitForConnections: true,
//     queueLimit: 0,
//     connectionLimit: 10,
//     charset: 'utf8mb4',
// });

// module.exports = pool;


const mysql = require('mysql2/promise');

const db = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: 'root',
    database: 'vedasabhalu',
    charset: 'utf8mb4',
    // collation: 'utf8mb4_0900_ai_ci', // Explicitly set collation
    connectionLimit: 20
});

module.exports = db;