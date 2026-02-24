const fs = require('fs');
const path = require('path');
const util = require('util');
const logDb = require('./db-logger'); // Import database connection

// Create logs directory if it doesn't exist (for backup)
const logsDir = path.join(__dirname, 'logs');
if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
}

// Get current date for filename
const getCurrentDate = () => {
    const now = new Date();
    return `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
};

// Get current time for log entry
const getCurrentTime = () => {
    const now = new Date();
    return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
};

// Log levels
const LOG_LEVELS = {
    INFO: 'INFO',
    DEBUG: 'DEBUG',
    WARN: 'WARN',
    ERROR: 'ERROR'
};

// Create log file stream (for backup)
let logStream = null;
const getLogStream = () => {
    const date = getCurrentDate();
    const logFilePath = path.join(logsDir, `server-${date}.log`);
    
    if (!logStream || logStream.path !== logFilePath) {
        if (logStream) {
            logStream.end();
        }
        logStream = fs.createWriteStream(logFilePath, { flags: 'a' });
    }
    
    return logStream;
};

// Enhanced log function with proper database logging
const log = async (level, message, data = null, studentId = null) => {
    const timestamp = new Date();
    const formattedTimestamp = `[${getCurrentDate()} ${getCurrentTime()}]`;
    const logEntry = `${formattedTimestamp} [${level}] ${message}`;
    
    // Write to console based on DEBUG setting
    if (level === LOG_LEVELS.DEBUG && !process.env.DEBUG) {
        return; // Skip debug logs if DEBUG is not enabled
    }
    
    if (level === LOG_LEVELS.ERROR || level === LOG_LEVELS.WARN) {
        console.error(logEntry);
        if (data) console.error(util.inspect(data, { depth: null, colors: true }));
    } else {
        console.log(logEntry);
        if (data) console.log(util.inspect(data, { depth: null, colors: true }));
    }
    
    // Write to database
    try {
        // Handle data serialization properly
        let serializedData = null;
        if (data) {
            if (typeof data === 'string') {
                serializedData = data;
            } else {
                try {
                    serializedData = JSON.stringify(data);
                } catch (stringifyError) {
                    serializedData = JSON.stringify({
                        error: 'Failed to stringify data',
                        raw_data: util.inspect(data)
                    });
                }
            }
        }

        await logDb.query(
            'INSERT INTO server_logs (timestamp, level, message, data, student_id) VALUES (?, ?, ?, ?, ?)',
            [timestamp, level, message, serializedData, studentId]
        );
    } catch (dbError) {
        // Fallback to file logging if database fails
        console.error('Database logging failed, falling back to file:', dbError);
        try {
            const stream = getLogStream();
            stream.write(logEntry + '\n');
            if (data) {
                stream.write(util.inspect(data, { depth: null }) + '\n');
            }
        } catch (fileError) {
            console.error('File logging also failed:', fileError);
        }
    }
};

// Extract student ID from requests
const extractStudentId = (req) => {
    // Check various places where student ID might be
    if (req.params.vidhyarthiSankhya) {
        return req.params.vidhyarthiSankhya;
    }
    if (req.body && req.body.vidhyarthiSankhya) {
        return req.body.vidhyarthiSankhya;
    }
    if (req.query && req.query.vidhyarthiSankhya) {
        return req.query.vidhyarthiSankhya;
    }
    
    // Check URL patterns for student ID
    const studentIdMatch = req.url.match(/\/student\/(\d+)/);
    if (studentIdMatch) {
        return studentIdMatch[1];
    }
    
    const marksMatch = req.url.match(/\/marks\/(?:grouped|summary)\/(\d+)/);
    if (marksMatch) {
        return marksMatch[1];
    }
    
    return null;
};

// API request logging middleware
const requestLogger = (req, res, next) => {
    const ignorePaths = [
        '/favicon.ico',
        '/api/events',
        '/api/logs' // Ignore log requests themselves
    ];

    const shouldIgnore = ignorePaths.some(path => req.url.startsWith(path));

    if (!shouldIgnore) {
        const studentId = extractStudentId(req);
        const logData = {
            timestamp: new Date().toISOString(),
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: req.body,
            query: req.query,
            params: req.params,
            studentId: studentId
        };

        // Store student ID in request object for later use
        req.logStudentId = studentId;
        
        log(LOG_LEVELS.INFO, `Incoming request: ${req.method} ${req.url}`, logData, studentId);
    }

    next();
};

// Response logging middleware
const responseLogger = (req, res, next) => {
    const originalSend = res.send;
    const originalJson = res.json;
    
    res.send = function(body) {
        log(LOG_LEVELS.INFO, `Response: ${req.method} ${req.url} - Status: ${res.statusCode}`, null, req.logStudentId);
        originalSend.call(this, body);
    };
    
    res.json = function(body) {
        log(LOG_LEVELS.INFO, `Response: ${req.method} ${req.url} - Status: ${res.statusCode}`, null, req.logStudentId);
        originalJson.call(this, body);
    };
    
    next();
};

// Database query logger
const dbQueryLogger = (query, parameters, studentId = null) => {
    log(LOG_LEVELS.DEBUG, `Database Query: ${query}`, { parameters }, studentId);
};

// Error logger
const errorLogger = (error, context = '', studentId = null) => {
    log(LOG_LEVELS.ERROR, `Error${context ? ` in ${context}` : ''}: ${error.message}`, {
        stack: error.stack,
        ...error
    }, studentId);
};

module.exports = {
    LOG_LEVELS,
    log,
    requestLogger,
    responseLogger,
    dbQueryLogger,
    errorLogger
};