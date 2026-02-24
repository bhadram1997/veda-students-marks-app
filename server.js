const express = require('express');
const db = require('./db');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');
const { stringify } = require('csv-stringify');
const util = require('util');

// Import the logger
const {
    LOG_LEVELS,
    log,
    requestLogger,
    responseLogger,
    dbQueryLogger,
    errorLogger
} = require('./logger');

// Initialize Express app
const app = express();
const PORT = 3000;

// Debug configuration
const DEBUG = process.env.DEBUG || true;

// Replace debugLog and debugError with logger
const debugLog = (...args) => {
    if (DEBUG) {
        log(LOG_LEVELS.DEBUG, args.join(' '));
    }
};

const debugError = (...args) => {
    if (DEBUG) {
        log(LOG_LEVELS.ERROR, args.join(' '));
    }
};

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// Use the request and response loggers
// app.use(requestLogger);

// Update the Vedams endpoint
app.get('/api/vedams', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching all Vedams from database');
        const query = `
            SELECT DISTINCT v.ID as vedam_id, v.VedaName as vedam 
            FROM exam_type et 
            JOIN vedalu v ON et.vedam_id = v.ID 
            WHERE et.vedam_id IS NOT NULL
        `;
        dbQueryLogger(query, []);

        const [results] = await db.query(query);
        log(LOG_LEVELS.INFO, `Found ${results.length} Vedams`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching Vedams');
        next(err);
    }
});

// Update the answer sheets endpoint
app.get('/api/answer_sheets/:vedam', async (req, res, next) => {
    try {
        const vedam = req.params.vedam;
        log(LOG_LEVELS.INFO, `Fetching answer sheets for Vedam: ${vedam}`);

        const query = `
            SELECT 
                et.exam_type_id, 
                et.exam_type, 
                sh.ShakhaName as sakha
            FROM exam_type et
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            WHERE v.VedaName = ? OR v.ID = ?
        `;

        dbQueryLogger(query, [vedam, vedam]);
        const [results] = await db.query(query, [vedam, vedam]);

        log(LOG_LEVELS.INFO, `Found ${results.length} answer sheets for Vedam ${vedam}`);
        res.json(results.map(row => ({
            exam_type_id: row.exam_type_id,
            name: `${row.exam_type}${row.sakha ? ` (${row.sakha})` : ''}`
        })));
    } catch (err) {
        errorLogger(err, 'fetching answer sheets');
        next(err);
    }
});

// Get all events
app.get('/api/events', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching all events from database');
        const query = `
            SELECT e.event_id, e.year, e.location, et.name AS event_type_name 
            FROM events e 
            LEFT JOIN event_types et ON e.event_type_id = et.event_type_id
        `;
        dbQueryLogger(query, []);

        const [results] = await db.query(query);
        log(LOG_LEVELS.INFO, `Found ${results.length} events`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching events');
        next(err);
    }
});

// Get student by Vidhyarthi Sankhya
app.get('/api/student/:vidhyarthiSankhya', async (req, res, next) => {
    try {
        const vidhyarthiSankhya = req.params.vidhyarthiSankhya;
        log(LOG_LEVELS.INFO, `Fetching student with Vidhyarthi Sankhya: ${vidhyarthiSankhya}`);

        const query = 'SELECT id, vidhyarthi_sankhya, name_english, name_telugu, name_sanskrit, aadhar_number FROM students WHERE vidhyarthi_sankhya = ?';
        dbQueryLogger(query, [vidhyarthiSankhya]);

        const [results] = await db.query(query, [vidhyarthiSankhya]);
        if (results.length === 0) {
            log(LOG_LEVELS.WARN, `Student not found with Vidhyarthi Sankhya: ${vidhyarthiSankhya}`);
            return res.status(404).json({ error: 'Student not found' });
        }
        log(LOG_LEVELS.INFO, `Found student: ${JSON.stringify(results[0])}`);
        res.json(results[0]);
    } catch (err) {
        errorLogger(err, 'fetching student');
        next(err);
    }
});

// Update the grouped marks endpoint to use vidhyarthi_sankhya directly
app.get('/api/marks/grouped/:vidhyarthiSankhya', async (req, res) => {
    const vidhyarthiSankhya = req.params.vidhyarthiSankhya;
    log(LOG_LEVELS.INFO, `Fetching grouped marks for student: ${vidhyarthiSankhya}`);

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');

        // Get all marks for the student with exam_type details - UPDATED to use vidhyarthi_sankhya directly
        const query = `
            SELECT 
                m.*, 
                et.exam_type, 
                et.vedam_id,
                v.VedaName as vedam,
                et.sakha_id,
                sh.ShakhaName as sakha
            FROM marks_khanda m
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE m.student_id = ?
            
            UNION ALL
            
            SELECT 
                m.*, 
                et.exam_type, 
                et.vedam_id,
                v.VedaName as vedam,
                et.sakha_id,
                sh.ShakhaName as sakha
            FROM marks_patta m
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE m.student_id = ?
            
            ORDER BY exam_type_id, khanda_no, question_no
        `;
        dbQueryLogger(query, [vidhyarthiSankhya, vidhyarthiSankhya]);

        const [marks] = await connection.query(query, [vidhyarthiSankhya, vidhyarthiSankhya]);

        log(LOG_LEVELS.INFO, `Found ${marks.length} marks for student ${vidhyarthiSankhya}`);

        // Get distinct exam types for this student - UPDATED to use vidhyarthi_sankhya directly
        const examTypesQuery = `
            SELECT DISTINCT 
                m.exam_type_id, 
                et.exam_type, 
                et.vedam_id,
                v.VedaName as vedam,
                et.sakha_id,
                sh.ShakhaName as sakha
            FROM (
                SELECT exam_type_id FROM marks_khanda WHERE student_id = ?
                UNION
                SELECT exam_type_id FROM marks_patta WHERE student_id = ?
            ) AS m
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            ORDER BY m.exam_type_id
        `;
        dbQueryLogger(examTypesQuery, [vidhyarthiSankhya, vidhyarthiSankhya]);

        const [examTypes] = await connection.query(examTypesQuery, [vidhyarthiSankhya, vidhyarthiSankhya]);

        log(LOG_LEVELS.INFO, `Found ${examTypes.length} exam types for student ${vidhyarthiSankhya}`);

        connection.release();
        log(LOG_LEVELS.INFO, 'Database connection released');

        res.json({
            marks,
            exam_types: examTypes
        });
    } catch (err) {
        errorLogger(err, 'fetching grouped marks');
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released after error');
        }
        res.status(500).json({
            error: 'Failed to fetch marks data',
            details: err.message
        });
    }
});

// Update the marks summary endpoint to use vidhyarthi_sankhya directly
app.get('/api/student/marks-summary/:vidhyarthiSankhya', async (req, res) => {
    const vidhyarthiSankhya = req.params.vidhyarthiSankhya;
    log(LOG_LEVELS.INFO, `Fetching marks summary for student: ${vidhyarthiSankhya}`);

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');

        const query = `
            SELECT
                s.id AS student_id,
                s.vidhyarthi_sankhya,
                s.name_english,
                s.name_telugu,
                s.name_sanskrit,
                m.exam_type_id,
                et.exam_type,
                et.vedam_id,
                v.VedaName as vedam,
                et.sakha_id,
                sh.ShakhaName as sakha,
                COUNT(m.mark_id) AS total_questions_attempted,
                SUM(COALESCE(m.new_mark, 0)) AS total_new_marks,
                SUM(COALESCE(m.old_mark, 0)) AS total_old_marks,
                SUM(CASE WHEN m.new_pass = 1 THEN 1 ELSE 0 END) AS new_pass_count,
                SUM(CASE WHEN m.old_pass = 1 THEN 1 ELSE 0 END) AS old_pass_count,
                SUM(CASE WHEN m.vishesham = 1 THEN 1 ELSE 0 END) AS vishesham_count,
                'khanda' AS mark_type
            FROM marks_khanda m
            JOIN students s ON m.student_id = s.vidhyarthi_sankhya
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE m.student_id = ?
            GROUP BY s.id, m.exam_type_id
            
            UNION ALL
            
            SELECT
                s.id AS student_id,
                s.vidhyarthi_sankhya,
                s.name_english,
                s.name_telugu,
                s.name_sanskrit,
                m.exam_type_id,
                et.exam_type,
                et.vedam_id,
                v.VedaName as vedam,
                et.sakha_id,
                sh.ShakhaName as sakha,
                COUNT(m.mark_id) AS total_questions_attempted,
                SUM(COALESCE(m.new_mark, 0)) AS total_new_marks,
                SUM(COALESCE(m.old_mark, 0)) AS total_old_marks,
                SUM(CASE WHEN m.new_pass = 1 THEN 1 ELSE 0 END) AS new_pass_count,
                SUM(CASE WHEN m.old_pass = 1 THEN 1 ELSE 0 END) AS old_pass_count,
                SUM(CASE WHEN m.vishesham = 1 THEN 1 ELSE 0 END) AS vishesham_count,
                'patta' AS mark_type
            FROM marks_patta m
            JOIN students s ON m.student_id = s.vidhyarthi_sankhya
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE m.student_id = ?
            GROUP BY s.id, m.exam_type_id
            
            ORDER BY exam_type_id
        `;
        dbQueryLogger(query, [vidhyarthiSankhya, vidhyarthiSankhya]);

        const [results] = await connection.query(query, [vidhyarthiSankhya, vidhyarthiSankhya]);

        log(LOG_LEVELS.INFO, `Found ${results.length} mark summaries for student ${vidhyarthiSankhya}`);

        connection.release();
        log(LOG_LEVELS.INFO, 'Database connection released');

        if (results.length === 0) {
            log(LOG_LEVELS.WARN, `No marks found for student ${vidhyarthiSankhya}`);
            return res.status(404).json({ error: 'No marks found for this student' });
        }

        res.json({
            studentInfo: {
                vidhyarthi_sankhya: results[0].vidhyarthi_sankhya,
                name_english: results[0].name_english,
                name_telugu: results[0].name_telugu,
                name_sanskrit: results[0].name_sanskrit
            },
            marksSummary: results
        });
    } catch (err) {
        errorLogger(err, 'fetching marks summary');
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released after error');
        }
        res.status(500).json({
            error: 'Failed to fetch marks summary',
            details: err.message
        });
    }
});


app.post('/api/marks', async (req, res, next) => {
    const { vidhyarthiSankhya, eventId, marks, examType, day, checkDuplicates } = req.body;

    log(LOG_LEVELS.INFO, 'Received marks submission request:', {
        vidhyarthiSankhya,
        eventId,
        examType,
        day,
        marksCount: marks ? marks.length : 0,
        checkDuplicates: checkDuplicates || false
    });

    // Validate exam type
    if (!examType || (examType !== 'patta' && examType !== 'khanda')) {
        log(LOG_LEVELS.WARN, `Invalid exam type: ${examType}`);
        return res.status(400).json({
            error: 'Invalid exam type. Must be either "patta" or "khanda"',
            received: examType
        });
    }

    // Validate day parameter
    if (!day || day < 1 || day > 4) {
        log(LOG_LEVELS.WARN, `Invalid day value: ${day}`);
        return res.status(400).json({
            error: 'Invalid day. Must be between 1 and 4',
            received: day
        });
    }

    if (!vidhyarthiSankhya) {
        log(LOG_LEVELS.WARN, 'Missing vidhyarthiSankhya');
        return res.status(400).json({
            error: 'Missing required field: vidhyarthiSankhya'
        });
    }

    if (!eventId) {
        log(LOG_LEVELS.WARN, 'Missing eventId');
        return res.status(400).json({
            error: 'Missing required field: eventId'
        });
    }

    if (!marks || !Array.isArray(marks)) {
        log(LOG_LEVELS.WARN, 'Missing or invalid marks array');
        return res.status(400).json({
            error: 'Missing or invalid marks array'
        });
    }

    // Filter out empty marks
    const nonEmptyMarks = marks.filter(m =>
        (m.oldMark !== null && m.oldMark !== undefined) ||
        (m.newMark !== null && m.newMark !== undefined)
    );

    log(LOG_LEVELS.INFO, `Filtered non-empty marks: ${nonEmptyMarks.length} of ${marks.length}`);

    if (nonEmptyMarks.length === 0) {
        log(LOG_LEVELS.WARN, 'No valid marks provided');
        return res.status(400).json({
            error: 'No valid marks provided (all marks are empty)'
        });
    }

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // Get student information
        const studentQuery = 'SELECT id, name_english FROM students WHERE vidhyarthi_sankhya = ?';
        dbQueryLogger(studentQuery, [vidhyarthiSankhya]);

        const [students] = await connection.query(studentQuery, [vidhyarthiSankhya]);

        if (students.length === 0) {
            log(LOG_LEVELS.WARN, `Student not found: ${vidhyarthiSankhya}`);
            await connection.rollback();
            return res.status(404).json({ error: 'Student not found' });
        }

        const studentId = students[0].id;
        const studentName = students[0].name_english;
        log(LOG_LEVELS.INFO, `Found student: ID=${studentId}, Name=${studentName}`);

        const examTypeId = nonEmptyMarks[0]?.examTypeId;
        if (!examTypeId) {
            log(LOG_LEVELS.WARN, 'Missing examTypeId in marks data');
            await connection.rollback();
            return res.status(400).json({ error: 'Exam type ID is required in marks data' });
        }

        const tableName = examType === 'patta' ? 'marks_patta' : 'marks_khanda';
        log(LOG_LEVELS.INFO, `Using table: ${tableName}`);

        // CHECK FOR DUPLICATES BEFORE PROCESSING
        if (checkDuplicates) {
            log(LOG_LEVELS.INFO, 'Checking for duplicate marks...');

            const duplicateChecks = [];
            for (const mark of nonEmptyMarks) {
                const checkQuery = `
                    SELECT mark_id FROM ${tableName} 
                    WHERE event_id = ? AND student_id = ? AND exam_type_id = ? 
                    AND khanda_no = ? AND question_no = ?
                `;
                duplicateChecks.push(
                    connection.query(checkQuery, [
                        eventId,
                        vidhyarthiSankhya,
                        examTypeId,
                        mark.khandaNo || 1,
                        mark.questionNo || 1
                    ])
                );
            }

            const duplicateResults = await Promise.all(duplicateChecks);
            const existingMarks = duplicateResults.flatMap(result => result[0]);

            if (existingMarks.length > 0) {
                await connection.rollback();
                log(LOG_LEVELS.WARN, `Duplicate marks found for student ${vidhyarthiSankhya}. Existing mark IDs:`, existingMarks.map(m => m.mark_id));

                return res.status(409).json({
                    error: 'Marks already exist for this student',
                    details: {
                        existingMarkCount: existingMarks.length,
                        message: `Cannot submit marks. ${existingMarks.length} marks already exist for this student in the specified event and exam type.`
                    }
                });
            }
            log(LOG_LEVELS.INFO, 'No duplicate marks found. Proceeding with submission.');
        }

        // For khanda exam type, get existing totals before processing new marks
        let existingOldPassTotal = 0;
        let existingNewPassTotal = 0;
        let existingVisheshamTotal = 0;

        if (examType === 'khanda') {
            try {
                const existingKhandaQuery = `
                    SELECT old_pass, new_pass, vishesham FROM khanda 
                    WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
                `;
                dbQueryLogger(existingKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, day]);

                const [existingKhanda] = await connection.query(existingKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, day]);

                if (existingKhanda.length > 0) {
                    existingOldPassTotal = existingKhanda[0].old_pass || 0;
                    existingNewPassTotal = existingKhanda[0].new_pass || 0;
                    existingVisheshamTotal = existingKhanda[0].vishesham || 0;
                    log(LOG_LEVELS.INFO, `Existing khanda totals for day ${day} - Old Pass: ${existingOldPassTotal}, New Pass: ${existingNewPassTotal}, Vishesham: ${existingVisheshamTotal}`);
                }
            } catch (err) {
                log(LOG_LEVELS.INFO, 'No existing khanda record found or error fetching it:', err.message);
                // Continue with zeros if no record exists
            }
        }

        // Process each mark - insert only (no updates since we checked for duplicates)
        let newOldPassTotal = 0;
        let newNewPassTotal = 0;
        let newVisheshamTotal = 0;
        let insertedCount = 0;

        for (const mark of nonEmptyMarks) {
            try {
                // Calculate pass status and vishesham
                const oldPass = (mark.oldMark !== null && mark.oldMark > 5) ? 1 : 0;
                const newPass = (mark.newMark !== null && mark.newMark >= 5) ? 1 : 0;
                const vishesham = (mark.newMark === 9 || mark.newMark === 10) ? 1 : 0;

                // Insert new mark only (no update logic since we prevent duplicates)
                const insertQuery = `
                    INSERT INTO ${tableName} 
                    (event_id, student_id, khanda_no, question_no, old_mark, new_mark, 
                    old_pass, new_pass, vishesham, exam_type_id) 
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `;
                dbQueryLogger(insertQuery, [
                    eventId,
                    vidhyarthiSankhya,
                    mark.khandaNo || 1,
                    mark.questionNo || 1,
                    mark.oldMark ?? null,
                    mark.newMark ?? null,
                    oldPass,
                    newPass,
                    vishesham,
                    examTypeId
                ]);

                const insertResult = await connection.query(insertQuery, [
                    eventId,
                    vidhyarthiSankhya,
                    mark.khandaNo || 1,
                    mark.questionNo || 1,
                    mark.oldMark ?? null,
                    mark.newMark ?? null,
                    oldPass,
                    newPass,
                    vishesham,
                    examTypeId
                ]);

                insertedCount++;
                log(LOG_LEVELS.DEBUG, `Insert result: insertId=${insertResult[0].insertId}`);
                log(LOG_LEVELS.INFO, `Inserted new mark for Khanda ${mark.khandaNo}, Question ${mark.questionNo}`);

                // Add new values to totals
                if (examType === 'khanda') {
                    newOldPassTotal += oldPass;
                    newNewPassTotal += newPass;
                    newVisheshamTotal += vishesham;
                }
            } catch (err) {
                // If we get a duplicate error despite our check, handle it
                if (err.code === 'ER_DUP_ENTRY') {
                    log(LOG_LEVELS.WARN, `Duplicate entry detected despite pre-check: ${err.message}`);
                    await connection.rollback();
                    return res.status(409).json({
                        error: 'Duplicate marks detected',
                        details: 'Marks already exist for this combination of event, student, khanda, and question'
                    });
                }
                errorLogger(err, `processing mark Khanda ${mark.khandaNo}, Question ${mark.questionNo}`);
                throw err;
            }
        }

        // For khanda exam type, update khanda table with cumulative totals
        let khandaRecordId = null;

        if (examType === 'khanda') {
            try {
                // Calculate cumulative totals from ALL marks for this student, event, and exam type
                const allMarksQuery = `
                    SELECT old_pass, new_pass, vishesham 
                    FROM marks_khanda 
                    WHERE event_id = ? AND student_id = ? AND exam_type_id = ?
                `;
                dbQueryLogger(allMarksQuery, [eventId, vidhyarthiSankhya, examTypeId]);

                const [allMarks] = await connection.query(allMarksQuery, [eventId, vidhyarthiSankhya, examTypeId]);

                // Calculate cumulative totals from ALL marks
                let cumulativeOldPassTotal = 0;
                let cumulativeNewPassTotal = 0;
                let cumulativeVisheshamTotal = 0;

                allMarks.forEach(mark => {
                    cumulativeOldPassTotal += mark.old_pass || 0;
                    cumulativeNewPassTotal += mark.new_pass || 0;
                    cumulativeVisheshamTotal += mark.vishesham || 0;
                });

                log(LOG_LEVELS.INFO, `Cumulative khanda totals - Old Pass: ${cumulativeOldPassTotal}, New Pass: ${cumulativeNewPassTotal}, Vishesham: ${cumulativeVisheshamTotal}`);

                // Check if khanda record already exists for this day
                const existingKhandaQuery = `
                    SELECT id FROM khanda 
                    WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
                `;
                dbQueryLogger(existingKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, day]);

                const [existingKhanda] = await connection.query(existingKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, day]);

                if (existingKhanda.length > 0) {
                    // Update existing khanda record with cumulative totals
                    khandaRecordId = existingKhanda[0].id;
                    const updateKhandaQuery = `
                        UPDATE khanda 
                        SET old_pass = ?, new_pass = ?, vishesham = ?
                        WHERE id = ?
                    `;
                    dbQueryLogger(updateKhandaQuery, [cumulativeOldPassTotal, cumulativeNewPassTotal, cumulativeVisheshamTotal, khandaRecordId]);

                    await connection.query(updateKhandaQuery, [cumulativeOldPassTotal, cumulativeNewPassTotal, cumulativeVisheshamTotal, khandaRecordId]);
                    log(LOG_LEVELS.INFO, `Updated existing khanda record (ID: ${khandaRecordId}) with cumulative totals for day ${day}`);
                } else {
                    // Create new khanda record with cumulative totals
                    const insertKhandaQuery = `
                        INSERT INTO khanda 
                        (event_id, student_id, exam_type_id, old_pass, new_pass, vishesham, day) 
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `;
                    dbQueryLogger(insertKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, cumulativeOldPassTotal, cumulativeNewPassTotal, cumulativeVisheshamTotal, day]);

                    const [khandaResult] = await connection.query(insertKhandaQuery, [eventId, vidhyarthiSankhya, examTypeId, cumulativeOldPassTotal, cumulativeNewPassTotal, cumulativeVisheshamTotal, day]);
                    khandaRecordId = khandaResult.insertId;
                    log(LOG_LEVELS.INFO, `Created new khanda record (ID: ${khandaResult.insertId}) with cumulative totals for day ${day}`);
                }
            } catch (err) {
                errorLogger(err, 'updating khanda table');
                throw err;
            }
        }

        // Prepare CSV data
        const csvData = [
            ['Vidhyarthi Sankhya', 'Student Name', 'Khanda No', 'Question No',
                'Old Mark', 'New Mark', 'Old Pass', 'New Pass', 'Vishesham', 'Exam Type']
        ];

        try {
            // Get all marks for CSV
            const allMarksForCsvQuery = `
                SELECT khanda_no, question_no, old_mark, new_mark, old_pass, new_pass, vishesham 
                FROM ${tableName} 
                WHERE event_id = ? AND student_id = ? AND exam_type_id = ?
            `;
            dbQueryLogger(allMarksForCsvQuery, [eventId, vidhyarthiSankhya, examTypeId]);

            const [allMarksForCsv] = await connection.query(allMarksForCsvQuery, [eventId, vidhyarthiSankhya, examTypeId]);

            allMarksForCsv.forEach(mark => {
                const row = [
                    vidhyarthiSankhya,
                    studentName,
                    mark.khanda_no,
                    mark.question_no,
                    mark.old_mark ?? '',
                    mark.new_mark ?? '',
                    mark.old_pass ? 'Yes' : 'No',
                    mark.new_pass ? 'Yes' : 'No',
                    mark.vishesham ? 'Yes' : 'No',
                    examType
                ];
                csvData.push(row);
            });
        } catch (err) {
            errorLogger(err, 'preparing CSV data');
            // Continue without CSV data rather than failing the entire request
        }

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');

        log(LOG_LEVELS.INFO, `Marks submission completed for student ${vidhyarthiSankhya} on day ${day}: ${insertedCount} inserted`);

        res.json({
            success: true,
            message: `Marks submitted successfully. ${insertedCount} marks inserted.`,
            summary: {
                totalProcessed: nonEmptyMarks.length,
                inserted: insertedCount,
                updated: 0 // No updates since we prevent duplicates
            },
            ...(examType === 'khanda' && {
                khandaTotals: {
                    old_pass: existingOldPassTotal + newOldPassTotal,
                    new_pass: existingNewPassTotal + newNewPassTotal,
                    vishesham: existingVisheshamTotal + newVisheshamTotal
                },
                khandaRecordId: khandaRecordId
            }),
            csvData
        });

    } catch (err) {
        errorLogger(err, 'submitting marks');
        log(LOG_LEVELS.ERROR, 'Error details:', {
            message: err.message,
            stack: err.stack,
            ...(err.code && { code: err.code }),
            ...(err.sqlMessage && { sqlMessage: err.sqlMessage })
        });

        if (connection) {
            try {
                await connection.rollback();
                log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
            } catch (rollbackErr) {
                errorLogger(rollbackErr, 'rollback');
            }
        }

        // Return more detailed error information
        res.status(500).json({
            error: 'Failed to submit marks',
            details: process.env.NODE_ENV === 'development' ? {
                message: err.message,
                ...(err.code && { code: err.code }),
                ...(err.sqlMessage && { sqlMessage: err.sqlMessage }),
                ...(err.sql && { sql: err.sql })
            } : 'Internal server error'
        });
    } finally {
        if (connection) {
            try {
                connection.release();
                log(LOG_LEVELS.INFO, 'Database connection released');
            } catch (releaseErr) {
                errorLogger(releaseErr, 'releasing connection');
            }
        }
    }
});

// Get marks by day for a student
app.get('/api/marks/:vidhyarthiSankhya/day/:day', async (req, res) => {
    const { vidhyarthiSankhya, day } = req.params;

    log(LOG_LEVELS.INFO, `Fetching marks for student ${vidhyarthiSankhya} on day ${day}`);

    try {
        const query = `
            SELECT 
                m.*, 
                et.exam_type, 
                v.VedaName as vedam,
                sh.ShakhaName as sakha
            FROM marks_khanda m
            LEFT JOIN exam_type et ON m.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE m.student_id = ? AND m.day = ?
            ORDER BY m.exam_type_id, m.khanda_no, m.question_no
        `;

        dbQueryLogger(query, [vidhyarthiSankhya, day]);
        const [results] = await db.query(query, [vidhyarthiSankhya, day]);

        log(LOG_LEVELS.INFO, `Found ${results.length} marks for student ${vidhyarthiSankhya} on day ${day}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching day-wise marks');
        res.status(500).json({
            error: 'Failed to fetch marks',
            details: err.message
        });
    }
});

// Get khanda summary by day for a student
app.get('/api/khanda/:vidhyarthiSankhya/day/:day', async (req, res) => {
    const { vidhyarthiSankhya, day } = req.params;

    log(LOG_LEVELS.INFO, `Fetching khanda summary for student ${vidhyarthiSankhya} on day ${day}`);

    try {
        const query = `
            SELECT 
                k.*,
                et.exam_type,
                v.VedaName as vedam,
                sh.ShakhaName as sakha
            FROM khanda k
            LEFT JOIN exam_type et ON k.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE k.student_id = ? AND k.day = ?
        `;

        dbQueryLogger(query, [vidhyarthiSankhya, day]);
        const [results] = await db.query(query, [vidhyarthiSankhya, day]);

        log(LOG_LEVELS.INFO, `Found ${results.length} khanda records for student ${vidhyarthiSankhya} on day ${day}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching day-wise khanda summary');
        res.status(500).json({
            error: 'Failed to fetch khanda summary',
            details: err.message
        });
    }
});

// Get all Sakhas
app.get('/api/sakhas', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching all Sakhas from database');
        const query = 'SELECT ID, ShakhaName FROM shakha ORDER BY ShakhaName';
        dbQueryLogger(query, []);

        const [results] = await db.query(query);
        log(LOG_LEVELS.INFO, `Found ${results.length} Sakhas`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching Sakhas');
        next(err);
    }
});

// Get all Pathasalas
app.get('/api/pathasalas', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching all Pathasalas from database');
        const query = 'SELECT ID, PathashalaName FROM pathashala ORDER BY PathashalaName';
        dbQueryLogger(query, []);

        const [results] = await db.query(query);
        log(LOG_LEVELS.INFO, `Found ${results.length} Pathasalas`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching Pathasalas');
        next(err);
    }
});

// Update the student registration endpoint with date validation
app.post('/api/students', async (req, res, next) => {
    const {
        name_english,
        vidhyarthi_sankhya,
        sakha_id,
        gotram,
        sutram,
        aadhar_number,
        date_of_birth,
        veda_id,
        pathasala_id,
        father_name,
        guruvu_name,
        address,
        pincode,
        city,
        state,
        cell_no
    } = req.body;

    log(LOG_LEVELS.INFO, 'Received student registration request:', req.body);

    // Validate input
    if (!name_english || !vidhyarthi_sankhya || !veda_id || !pathasala_id) {
        log(LOG_LEVELS.WARN, 'Missing required fields for student registration');
        return res.status(400).json({ error: 'Name, Vidhyarthi Sankhya, Vedam, and Pathasala are required' });
    }

    if (aadhar_number && !/^\d{12}$/.test(aadhar_number)) {
        log(LOG_LEVELS.WARN, `Invalid Aadhar number format: ${aadhar_number}`);
        return res.status(400).json({ error: 'Aadhar number must be 12 digits' });
    }

    // Format date to YYYY-MM-DD if provided
    let formattedDateOfBirth = null;
    if (date_of_birth) {
        try {
            // Try to parse the date and format it for MySQL
            const date = new Date(date_of_birth);
            if (!isNaN(date.getTime())) {
                formattedDateOfBirth = date.toISOString().split('T')[0];
            } else {
                log(LOG_LEVELS.WARN, `Invalid date format: ${date_of_birth}`);
                return res.status(400).json({ error: 'Invalid date format. Please use YYYY-MM-DD format.' });
            }
        } catch (err) {
            log(LOG_LEVELS.WARN, `Error parsing date: ${date_of_birth}`, err);
            return res.status(400).json({ error: 'Invalid date format. Please use YYYY-MM-DD format.' });
        }
    }

    try {
        // Check for existing student
        log(LOG_LEVELS.INFO, `Checking for existing student with Vidhyarthi Sankhya: ${vidhyarthi_sankhya}`);
        const checkQuery = 'SELECT id FROM students WHERE vidhyarthi_sankhya = ?';
        dbQueryLogger(checkQuery, [vidhyarthi_sankhya]);

        const [existing] = await db.query(checkQuery, [vidhyarthi_sankhya]);
        if (existing.length > 0) {
            log(LOG_LEVELS.WARN, `Student already exists with Vidhyarthi Sankhya: ${vidhyarthi_sankhya}`);
            return res.status(400).json({ error: 'Vidhyarthi Sankhya already exists' });
        }

        // Insert new student
        log(LOG_LEVELS.INFO, 'Inserting new student into database');
        const insertQuery = `
            INSERT INTO students 
            (name_english, vidhyarthi_sankhya, sakha_id, gotram, sutram, aadhar_number, 
             date_of_birth, veda_id, pathasala_id, father_name, guruvu_name, address, 
             pincode, city, state, cell_no) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        const params = [
            name_english,
            vidhyarthi_sankhya,
            sakha_id || null,
            gotram || null,
            sutram || null,
            aadhar_number || null,
            formattedDateOfBirth, // Use the formatted date
            veda_id,
            pathasala_id,
            father_name || null,
            guruvu_name || null,
            address || null,
            pincode || null,
            city || null,
            state || null,
            cell_no || null
        ];

        dbQueryLogger(insertQuery, params);

        const [result] = await db.query(insertQuery, params);

        log(LOG_LEVELS.INFO, `Student registered successfully with ID: ${result.insertId}`);
        res.json({
            success: true,
            message: 'Student registered successfully',
            studentId: result.insertId
        });
    } catch (err) {
        errorLogger(err, 'registering student');
        next(err);
    }
});

// Get available log dates
app.get('/api/logs/dates', async (req, res) => {
    try {
        const logsDir = path.join(__dirname, 'logs');
        if (!fs.existsSync(logsDir)) {
            return res.json([]);
        }

        const files = fs.readdirSync(logsDir);
        const dates = files
            .filter(file => file.startsWith('server-') && file.endsWith('.log'))
            .map(file => file.replace('server-', '').replace('.log', ''))
            .sort((a, b) => new Date(b) - new Date(a)); // Sort descending (newest first)

        res.json(dates);
    } catch (err) {
        errorLogger(err, 'fetching log dates');
        res.status(500).json({ error: 'Failed to fetch log dates' });
    }
});

// Get logs for a specific date from database with student ID filtering
app.get('/api/logs/:date', async (req, res) => {
    try {
        const { date } = req.params;
        const { level, search, studentId } = req.query;

        const connection = await db.getConnection();
        try {
            let query = 'SELECT * FROM server_logs WHERE DATE(timestamp) = ?';
            let params = [date];

            if (level && level !== 'all') {
                query += ' AND level = ?';
                params.push(level);
            }

            if (search) {
                query += ' AND (message LIKE ? OR data LIKE ?)';
                const searchParam = `%${search}%`;
                params.push(searchParam, searchParam);
            }

            // if (studentId) {
            //     query += ' AND student_id = ?';
            //     params.push(studentId);
            // }

            query += ' ORDER BY timestamp DESC';

            const [logs] = await connection.query(query, params);

            const formattedLogs = logs.map(log => {
                let parsedData = null;

                if (log.data) {
                    try {
                        if (typeof log.data === 'string') {
                            parsedData = JSON.parse(log.data);
                        } else {
                            parsedData = log.data;
                        }
                    } catch (error) {
                        parsedData = {
                            error: 'Failed to parse data',
                            raw_data: log.data
                        };
                    }
                }

                return {
                    timestamp: new Date(log.timestamp).toLocaleString('en-US', {
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false
                    }).replace(',', ''),
                    level: log.level,
                    message: log.message,
                    data: parsedData,
                    studentId: log.student_id
                };
            });

            res.json(formattedLogs);
        } finally {
            connection.release();
        }
    } catch (err) {
        errorLogger(err, 'fetching logs');
        res.status(500).json({ error: 'Failed to fetch logs' });
    }
});

// Get unique student IDs from logs
app.get('/api/logs/students/list', async (req, res) => {
    try {
        const connection = await db.getConnection();
        try {
            const [results] = await connection.query(
                'SELECT DISTINCT student_id FROM server_logs WHERE student_id IS NOT NULL ORDER BY student_id'
            );
            const studentIds = results.map(row => row.student_id);
            res.json(studentIds);
        } finally {
            connection.release();
        }
    } catch (err) {
        errorLogger(err, 'fetching student IDs from logs');
        res.status(500).json({ error: 'Failed to fetch student IDs' });
    }
});

// Update the unassigned students endpoint to include previous event info
app.get('/api/students/unassigned', async (req, res, next) => {
    try {
        const { event_id } = req.query;
        log(LOG_LEVELS.INFO, `Fetching unassigned students for event: ${event_id || 'all events'}`);

        let query, params;

        if (event_id) {
            query = `
                SELECT 
                    s.id, 
                    s.name_english, 
                    s.name_telugu, 
                    s.vidhyarthi_sankhya,
                    v.VedaName as veda_name,
                    p.PathashalaName as pathasala_name,
                    GROUP_CONCAT(DISTINCT CONCAT(e.year, ' - ', e.location, ' (', et.name, ')') 
                        ORDER BY e.year DESC SEPARATOR '; ') as previous_events,
                    COUNT(DISTINCT ss.event_id) as total_events_attended
                FROM students s
                LEFT JOIN vedalu v ON s.veda_id = v.ID
                LEFT JOIN pathashala p ON s.pathasala_id = p.ID
                LEFT JOIN student_status ss ON s.vidhyarthi_sankhya = ss.student_id
                LEFT JOIN events e ON ss.event_id = e.event_id
                LEFT JOIN event_types et ON e.event_type_id = et.event_type_id
                WHERE s.vidhyarthi_sankhya NOT IN (
                    SELECT student_id 
                    FROM student_status 
                    WHERE event_id = ?
                )
                GROUP BY s.id
                ORDER BY s.id ASC
            `;
            params = [event_id];
        } else {
            query = `
                SELECT 
                    s.id, 
                    s.name_english, 
                    s.name_telugu, 
                    s.vidhyarthi_sankhya,
                    v.VedaName as veda_name,
                    p.PathashalaName as pathasala_name,
                    GROUP_CONCAT(DISTINCT CONcat(e.year, ' - ', e.location, ' (', et.name, ')') 
                        ORDER BY e.year DESC SEPARATOR '; ') as previous_events,
                    COUNT(DISTINCT ss.event_id) as total_events_attended
                FROM students s
                LEFT JOIN vedalu v ON s.veda_id = v.ID
                LEFT JOIN pathashala p ON s.pathasala_id = p.ID
                LEFT JOIN student_status ss ON s.vidhyarthi_sankhya = ss.student_id
                LEFT JOIN events e ON ss.event_id = e.event_id
                LEFT JOIN event_types et ON e.event_type_id = et.event_type_id
                GROUP BY s.id
                ORDER BY s.id ASC
            `;
            params = [];
        }

        dbQueryLogger(query, params);
        const [results] = await db.query(query, params);

        log(LOG_LEVELS.INFO, `Found ${results.length} students`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching students');
        next(err);
    }
});

// Assign students to event
app.post('/api/students/assign', async (req, res, next) => {
    const { event_id, student_ids } = req.body;

    log(LOG_LEVELS.INFO, `Assigning students to event: ${event_id}`, { student_ids });

    // Validate input
    if (!event_id || !student_ids || !Array.isArray(student_ids) || student_ids.length === 0) {
        log(LOG_LEVELS.WARN, 'Invalid input for student assignment');
        return res.status(400).json({ error: 'Event ID and student IDs array are required' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // First, get the vidhyarthi_sankhya values for the provided student IDs
        const placeholders = student_ids.map(() => '?').join(',');
        const getStudentsQuery = `
            SELECT id, vidhyarthi_sankhya 
            FROM students 
            WHERE id IN (${placeholders})
        `;

        dbQueryLogger(getStudentsQuery, student_ids);
        const [students] = await connection.query(getStudentsQuery, student_ids);

        if (students.length !== student_ids.length) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, 'Some student IDs not found');
            return res.status(404).json({ error: 'Some student IDs not found' });
        }

        // Check for existing assignments to the same event
        const studentVidhyarthiSankhyas = students.map(student => student.vidhyarthi_sankhya);
        const checkExistingQuery = `
            SELECT student_id 
            FROM student_status 
            WHERE event_id = ? AND student_id IN (?)
        `;

        dbQueryLogger(checkExistingQuery, [event_id, studentVidhyarthiSankhyas]);
        const [existingAssignments] = await connection.query(checkExistingQuery, [event_id, studentVidhyarthiSankhyas]);

        if (existingAssignments.length > 0) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, `Students already assigned to event ${event_id}:`, existingAssignments);

            // Get student details for better error message
            const existingStudentIds = existingAssignments.map(assignment => assignment.student_id);
            const studentDetailsQuery = `
                SELECT s.id, s.name_english, s.vidhyarthi_sankhya 
                FROM students s 
                WHERE s.vidhyarthi_sankhya IN (?)
            `;

            dbQueryLogger(studentDetailsQuery, [existingStudentIds]);
            const [existingStudents] = await connection.query(studentDetailsQuery, [existingStudentIds]);

            return res.status(400).json({
                error: 'Some students are already assigned to this event',
                details: {
                    existingStudents: existingStudents,
                    eventId: event_id
                }
            });
        }

        // Prepare values for batch insert using vidhyarthi_sankhya
        const values = students.map(student => [
            event_id,
            student.vidhyarthi_sankhya, // Use vidhyarthi_sankhya for the foreign key
            'Present', // Default attendance status
            'Not Completed' // Default exam status
        ]);

        const insertQuery = `
            INSERT INTO student_status 
            (event_id, student_id, attandance_status, exam_status) 
            VALUES ?
        `;

        dbQueryLogger(insertQuery, [values]);
        const [result] = await connection.query(insertQuery, [values]);

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Assigned ${result.affectedRows} students to event ${event_id}`);

        res.json({
            success: true,
            message: `Assigned ${result.affectedRows} students to event`,
            affectedRows: result.affectedRows
        });
    } catch (err) {
        errorLogger(err, 'assigning students to event');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }

        // Check if it's a duplicate entry error (fallback)
        if (err.code === 'ER_DUP_ENTRY') {
            res.status(400).json({
                error: 'Some students are already assigned to this event',
                details: err.message
            });
        } else {
            res.status(500).json({
                error: 'Failed to assign students to event',
                details: err.message
            });
        }
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// Get the last registered Vidhyarthi Sankhya
app.get('/api/students/last-vidhyarthi', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching last registered Vidhyarthi Sankhya');
        const query = 'SELECT vidhyarthi_sankhya FROM students ORDER BY id DESC LIMIT 1';
        dbQueryLogger(query, []);

        const [results] = await db.query(query);

        if (results.length > 0) {
            log(LOG_LEVELS.INFO, `Last Vidhyarthi Sankhya: ${results[0].vidhyarthi_sankhya}`);
            res.json({ vidhyarthi_sankhya: results[0].vidhyarthi_sankhya });
        } else {
            log(LOG_LEVELS.INFO, 'No students found in database');
            res.json({ vidhyarthi_sankhya: null });
        }
    } catch (err) {
        errorLogger(err, 'fetching last Vidhyarthi Sankhya');
        next(err);
    }
});

app.put('/api/marks/:markId', async (req, res) => {
    const markId = req.params.markId;
    const { old_mark, new_mark, old_pass, new_pass, vishesham, mark_type, event_id, student_id, exam_type_id } = req.body;

    log(LOG_LEVELS.INFO, `Updating mark ${markId} with data:`, {
        old_mark, new_mark, old_pass, new_pass, vishesham, mark_type
    });

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        const tableName = mark_type === 'patta' ? 'marks_patta' : 'marks_khanda';
        log(LOG_LEVELS.INFO, `Using table: ${tableName}`);

        // Validate mark_type
        if (!mark_type || (mark_type !== 'patta' && mark_type !== 'khanda')) {
            log(LOG_LEVELS.WARN, `Invalid mark type: ${mark_type}`);
            await connection.rollback();
            return res.status(400).json({ error: 'Invalid mark type. Must be "patta" or "khanda"' });
        }

        // Fetch event_id, student_id, exam_type_id from marks_khanda/marks_patta if not provided
        let finalEventId = event_id;
        let finalStudentId = student_id;
        let finalExamTypeId = exam_type_id;

        if (!finalEventId || !finalStudentId || !finalExamTypeId) {
            const fetchQuery = `SELECT event_id, student_id, exam_type_id FROM ${tableName} WHERE mark_id = ?`;
            dbQueryLogger(fetchQuery, [markId]);
            const [markData] = await connection.query(fetchQuery, [markId]);

            if (markData.length === 0) {
                log(LOG_LEVELS.WARN, `Mark not found with ID: ${markId}`);
                await connection.rollback();
                return res.status(404).json({ error: 'Mark not found' });
            }

            finalEventId = finalEventId || markData[0].event_id;
            finalStudentId = finalStudentId || markData[0].student_id;
            finalExamTypeId = finalExamTypeId || markData[0].exam_type_id;
        }

        // Validate required fields
        if (!finalEventId || !finalStudentId || !finalExamTypeId) {
            log(LOG_LEVELS.WARN, 'Missing required fields for recalculation');
            await connection.rollback();
            return res.status(400).json({ error: 'Missing event_id, student_id, or exam_type_id' });
        }

        // Update the mark
        const updateQuery = `
            UPDATE ${tableName}
            SET old_mark = ?, new_mark = ?, old_pass = ?, new_pass = ?, vishesham = ?
            WHERE mark_id = ?
        `;
        dbQueryLogger(updateQuery, [old_mark, new_mark, old_pass, new_pass, vishesham, markId]);

        const [result] = await connection.query(updateQuery, [old_mark, new_mark, old_pass, new_pass, vishesham, markId]);

        if (result.affectedRows === 0) {
            log(LOG_LEVELS.WARN, `Mark not found with ID: ${markId}`);
            await connection.rollback();
            return res.status(404).json({ error: 'Mark not found' });
        }

        // Recalculate totals for khanda if mark_type is khanda
        if (mark_type === 'khanda') {
            await recalculateKhandaTotals(connection, finalEventId, finalStudentId, finalExamTypeId);
        }

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        res.json({ success: true, message: 'Mark updated successfully' });
    } catch (err) {
        errorLogger(err, 'updating mark');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }
        res.status(500).json({ error: 'Failed to update mark', details: err.message });
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// Add this endpoint to your server.js file
app.get('/api/students/assigned/:eventId', async (req, res, next) => {
    const eventId = req.params.eventId;
    log(LOG_LEVELS.INFO, `Fetching students assigned to event: ${eventId}`);

    try {
        const query = `
            SELECT 
                s.id, 
                s.name_english, 
                s.name_telugu, 
                s.vidhyarthi_sankhya,
                v.VedaName as veda_name,
                p.PathashalaName as pathasala_name,
                ss.attandance_status,
                ss.exam_status
            FROM student_status ss
            JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            LEFT JOIN vedalu v ON s.veda_id = v.ID
            LEFT JOIN pathashala p ON s.pathasala_id = p.ID
            WHERE ss.event_id = ?
            ORDER BY s.name_english
        `;

        dbQueryLogger(query, [eventId]);
        const [results] = await db.query(query, [eventId]);

        log(LOG_LEVELS.INFO, `Found ${results.length} students assigned to event ${eventId}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching assigned students');
        next(err);
    }
});

// Update patta marks endpoint
app.put('/api/patta-marks/:markId', async (req, res, next) => {
    const { markId } = req.params;
    const { new_mark, old_mark, sreni, patta_date, patta_number, remarks, old_pass, new_pass, vishesham } = req.body;

    log(LOG_LEVELS.INFO, `Updating patta mark ${markId} with data:`, req.body);

    // Validate input
    if (new_mark !== null && (new_mark < 0 || new_mark > 100)) {
        log(LOG_LEVELS.WARN, `Invalid patta percentage: ${new_mark}`);
        return res.status(400).json({ error: 'Patta percentage must be between 0 and 100' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // Update the patta mark
        const updateQuery = `
            UPDATE marks_patta 
            SET old_mark = ?, new_mark = ?, sreni = ?, patta_date = ?, patta_number = ?, 
                remarks = ?, old_pass = ?, new_pass = ?, vishesham = ?
            WHERE mark_id = ?
        `;

        dbQueryLogger(updateQuery, [
            old_mark, new_mark, sreni, patta_date, patta_number,
            remarks, old_pass, new_pass, vishesham, markId
        ]);

        const [result] = await connection.query(updateQuery, [
            old_mark, new_mark, sreni, patta_date, patta_number,
            remarks, old_pass, new_pass, vishesham, markId
        ]);

        if (result.affectedRows === 0) {
            log(LOG_LEVELS.WARN, `Patta mark not found with ID: ${markId}`);
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back');
            return res.status(404).json({ error: 'Patta mark not found' });
        }

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Patta mark ${markId} updated successfully`);

        res.json({
            success: true,
            message: 'Patta mark updated successfully'
        });
    } catch (err) {
        errorLogger(err, 'updating patta mark');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }
        next(err);
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// Get Sakhas for a specific Vedam
app.get('/api/sakhas/:vedamId', async (req, res, next) => {
    try {
        const vedamId = req.params.vedamId;
        log(LOG_LEVELS.INFO, `Fetching Sakhas for Vedam ID: ${vedamId}`);

        const query = `
            SELECT ID, ShakhaName
            FROM shakha
            WHERE VedaID = ?
            ORDER BY ShakhaName
        `;
        dbQueryLogger(query, [vedamId]);

        const [results] = await db.query(query, [vedamId]);
        log(LOG_LEVELS.INFO, `Found ${results.length} Sakhas for Vedam ID ${vedamId}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching Sakhas');
        next(err);
    }
});

// Alternative endpoint by vedam name
app.get('/api/sakhas-by-vedam/:vedamName', async (req, res, next) => {
    try {
        const vedamName = req.params.vedamName;
        log(LOG_LEVELS.INFO, `Fetching sakhas for Vedam: ${vedamName}`);

        const query = `
            SELECT DISTINCT s.ID as sakha_id, s.ShakhaName as sakha_name
            FROM shakha s
            JOIN vedalu v ON s.VedaID = v.ID
            WHERE v.VedaName = ?
            ORDER BY s.ShakhaName
        `;

        dbQueryLogger(query, [vedamName]);
        const [results] = await db.query(query, [vedamName]);

        log(LOG_LEVELS.INFO, `Found ${results.length} sakhas for Vedam ${vedamName}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching sakhas by vedam name');
        next(err);
    }
});

// Get exam types by vedam and sakha
app.get('/api/exam-types/:vedamId/:sakhaName', async (req, res, next) => {
    try {
        const vedamId = req.params.vedamId;
        const sakhaName = req.params.sakhaName;

        log(LOG_LEVELS.INFO, `Fetching exam types for Vedam ID: ${vedamId}, Sakha: ${sakhaName}`);

        const query = `
            SELECT DISTINCT et.exam_type 
            FROM exam_type et
            JOIN shakha s ON et.sakha_id = s.ID
            JOIN vedalu v ON et.vedam_id = v.ID
            WHERE (v.ID = ? OR v.VedaName = ?) 
            AND (s.ShakhaName = ? OR s.ID = ?)
            ORDER BY et.exam_type
        `;

        dbQueryLogger(query, [vedamId, vedamId, sakhaName, sakhaName]);
        const [results] = await db.query(query, [vedamId, vedamId, sakhaName, sakhaName]);

        log(LOG_LEVELS.INFO, `Found ${results.length} exam types for Vedam ${vedamId}, Sakha ${sakhaName}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching exam types by vedam and sakha');
        next(err);
    }
});

// Updated patta marks endpoint without patta number generation
app.post('/api/patta-marks', async (req, res, next) => {
    const {
        vidhyarthiSankhya,
        eventId,
        vedamId,
        sakhaId,
        examType,
        pattaPercentage,
        pattaDate,
        remarks,
        sreni
    } = req.body;

    log(LOG_LEVELS.INFO, 'Received patta marks submission request:', req.body);

    // Validate required fields
    if (!vidhyarthiSankhya || !eventId || !vedamId || !sakhaId || !examType || !pattaPercentage || !pattaDate) {
        log(LOG_LEVELS.WARN, 'Missing required fields for patta marks submission');
        return res.status(400).json({
            error: 'Missing required fields: vidhyarthiSankhya, eventId, vedamId, sakhaId, examType, pattaPercentage, pattaDate are required'
        });
    }

    // Validate percentage
    if (pattaPercentage < 0 || pattaPercentage > 100) {
        log(LOG_LEVELS.WARN, `Invalid patta percentage: ${pattaPercentage}`);
        return res.status(400).json({
            error: 'Patta percentage must be between 0 and 100'
        });
    }

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // First, get the exam_type_id based on vedam, sakha, and exam type
        const examTypeQuery = `
            SELECT et.exam_type_id 
            FROM exam_type et
            JOIN vedalu v ON et.vedam_id = v.ID
            JOIN shakha s ON et.sakha_id = s.ID
            WHERE (v.ID = ? OR v.VedaName = ?) 
            AND (s.ID = ? OR s.ShakhaName = ?)
            AND et.exam_type = ?
        `;

        dbQueryLogger(examTypeQuery, [vedamId, vedamId, sakhaId, sakhaId, examType]);
        const [examTypes] = await connection.query(examTypeQuery, [vedamId, vedamId, sakhaId, sakhaId, examType]);

        if (examTypes.length === 0) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, `Exam type not found for Vedam: ${vedamId}, Sakha: ${sakhaId}, Exam Type: ${examType}`);
            return res.status(404).json({
                error: 'Exam type not found for the specified combination'
            });
        }

        const examTypeId = examTypes[0].exam_type_id;
        log(LOG_LEVELS.INFO, `Found exam_type_id: ${examTypeId}`);

        // Check if student exists
        const studentQuery = 'SELECT id FROM students WHERE vidhyarthi_sankhya = ?';
        dbQueryLogger(studentQuery, [vidhyarthiSankhya]);
        const [students] = await connection.query(studentQuery, [vidhyarthiSankhya]);

        if (students.length === 0) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, `Student not found: ${vidhyarthiSankhya}`);
            return res.status(404).json({ error: 'Student not found' });
        }

        // Check if patta record already exists for this student, event, and exam type
        const checkExistingQuery = `
            SELECT patta_id FROM patta 
            WHERE event_id = ? AND student_id = ? AND exam_type_id = ?
        `;
        dbQueryLogger(checkExistingQuery, [eventId, vidhyarthiSankhya, examTypeId]);
        const [existingPatta] = await connection.query(checkExistingQuery, [eventId, vidhyarthiSankhya, examTypeId]);

        if (existingPatta.length > 0) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, `Patta record already exists for student ${vidhyarthiSankhya}, event ${eventId}, exam type ${examTypeId}`);
            return res.status(409).json({
                error: 'Patta record already exists for this student, event, and exam type',
                pattaId: existingPatta[0].patta_id
            });
        }

        // Insert into patta table (patta_number can be NULL since it's optional)
        const insertQuery = `
            INSERT INTO patta 
            (event_id, student_id, exam_type_id, patta_date, patta_percentage, remarks, SreniName)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `;

        const params = [
            eventId,
            vidhyarthiSankhya,
            examTypeId,
            pattaDate,
            pattaPercentage,
            remarks || null,
            sreni || null
        ];

        dbQueryLogger(insertQuery, params);
        const [result] = await connection.query(insertQuery, params);

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Patta record created successfully for student ${vidhyarthiSankhya}, patta_id: ${result.insertId}`);

        res.json({
            success: true,
            message: 'Patta marks submitted successfully',
            pattaId: result.insertId
        });

    } catch (err) {
        errorLogger(err, 'submitting patta marks');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }

        // Handle duplicate entry
        if (err.code === 'ER_DUP_ENTRY') {
            res.status(409).json({
                error: 'Patta record already exists for this student, event, and exam type'
            });
        } else {
            res.status(500).json({
                error: 'Failed to submit patta marks',
                details: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error'
            });
        }
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// Add this endpoint to check for existing patta marks
app.get('/api/patta-marks/check', async (req, res, next) => {
    const { vidhyarthiSankhya, eventId, examType } = req.query;

    try {
        if (!vidhyarthiSankhya || !eventId || !examType) {
            return res.status(400).json({
                error: 'Missing required parameters: vidhyarthiSankhya, eventId, examType'
            });
        }

        const query = `
            SELECT mp.mark_id 
            FROM marks_patta mp
            JOIN exam_type et ON mp.exam_type_id = et.exam_type_id
            WHERE mp.student_id = ? 
            AND mp.event_id = ? 
            AND et.exam_type = ?
        `;

        dbQueryLogger(query, [vidhyarthiSankhya, eventId, examType]);
        const [results] = await db.query(query, [vidhyarthiSankhya, eventId, examType]);

        res.json({
            exists: results.length > 0,
            existingMarks: results
        });
    } catch (err) {
        errorLogger(err, 'checking patta marks');
        next(err);
    }
});

// Get patta marks for a student
app.get('/api/student/patta-marks/:vidhyarthiSankhya', async (req, res) => {
    const vidhyarthiSankhya = req.params.vidhyarthiSankhya;

    log(LOG_LEVELS.INFO, `Fetching patta marks for student: ${vidhyarthiSankhya}`);

    try {
        const query = `
            SELECT 
                p.patta_id,
                p.patta_number,
                p.event_id,
                p.student_id,
                p.exam_type_id,
                p.patta_date,
                p.patta_percentage,
                p.remarks,
                p.SreniName,
                et.exam_type,
                v.VedaName as vedam,
                sh.ShakhaName as sakha
            FROM patta p
            LEFT JOIN exam_type et ON p.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            WHERE p.student_id = ?
        `;

        dbQueryLogger(query, [vidhyarthiSankhya]);
        const [results] = await db.query(query, [vidhyarthiSankhya]);

        log(LOG_LEVELS.INFO, `Found ${results.length} patta marks for student ${vidhyarthiSankhya}`);
        res.json(results);
    } catch (error) {
        errorLogger(error, 'fetching patta marks');
        res.status(500).json({
            error: 'Failed to fetch patta marks',
            details: error.message
        });
    }
});

// Update patta record (for the patta table)
app.put('/api/patta/:pattaId', async (req, res) => {
    const pattaId = req.params.pattaId;
    const { patta_percentage, SreniName, patta_date, patta_number, remarks } = req.body;

    log(LOG_LEVELS.INFO, `Updating patta record ${pattaId} with data:`, {
        patta_percentage, SreniName, patta_date, patta_number, remarks
    });

    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // Format date properly
        let formattedPattaDate = null;
        if (patta_date) {
            try {
                const date = new Date(patta_date);
                if (!isNaN(date.getTime())) {
                    formattedPattaDate = date.toISOString().split('T')[0];
                }
            } catch (err) {
                log(LOG_LEVELS.WARN, `Error formatting patta date: ${patta_date}`, err);
            }
        }

        const query = `
            UPDATE patta 
            SET patta_percentage = ?, SreniName = ?, patta_date = ?, patta_number = ?, remarks = ?
            WHERE patta_id = ?
        `;

        dbQueryLogger(query, [patta_percentage, SreniName, formattedPattaDate, patta_number, remarks, pattaId]);
        const [result] = await connection.query(query, [patta_percentage, SreniName, formattedPattaDate, patta_number, remarks, pattaId]);

        if (result.affectedRows === 0) {
            await connection.rollback();
            log(LOG_LEVELS.WARN, `Patta record not found with ID: ${pattaId}`);
            return res.status(404).json({ error: 'Patta record not found' });
        }

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Patta record ${pattaId} updated successfully`);

        res.json({
            success: true,
            message: 'Patta record updated successfully'
        });

    } catch (error) {
        errorLogger(error, 'updating patta record');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }
        res.status(500).json({
            error: 'Failed to update patta record',
            details: error.message
        });
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// Get all patta records
// app.get('/api/patta/all', async (req, res, next) => {
//     try {
//         log(LOG_LEVELS.INFO, 'Fetching all patta records from database');

//         const query = `
//             SELECT 
//                 p.patta_id,
//                 p.event_id,
//                 p.student_id,
//                 p.exam_type_id,
//                 p.patta_date,
//                 p.patta_percentage,
//                 p.remarks,
//                 p.SreniName,
//                 p.patta_number,
//                 s.name_english AS student_name,
//                 e.year AS event_year,
//                 e.location AS event_location,
//                 CONCAT(e.year, ' - ', e.location) AS event_name,
//                 et.exam_type,
//                 v.VedaName AS vedam,
//                 v.ID AS vedam_id,
//                 sh.ShakhaName AS sakha,
//                 sh.ID AS sakha_id
//             FROM patta p
//             LEFT JOIN students s ON p.student_id = s.vidhyarthi_sankhya
//             LEFT JOIN events e ON p.event_id = e.event_id
//             LEFT JOIN exam_type et ON p.exam_type_id = et.exam_type_id
//             LEFT JOIN vedalu v ON et.vedam_id = v.ID
//             LEFT JOIN shakha sh ON et.sakha_id = sh.ID
//             ORDER BY p.patta_date DESC, p.student_id
//         `;

//         dbQueryLogger(query, []);
//         const [results] = await db.query(query);

//         log(LOG_LEVELS.INFO, `Found ${results.length} patta records`);

//         res.json({
//             success: true,
//             pattaRecords: results,
//             totalCount: results.length
//         });
//     } catch (err) {
//         errorLogger(err, 'fetching all patta records');
//         next(err);
//     }
// });

// Get all patta records
app.get('/api/patta/all', async (req, res, next) => {
    try {
        log(LOG_LEVELS.INFO, 'Fetching all patta records from database');

        const query = `
            SELECT 
                p.patta_id,
                p.event_id,
                p.student_id,
                p.exam_type_id,
                p.patta_date,
                p.patta_percentage,
                p.remarks,
                p.SreniName,
                p.patta_number,
                s.name_english AS student_name,
                e.year AS event_year,
                e.location AS event_location,
                CONCAT(e.year, ' - ', e.location) AS event_name,
                et.exam_type,
                v.VedaName AS vedam,
                v.ID AS vedam_id,
                sh.ShakhaName AS sakha,
                sh.ID AS sakha_id
            FROM patta p
            LEFT JOIN students s ON p.student_id = s.vidhyarthi_sankhya
            LEFT JOIN events e ON p.event_id = e.event_id
            LEFT JOIN exam_type et ON p.exam_type_id = et.exam_type_id
            LEFT JOIN vedalu v ON et.vedam_id = v.ID
            LEFT JOIN shakha sh ON et.sakha_id = sh.ID
            ORDER BY p.patta_date DESC, p.student_id
        `;

        dbQueryLogger(query, []);
        const [results] = await db.query(query);

        // Convert string percentages to numbers
        const processedResults = results.map(record => ({
            ...record,
            patta_percentage: record.patta_percentage !== null ?
                parseFloat(record.patta_percentage) : null
        }));

        log(LOG_LEVELS.INFO, `Found ${processedResults.length} patta records`);

        res.json({
            success: true,
            pattaRecords: processedResults,
            totalCount: processedResults.length
        });
    } catch (err) {
        errorLogger(err, 'fetching all patta records');
        next(err);
    }
});

// Get students assigned to a specific event
app.get('/api/students/event/:eventId', async (req, res, next) => {
    const eventId = req.params.eventId;

    log(LOG_LEVELS.INFO, `Fetching students assigned to event: ${eventId}`);

    try {
        const query = `
            SELECT 
                s.id, 
                s.name_english, 
                s.name_telugu, 
                s.vidhyarthi_sankhya,
                v.VedaName as veda_name,
                p.PathashalaName as pathasala_name,
                ss.attandance_status,
                ss.exam_status
            FROM student_status ss
            JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            LEFT JOIN vedalu v ON s.veda_id = v.ID
            LEFT JOIN pathashala p ON s.pathasala_id = p.ID
            WHERE ss.event_id = ?
            ORDER BY s.id ASC
        `;

        dbQueryLogger(query, [eventId]);
        const [results] = await db.query(query, [eventId]);

        log(LOG_LEVELS.INFO, `Found ${results.length} students assigned to event ${eventId}`);
        res.json(results);
    } catch (err) {
        errorLogger(err, 'fetching students by event');
        next(err);
    }
});

// async function recalculateKhandaTotals(connection, event_id, student_id, exam_type_id, day) {
//     try {
//         // Get all marks for this student, exam type, and specific day
//         const query = `
//             SELECT old_pass, new_pass, vishesham 
//             FROM marks_khanda 
//             WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
//         `;
//         dbQueryLogger(query, [event_id, student_id, exam_type_id, day]);

//         const [allMarks] = await connection.query(query, [event_id, student_id, exam_type_id, day]);

//         // Calculate totals for this specific day
//         let oldPassTotal = 0;
//         let newPassTotal = 0;
//         let visheshamTotal = 0;

//         allMarks.forEach(mark => {
//             oldPassTotal += mark.old_pass || 0;
//             newPassTotal += mark.new_pass || 0;
//             visheshamTotal += mark.vishesham || 0;
//         });

//         // Update or create khanda record for this specific day
//         const existingQuery = `
//             SELECT id FROM khanda 
//             WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
//         `;
//         dbQueryLogger(existingQuery, [event_id, student_id, exam_type_id, day]);

//         const [existingKhanda] = await connection.query(existingQuery, [event_id, student_id, exam_type_id, day]);

//         if (existingKhanda.length > 0) {
//             const updateQuery = `
//                 UPDATE khanda 
//                 SET old_pass = ?, new_pass = ?, vishesham = ?
//                 WHERE id = ?
//             `;
//             dbQueryLogger(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);

//             await connection.query(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);
//         } else {
//             const insertQuery = `
//                 INSERT INTO khanda 
//                 (event_id, student_id, exam_type_id, old_pass, new_pass, vishesham, day) 
//                 VALUES (?, ?, ?, ?, ?, ?, ?)
//             `;
//             dbQueryLogger(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, day]);

//             await connection.query(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, day]);
//         }

//         return { oldPassTotal, newPassTotal, visheshamTotal };
//     } catch (err) {
//         errorLogger(err, 'recalculating khanda totals');
//         throw err;
//     }
// }

// async function recalculateKhandaTotals(connection, event_id, student_id, exam_type_id) {
//     try {
//         // Get all marks for this student and exam type (removed day condition)
//         const query = `
//             SELECT old_pass, new_pass, vishesham 
//             FROM marks_khanda 
//             WHERE event_id = ? AND student_id = ? AND exam_type_id = ?
//         `;
//         dbQueryLogger(query, [event_id, student_id, exam_type_id]);

//         const [allMarks] = await connection.query(query, [event_id, student_id, exam_type_id]);

//         // Calculate totals
//         let oldPassTotal = 0;
//         let newPassTotal = 0;
//         let visheshamTotal = 0;

//         allMarks.forEach(mark => {
//             oldPassTotal += mark.old_pass || 0;
//             newPassTotal += mark.new_pass || 0;
//             visheshamTotal += mark.vishesham || 0;
//         });

//         // Update or create khanda record (keep day for khanda table)
//         const existingQuery = `
//             SELECT id FROM khanda 
//             WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
//         `;
//         dbQueryLogger(existingQuery, [event_id, student_id, exam_type_id, 1]); // Default to day 1 or adjust logic

//         const [existingKhanda] = await connection.query(existingQuery, [event_id, student_id, exam_type_id, 1]);

//         if (existingKhanda.length > 0) {
//             const updateQuery = `
//                 UPDATE khanda 
//                 SET old_pass = ?, new_pass = ?, vishesham = ?
//                 WHERE id = ?
//             `;
//             dbQueryLogger(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);

//             await connection.query(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);
//         } else {
//             const insertQuery = `
//                 INSERT INTO khanda 
//                 (event_id, student_id, exam_type_id, old_pass, new_pass, vishesham, day) 
//                 VALUES (?, ?, ?, ?, ?, ?, ?)
//             `;
//             dbQueryLogger(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, 1]);

//             await connection.query(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, 1]);
//         }

//         return { oldPassTotal, newPassTotal, visheshamTotal };
//     } catch (err) {
//         errorLogger(err, 'recalculating khanda totals');
//         throw err;
//     }
// }

async function recalculateKhandaTotals(connection, event_id, student_id, exam_type_id) {
    try {
        // Get all marks for this student and exam type
        const query = `
            SELECT old_pass, new_pass, vishesham 
            FROM marks_khanda 
            WHERE event_id = ? AND student_id = ? AND exam_type_id = ?
        `;
        dbQueryLogger(query, [event_id, student_id, exam_type_id]);

        const [allMarks] = await connection.query(query, [event_id, student_id, exam_type_id]);

        // Calculate totals
        let oldPassTotal = 0;
        let newPassTotal = 0;
        let visheshamTotal = 0;

        allMarks.forEach(mark => {
            oldPassTotal += mark.old_pass || 0;
            newPassTotal += mark.new_pass || 0;
            visheshamTotal += mark.vishesham || 0;
        });

        // Update or create khanda record (default day to 1)
        const existingQuery = `
            SELECT id FROM khanda 
            WHERE event_id = ? AND student_id = ? AND exam_type_id = ? AND day = ?
        `;
        dbQueryLogger(existingQuery, [event_id, student_id, exam_type_id, 1]);

        const [existingKhanda] = await connection.query(existingQuery, [event_id, student_id, exam_type_id, 1]);

        if (existingKhanda.length > 0) {
            const updateQuery = `
                UPDATE khanda 
                SET old_pass = ?, new_pass = ?, vishesham = ?
                WHERE id = ?
            `;
            dbQueryLogger(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);

            await connection.query(updateQuery, [oldPassTotal, newPassTotal, visheshamTotal, existingKhanda[0].id]);
        } else {
            const insertQuery = `
                INSERT INTO khanda 
                (event_id, student_id, exam_type_id, old_pass, new_pass, vishesham, day) 
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `;
            dbQueryLogger(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, 1]);

            await connection.query(insertQuery, [event_id, student_id, exam_type_id, oldPassTotal, newPassTotal, visheshamTotal, 1]);
        }

        return { oldPassTotal, newPassTotal, visheshamTotal };
    } catch (err) {
        errorLogger(err, 'recalculating khanda totals');
        throw err;
    }
}

//working
// Remuneration calculation function
// async function calculateRemuneration(connection, eventId = null) {
//     debugLog(`Starting remuneration calculation ${eventId ? `for event_id=${eventId}` : 'for all records'}`);
//     try {
//         // Verify table existence
//         const [tables] = await connection.query("SHOW TABLES LIKE 'student_remuneration'");
//         if (tables.length === 0) {
//             throw new Error('student_remuneration table does not exist');
//         }
//         // Fetch remuneration rates
//         const [remunerationRates] = await connection.query(
//             'SELECT type, number_of_pannas, amount FROM student_remuneration'
//         );
//         debugLog(`Fetched ${remunerationRates.length} remuneration rates`);
//         if (remunerationRates.length === 0) {
//             debugLog('No remuneration rates found in student_remuneration table');
//         }
//         // Fetch round-off base value
//         const [roundOffRate] = await connection.query(
//             'SELECT amount FROM student_remuneration WHERE type = ? AND number_of_pannas IS NULL',
//             ['total_roundoff']
//         );
//         const roundOffBase = roundOffRate.length > 0 ? roundOffRate[0].amount : 50; // Default to 50 if not found
//         debugLog(`Round-off base value: ${roundOffBase}`);
//         const padamExamTypeIds = [3, 11, 15, 20];
//         // Fetch combined khanda and patta records using UNION of LEFT and RIGHT JOIN
//         const query = `
//             SELECT
//                 COALESCE(k.event_id, p.event_id) AS event_id,
//                 COALESCE(k.student_id, p.student_id) AS student_id,
//                 COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
//                 k.old_pass,
//                 k.new_pass,
//                 k.vishesham,
//                 p.patta_amount
//             FROM (
//                 SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
//                 FROM khanda
//                 WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
//             ) k
//             LEFT JOIN (
//                 SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount
//                 FROM patta p
//                 JOIN exam_type et ON p.exam_type_id = et.exam_type_id
//                 ${eventId ? 'WHERE p.event_id = ?' : ''}
//             ) p
//             ON k.event_id = p.event_id
//             AND k.student_id = p.student_id
//             AND k.exam_type_id = p.exam_type_id
//             UNION
//             SELECT
//                 COALESCE(k.event_id, p.event_id) AS event_id,
//                 COALESCE(k.student_id, p.student_id) AS student_id,
//                 COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
//                 k.old_pass,
//                 k.new_pass,
//                 k.vishesham,
//                 p.patta_amount
//             FROM (
//                 SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
//                 FROM khanda
//                 WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
//             ) k
//             RIGHT JOIN (
//                 SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount
//                 FROM patta p
//                 JOIN exam_type et ON p.exam_type_id = et.exam_type_id
//                 ${eventId ? 'WHERE p.event_id = ?' : ''}
//             ) p
//             ON k.event_id = p.event_id
//             AND k.student_id = p.student_id
//             AND k.exam_type_id = p.exam_type_id
//             WHERE k.event_id IS NULL
//         `;
//         const queryParams = eventId ? [eventId, eventId, eventId, eventId] : [];
//         dbQueryLogger(query, queryParams);
//         const [records] = await connection.query(query, queryParams);
//         debugLog(`Found ${records.length} combined records`);
//         if (records.length === 0) {
//             debugLog('No records to process for remuneration');
//             return { updatedRows: 0 };
//         }
//         let updatedRows = 0;
//         // Group records by student_id and event_id
//         const groupedRecords = {};
//         for (const record of records) {
//             const { event_id, student_id, exam_type_id } = record;
//             const key = `${student_id}_${event_id}`;
//             groupedRecords[key] = groupedRecords[key] || {
//                 event_id,
//                 student_id,
//                 exam_types: []
//             };
//             groupedRecords[key].exam_types.push({
//                 exam_type_id,
//                 khanda: (record.old_pass !== null || record.new_pass !== null || record.vishesham !== null) ? {
//                     old_pass: record.old_pass,
//                     new_pass: record.new_pass,
//                     vishesham: record.vishesham
//                 } : null,
//                 patta: record.patta_amount !== null ? { patta_amount: record.patta_amount } : null
//             });
//         }
//         for (const key in groupedRecords) {
//             const { event_id, student_id, exam_types } = groupedRecords[key];
//             // Validate foreign key constraints for the student and event
//             const [eventExists] = await connection.query('SELECT 1 FROM events WHERE event_id = ?', [event_id]);
//             const [studentExists] = await connection.query('SELECT 1 FROM students WHERE vidhyarthi_sankhya = ?', [student_id]);
//             if (!eventExists.length || !studentExists.length) {
//                 debugError(`Skipping group due to invalid foreign key: event_id=${event_id}, student_id=${student_id}`);
//                 continue;
//             }
//             // Check for existing student_status record, only exclude closed records if no eventId is specified
//             const statusQuery = eventId
//                 ? 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
//                 'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
//                 'padam_visesham_amount, patta_amount, ta, miscellaneous FROM student_status ' +
//                 'WHERE event_id = ? AND student_id = ?'
//                 : 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
//                 'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
//                 'padam_visesham_amount, patta_amount, ta, miscellaneous FROM student_status ' +
//                 'WHERE event_id = ? AND student_id = ? AND (final_status IS NULL OR final_status != ?)';
//             const statusParams = eventId ? [event_id, student_id] : [event_id, student_id, 'Closed'];
//             dbQueryLogger(statusQuery, statusParams);
//             const [existingStatus] = await connection.query(statusQuery, statusParams);
//             if (existingStatus.length === 0) {
//                 debugError(`No student_status record found ${eventId ? '' : 'or record is closed '}for event_id=${event_id}, student_id=${student_id}. Skipping update.`);
//                 continue;
//             }
//             const currentStatus = existingStatus[0];
//             let oldCount = 0;
//             let newCount = 0;
//             let viseshamCount = 0;
//             let padamOldCount = 0;
//             let padamNewCount = 0;
//             let padamViseshamCount = 0;
//             let oldAmount = 0;
//             let newAmount = 0;
//             let viseshamAmount = 0;
//             let padamOldAmount = 0;
//             let padamNewAmount = 0;
//             let padamViseshamAmount = 0;
//             let finalPattaAmount = 0;
//             let ta = currentStatus.ta || 0;
//             let miscellaneous = currentStatus.miscellaneous || 0;
//             let isPattaFlag = 'No';
//             // Aggregate counts and amounts across all exam_type_id for this event
//             for (const exam of exam_types) {
//                 const { exam_type_id, khanda, patta } = exam;
//                 const isPadam = padamExamTypeIds.includes(parseInt(exam_type_id));
//                 if (khanda) {
//                     const { old_pass, new_pass, vishesham } = khanda;
//                     if (isPadam) {
//                         let examPadamOldCount = old_pass || 0;
//                         let examPadamNewCount = new_pass || 0;
//                         let examPadamViseshamCount = vishesham || 0;
//                         if (new_pass > 30) {
//                             examPadamOldCount += new_pass - 30;
//                             examPadamNewCount = 30;
//                         }
//                         padamOldCount += examPadamOldCount;
//                         padamNewCount += examPadamNewCount;
//                         padamViseshamCount += examPadamViseshamCount;
//                         padamOldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamOldCount)?.amount || 0;
//                         padamNewAmount += remunerationRates.find(rate => rate.type === 'padam' && rate.number_of_pannas === examPadamNewCount)?.amount || 0;
//                         padamViseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamViseshamCount)?.amount || 0;
//                     } else {
//                         let examOldCount = old_pass || 0;
//                         let examNewCount = new_pass || 0;
//                         let examViseshamCount = vishesham || 0;
//                         if (new_pass > 20) {
//                             examOldCount += new_pass - 20;
//                             examNewCount = 20;
//                         }
//                         oldCount += examOldCount;
//                         newCount += examNewCount;
//                         viseshamCount += examViseshamCount;
//                         oldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examOldCount)?.amount || 0;
//                         newAmount += remunerationRates.find(rate => rate.type === 'moolam' && rate.number_of_pannas === examNewCount)?.amount || 0;
//                         viseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examViseshamCount)?.amount || 0;
//                     }
//                     debugLog(`Khanda counts for student ${student_id}, event ${event_id}, exam_type ${exam_type_id} - ` +
//                         `Paata: ${oldCount}, Kotha: ${newCount}, Vishesham: ${viseshamCount}, ` +
//                         `Padam Paata: ${padamOldCount}, Padam Kotha: ${padamNewCount}, Padam Vishesham: ${padamViseshamCount}`);
//                     debugLog(`Khanda amounts - Paata: ${oldAmount}, Kotha: ${newAmount}, Vishesham: ${viseshamAmount}, ` +
//                         `Padam Paata: ${padamOldAmount}, Padam Kotha: ${padamNewAmount}, Padam Vishesham: ${padamViseshamAmount}`);
//                 }
//                 if (patta) {
//                     finalPattaAmount += patta.patta_amount || 0;
//                     isPattaFlag = 'Yes';
//                     debugLog(`Patta amount for student ${student_id}, event ${event_id}, exam_type ${exam_type_id}: ${patta.patta_amount}`);
//                 }
//             }
//             const totalBeforeRoundOff = oldAmount + newAmount + viseshamAmount + padamOldAmount + padamNewAmount + padamViseshamAmount + finalPattaAmount + ta + miscellaneous;
//             const finalAmount = Math.ceil(totalBeforeRoundOff / roundOffBase) * roundOffBase;
//             const roundOff = finalAmount - totalBeforeRoundOff;
//             debugLog(`Final total for student ${student_id}, event ${event_id}: ${totalBeforeRoundOff} (ta: ${ta}, miscellaneous: ${miscellaneous}), round_off: ${roundOff}, final_amount: ${finalAmount}`);
//             await connection.query(
//                 `
//                 UPDATE student_status 
//                 SET 
//                     old_count = ?, new_count = ?, visesham_count = ?, old_amount = ?, new_amount = ?, visesham_amount = ?,
//                     padam_old_count = ?, padam_new_count = ?, padam_visesham_count = ?,
//                     padam_old_amount = ?, padam_new_amount = ?, padam_visesham_amount = ?,
//                     total = ?, exam_status = ?, is_patta = ?, patta_amount = ?,
//                     attandance_status = ?, ta = ?, miscellaneous = ?, round_off = ?, final_amount = ?,
//                     final_status = ?, updated_at = CURRENT_TIMESTAMP
//                 WHERE id = ?
//                 `,
//                 [
//                     oldCount,
//                     newCount,
//                     viseshamCount,
//                     oldAmount,
//                     newAmount,
//                     viseshamAmount,
//                     padamOldCount,
//                     padamNewCount,
//                     padamViseshamCount,
//                     padamOldAmount,
//                     padamNewAmount,
//                     padamViseshamAmount,
//                     totalBeforeRoundOff,
//                     'Completed',
//                     isPattaFlag,
//                     finalPattaAmount,
//                     'Present',
//                     ta,
//                     miscellaneous,
//                     roundOff,
//                     finalAmount,
//                     'Closed',
//                     currentStatus.id
//                 ]
//             );
//             debugLog(`Updated student_status record for student ${student_id}, event ${event_id}`);
//             updatedRows++;
//             // Log the updated record
//             const [statusRecord] = await connection.query(
//                 `
//                 SELECT event_id, student_id, old_count, new_count, visesham_count,
//                         old_amount, new_amount, visesham_amount,
//                         padam_old_count, padam_new_count, padam_visesham_count,
//                         padam_old_amount, padam_new_amount, padam_visesham_amount,
//                         total, exam_status, is_patta, patta_amount, attandance_status, ta, miscellaneous,
//                         round_off, final_amount, final_status
//                  FROM student_status
//                  WHERE student_id = ? AND event_id = ?
//                 `,
//                 [student_id, event_id]
//             );
//             debugLog(`Student status for student_id=${student_id}, event_id=${event_id}:`,
//                 util.inspect(statusRecord, { depth: null, colors: true }));
//         }
//         return { updatedRows };
//     } catch (err) {
//         errorLogger(err, 'calculating remuneration');
//         throw err;
//     }
// }

// // Remuneration calculation function
// async function calculateRemuneration(connection, eventId = null) {
//     debugLog(`Starting remuneration calculation ${eventId ? `for event_id=${eventId}` : 'for all records'}`);
//     try {
//         // Verify table existence
//         const [tables] = await connection.query("SHOW TABLES LIKE 'student_remuneration'");
//         if (tables.length === 0) {
//             throw new Error('student_remuneration table does not exist');
//         }
//         // Fetch remuneration rates
//         const [remunerationRates] = await connection.query(
//             'SELECT type, number_of_pannas, amount FROM student_remuneration'
//         );
//         debugLog(`Fetched ${remunerationRates.length} remuneration rates`);
//         if (remunerationRates.length === 0) {
//             debugLog('No remuneration rates found in student_remuneration table');
//         }
//         // Fetch round-off base value
//         const [roundOffRate] = await connection.query(
//             'SELECT amount FROM student_remuneration WHERE type = ? AND number_of_pannas IS NULL',
//             ['total_roundoff']
//         );
//         const roundOffBase = roundOffRate.length > 0 ? roundOffRate[0].amount : 50; // Default to 50 if not found
//         debugLog(`Round-off base value: ${roundOffBase}`);
//         const padamExamTypeIds = [3, 11, 15, 20];
//         // Fetch combined khanda and patta records using UNION of LEFT and RIGHT JOIN
//         const query = `
//             SELECT
//                 COALESCE(k.event_id, p.event_id) AS event_id,
//                 COALESCE(k.student_id, p.student_id) AS student_id,
//                 COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
//                 k.old_pass,
//                 k.new_pass,
//                 k.vishesham,
//                 p.patta_amount
//             FROM (
//                 SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
//                 FROM khanda
//                 WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
//             ) k
//             LEFT JOIN (
//                 SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount
//                 FROM patta p
//                 JOIN exam_type et ON p.exam_type_id = et.exam_type_id
//                 ${eventId ? 'WHERE p.event_id = ?' : ''}
//             ) p
//             ON k.event_id = p.event_id
//             AND k.student_id = p.student_id
//             AND k.exam_type_id = p.exam_type_id
//             UNION
//             SELECT
//                 COALESCE(k.event_id, p.event_id) AS event_id,
//                 COALESCE(k.student_id, p.student_id) AS student_id,
//                 COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
//                 k.old_pass,
//                 k.new_pass,
//                 k.vishesham,
//                 p.patta_amount
//             FROM (
//                 SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
//                 FROM khanda
//                 WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
//             ) k
//             RIGHT JOIN (
//                 SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount
//                 FROM patta p
//                 JOIN exam_type et ON p.exam_type_id = et.exam_type_id
//                 ${eventId ? 'WHERE p.event_id = ?' : ''}
//             ) p
//             ON k.event_id = p.event_id
//             AND k.student_id = p.student_id
//             AND k.exam_type_id = p.exam_type_id
//             WHERE k.event_id IS NULL
//         `;
//         const queryParams = eventId ? [eventId, eventId, eventId, eventId] : [];
//         dbQueryLogger(query, queryParams);
//         const [records] = await connection.query(query, queryParams);
//         debugLog(`Found ${records.length} combined records`);
//         if (records.length === 0) {
//             debugLog('No records to process for remuneration');
//             return { updatedRows: 0 };
//         }
//         let updatedRows = 0;
//         // Group records by student_id and event_id
//         const groupedRecords = {};
//         for (const record of records) {
//             const { event_id, student_id, exam_type_id } = record;
//             const key = `${student_id}_${event_id}`;
//             groupedRecords[key] = groupedRecords[key] || {
//                 event_id,
//                 student_id,
//                 exam_types: []
//             };
//             groupedRecords[key].exam_types.push({
//                 exam_type_id,
//                 khanda: (record.old_pass !== null || record.new_pass !== null || record.vishesham !== null) ? {
//                     old_pass: record.old_pass,
//                     new_pass: record.new_pass,
//                     vishesham: record.vishesham
//                 } : null,
//                 patta: record.patta_amount !== null ? { patta_amount: record.patta_amount } : null
//             });
//         }
//         for (const key in groupedRecords) {
//             const { event_id, student_id, exam_types } = groupedRecords[key];
//             // Validate foreign key constraints for the student and event
//             const [eventExists] = await connection.query('SELECT 1 FROM events WHERE event_id = ?', [event_id]);
//             const [studentExists] = await connection.query('SELECT 1 FROM students WHERE vidhyarthi_sankhya = ?', [student_id]);
//             if (!eventExists.length || !studentExists.length) {
//                 debugError(`Skipping group due to invalid foreign key: event_id=${event_id}, student_id=${student_id}`);
//                 continue;
//             }
//             // Check for existing student_status record, only exclude closed records if no eventId is specified
//             const statusQuery = eventId
//                 ? 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
//                 'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
//                 'padam_visesham_amount, patta_amount, ta, miscellaneous FROM student_status ' +
//                 'WHERE event_id = ? AND student_id = ?'
//                 : 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
//                 'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
//                 'padam_visesham_amount, patta_amount, ta, miscellaneous FROM student_status ' +
//                 'WHERE event_id = ? AND student_id = ? AND (final_status IS NULL OR final_status != ?)';
//             const statusParams = eventId ? [event_id, student_id] : [event_id, student_id, 'Closed'];
//             dbQueryLogger(statusQuery, statusParams);
//             const [existingStatus] = await connection.query(statusQuery, statusParams);
//             if (existingStatus.length === 0) {
//                 debugError(`No student_status record found ${eventId ? '' : 'or record is closed '}for event_id=${event_id}, student_id=${student_id}. Skipping update.`);
//                 continue;
//             }
//             const currentStatus = existingStatus[0];
//             let oldCount = 0;
//             let newCount = 0;
//             let viseshamCount = 0;
//             let padamOldCount = 0;
//             let padamNewCount = 0;
//             let padamViseshamCount = 0;
//             let oldAmount = 0;
//             let newAmount = 0;
//             let viseshamAmount = 0;
//             let padamOldAmount = 0;
//             let padamNewAmount = 0;
//             let padamViseshamAmount = 0;
//             let finalPattaAmount = 0;
//             let ta = currentStatus.ta || 0;
//             let miscellaneous = currentStatus.miscellaneous || 0;
//             let isPattaFlag = 'No';
//             // Aggregate counts and amounts across all exam_type_id for this event
//             for (const exam of exam_types) {
//                 const { exam_type_id, khanda, patta } = exam;
//                 const isPadam = padamExamTypeIds.includes(parseInt(exam_type_id));
//                 if (khanda) {
//                     const { old_pass, new_pass, vishesham } = khanda;
//                     if (isPadam) {
//                         let examPadamOldCount = old_pass || 0;
//                         let examPadamNewCount = new_pass || 0;
//                         let examPadamViseshamCount = vishesham || 0;
//                         if (new_pass > 30) {
//                             examPadamOldCount += new_pass - 30;
//                             examPadamNewCount = 30;
//                         }
//                         padamOldCount += examPadamOldCount;
//                         padamNewCount += examPadamNewCount;
//                         padamViseshamCount += examPadamViseshamCount;
//                         padamOldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamOldCount)?.amount || 0;
//                         padamNewAmount += remunerationRates.find(rate => rate.type === 'padam' && rate.number_of_pannas === examPadamNewCount)?.amount || 0;
//                         padamViseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamViseshamCount)?.amount || 0;
//                     } else {
//                         let examOldCount = old_pass || 0;
//                         let examNewCount = new_pass || 0;
//                         let examViseshamCount = vishesham || 0;
//                         if (new_pass > 20) {
//                             examOldCount += new_pass - 20;
//                             examNewCount = 20;
//                         }
//                         oldCount += examOldCount;
//                         newCount += examNewCount;
//                         viseshamCount += examViseshamCount;
//                         oldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examOldCount)?.amount || 0;
//                         newAmount += remunerationRates.find(rate => rate.type === 'moolam' && rate.number_of_pannas === examNewCount)?.amount || 0;
//                         viseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examViseshamCount)?.amount || 0;
//                     }
//                     debugLog(`Khanda counts for student ${student_id}, event ${event_id}, exam_type ${exam_type_id} - ` +
//                         `Paata: ${oldCount}, Kotha: ${newCount}, Vishesham: ${viseshamCount}, ` +
//                         `Padam Paata: ${padamOldCount}, Padam Kotha: ${padamNewCount}, Padam Vishesham: ${padamViseshamCount}`);
//                     debugLog(`Khanda amounts - Paata: ${oldAmount}, Kotha: ${newAmount}, Vishesham: ${viseshamAmount}, ` +
//                         `Padam Paata: ${padamOldAmount}, Padam Kotha: ${padamNewAmount}, Padam Vishesham: ${padamViseshamAmount}`);
//                 }
//                 if (patta) {
//                     finalPattaAmount += patta.patta_amount || 0;
//                     isPattaFlag = 'Yes';
//                     debugLog(`Patta amount for student ${student_id}, event ${event_id}, exam_type ${exam_type_id}: ${patta.patta_amount}`);
//                 }
//             }
//             const totalBeforeRoundOff = oldAmount + newAmount + viseshamAmount + padamOldAmount + padamNewAmount + padamViseshamAmount + finalPattaAmount + ta + miscellaneous;
//             const finalAmount = Math.ceil(totalBeforeRoundOff / roundOffBase) * roundOffBase;
//             const roundOff = finalAmount - totalBeforeRoundOff;
//             debugLog(`Final total for student ${student_id}, event ${event_id}: ${totalBeforeRoundOff} (ta: ${ta}, miscellaneous: ${miscellaneous}), round_off: ${roundOff}, final_amount: ${finalAmount}`);
//             await connection.query(
//                 `
//                 UPDATE student_status 
//                 SET 
//                     old_count = ?, new_count = ?, visesham_count = ?, old_amount = ?, new_amount = ?, visesham_amount = ?,
//                     padam_old_count = ?, padam_new_count = ?, padam_visesham_count = ?,
//                     padam_old_amount = ?, padam_new_amount = ?, padam_visesham_amount = ?,
//                     total = ?, exam_status = ?, is_patta = ?, patta_amount = ?,
//                     attandance_status = ?, ta = ?, miscellaneous = ?, round_off = ?, final_amount = ?,
//                     final_status = ?, updated_at = CURRENT_TIMESTAMP
//                 WHERE id = ?
//                 `,
//                 [
//                     oldCount,
//                     newCount,
//                     viseshamCount,
//                     oldAmount,
//                     newAmount,
//                     viseshamAmount,
//                     padamOldCount,
//                     padamNewCount,
//                     padamViseshamCount,
//                     padamOldAmount,
//                     padamNewAmount,
//                     padamViseshamAmount,
//                     totalBeforeRoundOff,
//                     'Completed',
//                     isPattaFlag,
//                     finalPattaAmount,
//                     'Present',
//                     ta,
//                     miscellaneous,
//                     roundOff,
//                     finalAmount,
//                     'Closed',
//                     currentStatus.id
//                 ]
//             );
//             debugLog(`Updated student_status record for student ${student_id}, event ${event_id}`);
//             updatedRows++;
//             // Log the updated record
//             const [statusRecord] = await connection.query(
//                 `
//                 SELECT event_id, student_id, old_count, new_count, visesham_count,
//                         old_amount, new_amount, visesham_amount,
//                         padam_old_count, padam_new_count, padam_visesham_count,
//                         padam_old_amount, padam_new_amount, padam_visesham_amount,
//                         total, exam_status, is_patta, patta_amount, attandance_status, ta, miscellaneous,
//                         round_off, final_amount, final_status
//                  FROM student_status
//                  WHERE student_id = ? AND event_id = ?
//                 `,
//                 [student_id, event_id]
//             );
//             debugLog(`Student status for student_id=${student_id}, event_id=${event_id}:`,
//                 util.inspect(statusRecord, { depth: null, colors: true }));
//         }
//         return { updatedRows };
//     } catch (err) {
//         errorLogger(err, 'calculating remuneration');
//         throw err;
//     }
// }

// // Calculate remuneration endpoint
// app.post('/api/calculate_remuneration', async (req, res, next) => {
//     const { event_id } = req.body;
//     log(LOG_LEVELS.INFO, `Received remuneration calculation request ${event_id ? `for event_id=${event_id}` : 'for all records'}`);
//     let connection;
//     try {
//         connection = await db.getConnection();
//         log(LOG_LEVELS.INFO, 'Database connection established');
//         await connection.beginTransaction();
//         log(LOG_LEVELS.INFO, 'Transaction started');
//         const { updatedRows } = await calculateRemuneration(connection, event_id);
//         await connection.commit();
//         log(LOG_LEVELS.INFO, 'Transaction committed');
//         log(LOG_LEVELS.INFO, `Processed remuneration: ${updatedRows} updated`);
//         res.json({
//             success: true,
//             message: `Successfully processed remuneration: ${updatedRows} updated`,
//             updatedRows
//         });
//     } catch (err) {
//         errorLogger(err, 'calculate_remuneration endpoint');
//         if (connection) {
//             await connection.rollback();
//             log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
//         }
//         res.status(500).json({
//             error: 'Failed to calculate remuneration',
//             details: process.env.NODE_ENV === 'development' ? err.message : undefined
//         });
//     } finally {
//         if (connection) {
//             connection.release();
//             log(LOG_LEVELS.INFO, 'Database connection released');
//         }
//     }
// });


// // Calculate remuneration endpoint
// app.post('/api/calculate_remuneration', async (req, res, next) => {
//     const { event_id } = req.body;
//     log(LOG_LEVELS.INFO, `Received remuneration calculation request ${event_id ? `for event_id=${event_id}` : 'for all records'}`);
//     let connection;
//     try {
//         connection = await db.getConnection();
//         log(LOG_LEVELS.INFO, 'Database connection established');
//         await connection.beginTransaction();
//         log(LOG_LEVELS.INFO, 'Transaction started');
//         const { updatedRows } = await calculateRemuneration(connection, event_id);
//         await connection.commit();
//         log(LOG_LEVELS.INFO, 'Transaction committed');
//         log(LOG_LEVELS.INFO, `Processed remuneration: ${updatedRows} updated`);
//         res.json({
//             success: true,
//             message: `Successfully processed remuneration: ${updatedRows} updated`,
//             updatedRows
//         });
//     } catch (err) {
//         errorLogger(err, 'calculate_remuneration endpoint');
//         if (connection) {
//             await connection.rollback();
//             log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
//         }
//         res.status(500).json({
//             error: 'Failed to calculate remuneration',
//             details: process.env.NODE_ENV === 'development' ? err.message : undefined
//         });
//     } finally {
//         if (connection) {
//             connection.release();
//             log(LOG_LEVELS.INFO, 'Database connection released');
//         }
//     }
// });




//working fine
// Remuneration calculation function
async function calculateRemuneration(connection, eventId = null) {
    debugLog(`Starting remuneration calculation ${eventId ? `for event_id=${eventId}` : 'for all records'}`);
    try {
        // Verify table existence
        const [tables] = await connection.query("SHOW TABLES LIKE 'student_remuneration'");
        if (tables.length === 0) {
            throw new Error('student_remuneration table does not exist');
        }
        // Fetch remuneration rates
        const [remunerationRates] = await connection.query(
            'SELECT type, number_of_pannas, amount FROM student_remuneration'
        );
        debugLog(`Fetched ${remunerationRates.length} remuneration rates`);
        if (remunerationRates.length === 0) {
            debugLog('No remuneration rates found in student_remuneration table');
        }
        // Fetch round-off base value
        const [roundOffRate] = await connection.query(
            'SELECT amount FROM student_remuneration WHERE type = ? AND number_of_pannas IS NULL',
            ['total_roundoff']
        );
        const roundOffBase = roundOffRate.length > 0 ? roundOffRate[0].amount : 50; // Default to 50 if not found
        debugLog(`Round-off base value: ${roundOffBase}`);
        const padamExamTypeIds = [3, 11, 15, 20];
        // Fetch combined khanda and patta records using UNION of LEFT and RIGHT JOIN
        const query = `
            SELECT
                COALESCE(k.event_id, p.event_id) AS event_id,
                COALESCE(k.student_id, p.student_id) AS student_id,
                COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
                k.old_pass,
                k.new_pass,
                k.vishesham,
                p.patta_amount,
                p.SreniName
            FROM (
                SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
                FROM khanda
                WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
            ) k
            LEFT JOIN (
                SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount, p.SreniName
                FROM patta p
                JOIN exam_type et ON p.exam_type_id = et.exam_type_id
                ${eventId ? 'WHERE p.event_id = ?' : ''}
            ) p
            ON k.event_id = p.event_id
            AND k.student_id = p.student_id
            AND k.exam_type_id = p.exam_type_id
            UNION
            SELECT
                COALESCE(k.event_id, p.event_id) AS event_id,
                COALESCE(k.student_id, p.student_id) AS student_id,
                COALESCE(k.exam_type_id, p.exam_type_id) AS exam_type_id,
                k.old_pass,
                k.new_pass,
                k.vishesham,
                p.patta_amount,
                p.SreniName
            FROM (
                SELECT event_id, student_id, exam_type_id, old_pass, new_pass, vishesham
                FROM khanda
                WHERE mark_type = 'khanda' ${eventId ? 'AND event_id = ?' : ''}
            ) k
            RIGHT JOIN (
                SELECT p.event_id, p.student_id, p.exam_type_id, et.patta_amount, p.SreniName
                FROM patta p
                JOIN exam_type et ON p.exam_type_id = et.exam_type_id
                ${eventId ? 'WHERE p.event_id = ?' : ''}
            ) p
            ON k.event_id = p.event_id
            AND k.student_id = p.student_id
            AND k.exam_type_id = p.exam_type_id
            WHERE k.event_id IS NULL
        `;
        const queryParams = eventId ? [eventId, eventId, eventId, eventId] : [];
        dbQueryLogger(query, queryParams);
        const [records] = await connection.query(query, queryParams);
        debugLog(`Found ${records.length} combined records`);
        if (records.length === 0) {
            debugLog('No records to process for remuneration');
            return { updatedRows: 0 };
        }
        let updatedRows = 0;
        // Group records by student_id and event_id
        const groupedRecords = {};
        for (const record of records) {
            const { event_id, student_id, exam_type_id, SreniName } = record;
            const key = `${student_id}_${event_id}`;
            groupedRecords[key] = groupedRecords[key] || {
                event_id,
                student_id,
                exam_types: []
            };
            groupedRecords[key].exam_types.push({
                exam_type_id,
                khanda: (record.old_pass !== null || record.new_pass !== null || record.vishesham !== null) ? {
                    old_pass: record.old_pass,
                    new_pass: record.new_pass,
                    vishesham: record.vishesham
                } : null,
                patta: record.patta_amount !== null ? { patta_amount: record.patta_amount, SreniName } : null
            });
        }
        for (const key in groupedRecords) {
            const { event_id, student_id, exam_types } = groupedRecords[key];
            // Validate foreign key constraints for the student and event
            const [eventExists] = await connection.query('SELECT 1 FROM events WHERE event_id = ?', [event_id]);
            const [studentExists] = await connection.query('SELECT 1 FROM students WHERE vidhyarthi_sankhya = ?', [student_id]);
            if (!eventExists.length || !studentExists.length) {
                debugError(`Skipping group due to invalid foreign key: event_id=${event_id}, student_id=${student_id}`);
                continue;
            }
            // Check for existing student_status record, only exclude closed records if no eventId is specified
            const statusQuery = eventId
                ? 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
                'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
                'padam_visesham_amount, patta_amount, patta_visesham, ta, miscellaneous FROM student_status ' +
                'WHERE event_id = ? AND student_id = ?'
                : 'SELECT id, old_count, new_count, visesham_count, old_amount, new_amount, visesham_amount, ' +
                'padam_old_count, padam_new_count, padam_visesham_count, padam_old_amount, padam_new_amount, ' +
                'padam_visesham_amount, patta_amount, patta_visesham, ta, miscellaneous FROM student_status ' +
                'WHERE event_id = ? AND student_id = ? AND (final_status IS NULL OR final_status != ?)';
            const statusParams = eventId ? [event_id, student_id] : [event_id, student_id, 'Closed'];
            dbQueryLogger(statusQuery, statusParams);
            const [existingStatus] = await connection.query(statusQuery, statusParams);
            if (existingStatus.length === 0) {
                debugError(`No student_status record found ${eventId ? '' : 'or record is closed '}for event_id=${event_id}, student_id=${student_id}. Skipping update.`);
                continue;
            }
            const currentStatus = existingStatus[0];
            let oldCount = 0;
            let newCount = 0;
            let viseshamCount = 0;
            let padamOldCount = 0;
            let padamNewCount = 0;
            let padamViseshamCount = 0;
            let oldAmount = 0;
            let newAmount = 0;
            let viseshamAmount = 0;
            let padamOldAmount = 0;
            let padamNewAmount = 0;
            let padamViseshamAmount = 0;
            let finalPattaAmount = 0;
            let pattaVisesham = 0;
            let ta = currentStatus.ta || 0;
            let miscellaneous = currentStatus.miscellaneous || 0;
            let isPattaFlag = 'No';
            // Aggregate counts and amounts across all exam_type_id for this event
            for (const exam of exam_types) {
                const { exam_type_id, khanda, patta } = exam;
                const isPadam = padamExamTypeIds.includes(parseInt(exam_type_id));
                if (khanda) {
                    const { old_pass, new_pass, vishesham } = khanda;
                    if (isPadam) {
                        let examPadamOldCount = old_pass || 0;
                        let examPadamNewCount = new_pass || 0;
                        let examPadamViseshamCount = vishesham || 0;
                        if (new_pass > 30) {
                            examPadamOldCount += new_pass - 30;
                            examPadamNewCount = 30;
                        }
                        padamOldCount += examPadamOldCount;
                        padamNewCount += examPadamNewCount;
                        padamViseshamCount += examPadamViseshamCount;
                        padamOldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamOldCount)?.amount || 0;
                        padamNewAmount += remunerationRates.find(rate => rate.type === 'padam' && rate.number_of_pannas === examPadamNewCount)?.amount || 0;
                        padamViseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examPadamViseshamCount)?.amount || 0;
                    } else {
                        let examOldCount = old_pass || 0;
                        let examNewCount = new_pass || 0;
                        let examViseshamCount = vishesham || 0;
                        if (new_pass > 20) {
                            examOldCount += new_pass - 20;
                            examNewCount = 20;
                        }
                        oldCount += examOldCount;
                        newCount += examNewCount;
                        viseshamCount += examViseshamCount;
                        oldAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examOldCount)?.amount || 0;
                        newAmount += remunerationRates.find(rate => rate.type === 'moolam' && rate.number_of_pannas === examNewCount)?.amount || 0;
                        viseshamAmount += remunerationRates.find(rate => rate.type === 'paata' && rate.number_of_pannas === examViseshamCount)?.amount || 0;
                    }
                    debugLog(`Khanda counts for student ${student_id}, event ${event_id}, exam_type ${exam_type_id} - ` +
                        `Paata: ${oldCount}, Kotha: ${newCount}, Vishesham: ${viseshamCount}, ` +
                        `Padam Paata: ${padamOldCount}, Padam Kotha: ${padamNewCount}, Padam Vishesham: ${padamViseshamCount}`);
                    debugLog(`Khanda amounts - Paata: ${oldAmount}, Kotha: ${newAmount}, Vishesham: ${viseshamAmount}, ` +
                        `Padam Paata: ${padamOldAmount}, Padam Kotha: ${padamNewAmount}, Padam Vishesham: ${padamViseshamAmount}`);
                }
                if (patta) {
                    const { patta_amount, SreniName } = patta;
                    // Fetch uttamam_amount for this exam_type_id
                    const examTypeQuery = `
                        SELECT uttamam_amount
                        FROM exam_type
                        WHERE exam_type_id = ?
                    `;
                    dbQueryLogger(examTypeQuery, [exam_type_id]);
                    const [examTypeRecords] = await connection.query(examTypeQuery, [exam_type_id]);
                    let uttamamAmount = 0;
                    if (examTypeRecords.length > 0 && SreniName === 'Uttama') {
                        uttamamAmount = examTypeRecords[0].uttamam_amount || 0;
                    }
                    finalPattaAmount += patta_amount || 0;
                    pattaVisesham += uttamamAmount;
                    isPattaFlag = 'Yes';
                    debugLog(`Patta for student ${student_id}, event ${event_id}, exam_type ${exam_type_id}: ` +
                        `patta_amount=${patta_amount}, patta_visesham=${uttamamAmount}, SreniName=${SreniName}`);
                }
            }
            // If no patta record, check for category_id 7 or 8 for miscellaneous
            if (isPattaFlag === 'No') {
                const [studentCategory] = await connection.query(
                    'SELECT category_id FROM students WHERE vidhyarthi_sankhya = ?',
                    [student_id]
                );
                if (studentCategory.length > 0 && [3, 4].includes(studentCategory[0].category_id)) {
                    miscellaneous = 500.00; // From student_category table
                    debugLog(`No patta for student ${student_id}, event ${event_id}, category_id=${studentCategory[0].category_id}, miscellaneous=${miscellaneous}`);
                }
            }
            const totalBeforeRoundOff = oldAmount + newAmount + viseshamAmount + padamOldAmount + padamNewAmount +
                padamViseshamAmount + finalPattaAmount + pattaVisesham + ta + miscellaneous;
            const finalAmount = Math.ceil(totalBeforeRoundOff / roundOffBase) * roundOffBase;
            const roundOff = finalAmount - totalBeforeRoundOff;
            debugLog(`Final total for student ${student_id}, event ${event_id}: ${totalBeforeRoundOff} ` +
                `(ta: ${ta}, miscellaneous: ${miscellaneous}, patta_amount: ${finalPattaAmount}, patta_visesham: ${pattaVisesham}), ` +
                `round_off: ${roundOff}, final_amount: ${finalAmount}`);
            await connection.query(
                `
                UPDATE student_status 
                SET 
                    old_count = ?, new_count = ?, visesham_count = ?, old_amount = ?, new_amount = ?, visesham_amount = ?,
                    padam_old_count = ?, padam_new_count = ?, padam_visesham_count = ?,
                    padam_old_amount = ?, padam_new_amount = ?, padam_visesham_amount = ?,
                    total = ?, exam_status = ?, is_patta = ?, patta_amount = ?, patta_visesham = ?,
                    attandance_status = ?, ta = ?, miscellaneous = ?, round_off = ?, final_amount = ?,
                    final_status = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                `,
                [
                    oldCount,
                    newCount,
                    viseshamCount,
                    oldAmount,
                    newAmount,
                    viseshamAmount,
                    padamOldCount,
                    padamNewCount,
                    padamViseshamCount,
                    padamOldAmount,
                    padamNewAmount,
                    padamViseshamAmount,
                    totalBeforeRoundOff,
                    'Completed',
                    isPattaFlag,
                    finalPattaAmount,
                    pattaVisesham,
                    'Present',
                    ta,
                    miscellaneous,
                    roundOff,
                    finalAmount,
                    'Closed',
                    currentStatus.id
                ]
            );
            debugLog(`Updated student_status record for student ${student_id}, event ${event_id}`);
            updatedRows++;
            // Log the updated record
            const [statusRecord] = await connection.query(
                `
                SELECT event_id, student_id, old_count, new_count, visesham_count,
                        old_amount, new_amount, visesham_amount,
                        padam_old_count, padam_new_count, padam_visesham_count,
                        padam_old_amount, padam_new_amount, padam_visesham_amount,
                        total, exam_status, is_patta, patta_amount, patta_visesham, attandance_status, ta, miscellaneous,
                        round_off, final_amount, final_status
                 FROM student_status
                 WHERE student_id = ? AND event_id = ?
                `,
                [student_id, event_id]
            );
            debugLog(`Student status for student_id=${student_id}, event_id=${event_id}:`,
                util.inspect(statusRecord, { depth: null, colors: true }));
        }
        return { updatedRows };
    } catch (err) {
        errorLogger(err, 'calculating remuneration');
        throw err;
    }
}

// Calculate remuneration endpoint
app.post('/api/calculate_remuneration', async (req, res, next) => {
    const { event_id } = req.body;
    log(LOG_LEVELS.INFO, `Received remuneration calculation request ${event_id ? `for event_id=${event_id}` : 'for all records'}`);
    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');
        const { updatedRows } = await calculateRemuneration(connection, event_id);
        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Processed remuneration: ${updatedRows} updated`);
        res.json({
            success: true,
            message: `Successfully processed remuneration: ${updatedRows} updated`,
            updatedRows
        });
    } catch (err) {
        errorLogger(err, 'calculate_remuneration endpoint');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }
        res.status(500).json({
            error: 'Failed to calculate remuneration',
            details: process.env.NODE_ENV === 'development' ? err.message : undefined
        });
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});



app.post('/api/calculate_others', async (req, res, next) => {
    const { event_id } = req.body;
    log(LOG_LEVELS.INFO, `Received others calculation request ${event_id ? `for event_id=${event_id}` : 'for all records'}`);
    let connection;
    try {
        connection = await db.getConnection();
        log(LOG_LEVELS.INFO, 'Database connection established');
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, 'Transaction started');

        // Fetch student_status records
        const studentStatusQuery = `
            SELECT ss.id, ss.event_id, ss.student_id, s.category_id
            FROM student_status ss
            JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            ${event_id ? 'WHERE ss.event_id = ?' : ''}
        `;
        const statusParams = event_id ? [event_id] : [];
        dbQueryLogger(studentStatusQuery, statusParams);
        const [studentStatuses] = await connection.query(studentStatusQuery, statusParams);
        debugLog(`Found ${studentStatuses.length} student_status records`);

        if (studentStatuses.length === 0) {
            debugLog('No student_status records found for calculation');
            await connection.commit();
            return res.json({
                success: true,
                message: 'No records to process for others calculation',
                updatedRows: 0
            });
        }

        let updatedRows = 0;

        for (const status of studentStatuses) {
            const { id, event_id, student_id, category_id } = status;

            // Check for patta record
            const pattaQuery = `
                SELECT p.exam_type_id, p.SreniName
                FROM patta p
                WHERE p.event_id = ? AND p.student_id = ?
            `;
            dbQueryLogger(pattaQuery, [event_id, student_id]);
            const [pattaRecords] = await connection.query(pattaQuery, [event_id, student_id]);

            let miscellaneous = 0;
            let patta_amount = 0;
            let patta_visesham = 0; // this will now store only uttamam_amount

            if (pattaRecords.length > 0) {
                // Student has a patta record
                const { exam_type_id, SreniName } = pattaRecords[0];

                // Fetch patta_amount and uttamam_amount from exam_type
                const examTypeQuery = `
                    SELECT patta_amount, uttamam_amount
                    FROM exam_type
                    WHERE exam_type_id = ?
                `;
                dbQueryLogger(examTypeQuery, [exam_type_id]);
                const [examTypeRecords] = await connection.query(examTypeQuery, [exam_type_id]);

                if (examTypeRecords.length > 0) {
                    patta_amount = examTypeRecords[0].patta_amount || 0;

                    // ✅ Only uttamam_amount stored in patta_visesham
                    if (SreniName === 'Uttama') {
                        patta_visesham = examTypeRecords[0].uttamam_amount || 0;
                    }
                }
                debugLog(`Student ${student_id}, event ${event_id}: Patta found, patta_amount=${patta_amount}, patta_visesham=${patta_visesham}`);
            } else if ([3, 4].includes(category_id)) {
                // No patta record, check for category_id 7 or 8
                miscellaneous = 500.00; // From student_category table
                debugLog(`Student ${student_id}, event ${event_id}: No patta, category_id=${category_id}, miscellaneous=${miscellaneous}`);
            }

            // Update student_status
            const updateQuery = `
                UPDATE student_status
                SET miscellaneous = ?, patta_amount = ?, patta_visesham = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `;
            dbQueryLogger(updateQuery, [miscellaneous, patta_amount, patta_visesham, id]);
            const [updateResult] = await connection.query(updateQuery, [miscellaneous, patta_amount, patta_visesham, id]);

            if (updateResult.affectedRows > 0) {
                updatedRows++;
                debugLog(`Updated student_status for student ${student_id}, event ${event_id}: miscellaneous=${miscellaneous}, patta_amount=${patta_amount}, patta_visesham=${patta_visesham}`);
            }
        }

        await connection.commit();
        log(LOG_LEVELS.INFO, 'Transaction committed');
        log(LOG_LEVELS.INFO, `Processed others calculation: ${updatedRows} updated`);
        res.json({
            success: true,
            message: `Successfully processed others calculation: ${updatedRows} updated`,
            updatedRows
        });
    } catch (err) {
        errorLogger(err, 'calculate_others endpoint');
        if (connection) {
            await connection.rollback();
            log(LOG_LEVELS.INFO, 'Transaction rolled back due to error');
        }
        res.status(500).json({
            error: 'Failed to calculate others amounts',
            details: process.env.NODE_ENV === 'development' ? err.message : undefined
        });
    } finally {
        if (connection) {
            connection.release();
            log(LOG_LEVELS.INFO, 'Database connection released');
        }
    }
});

// app.get('/api/events', async (req, res) => {
//     let connection;
//     try {
//         connection = await db.getConnection();
//         const query = 'SELECT event_id, location, year FROM events';
//         dbQueryLogger(query);   // log the SQL being run

//         const [events] = await connection.query(query);
//         log(LOG_LEVELS.INFO, `Fetched events, count: ${events.length}`);

//         const formattedEvents = events.map(event => ({
//             id: event.event_id,
//             name: `${event.year} - ${event.location}`
//         }));

//         res.json(formattedEvents);
//     } catch (err) {
//         errorLogger(err, 'fetching events');
//         res.status(500).json({ error: 'Failed to fetch events', details: err.message });
//     } finally {
//         if (connection) connection.release();
//     }
// });

app.get('/api/events', async (req, res) => {
    let connection;
    try {
        connection = await db.getConnection();
        const query = 'SELECT event_id, location, year FROM events';
        dbQueryLogger(query);   // log the SQL being run

        const [events] = await connection.query(query);
        log(LOG_LEVELS.INFO, `Fetched events, count: ${events.length}`);

        const formattedEvents = events.map(event => ({
            id: event.event_id,
            name: `${event.year} - ${event.location}`
        }));

        res.json(formattedEvents);
    } catch (err) {
        errorLogger(err, 'fetching events');
        res.status(500).json({ error: 'Failed to fetch events', details: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// app.get('/api/ta/fetch', async (req, res) => {
//     const { event_id } = req.query;
//     let connection;
//     try {
//         connection = await db.getConnection();
//         if (!event_id || isNaN(event_id)) {
//             throw new Error('Invalid or missing event_id');
//         }

//         const query = `
//             SELECT id, event_id, pathashala_id, student_id, ta_amount, status, updated_at, event_location 
//             FROM pathashala_ta 
//             WHERE event_id = ?
//         `;
//         dbQueryLogger(query, [event_id]);   // log query with params

//         const [records] = await connection.query(query, [event_id]);
//         log(LOG_LEVELS.INFO, `Fetched TA records for event_id: ${event_id}, count: ${records.length}`);

//         res.json(records);
//     } catch (err) {
//         errorLogger(err, 'fetching TA records');
//         res.status(500).json({ error: 'Failed to fetch TA records', details: err.message });
//     } finally {
//         if (connection) connection.release();
//     }
// });

app.get('/api/ta/fetch', async (req, res) => {
    const { event_id } = req.query;
    let connection;
    try {
        connection = await db.getConnection();
        if (!event_id || isNaN(event_id)) {
            throw new Error('Invalid or missing event_id');
        }

        // Existing TA Amounts (Pathashalas with non-null and non-zero TA)
        const taQuery = `
            SELECT DISTINCT pt.pathashala_id, p.PathashalaName AS pathashala_name, pt.ta_amount, pt.status, pt.id, pt.event_location, pt.updated_at
            FROM pathashala_ta pt
            INNER JOIN pathashala p ON pt.pathashala_id = p.ID
            WHERE pt.event_id = ? AND pt.ta_amount IS NOT NULL AND pt.ta_amount > 0
            ORDER BY pt.pathashala_id
        `;
        const [taRecords] = await connection.query(taQuery, [event_id]);

        // All Pathashalas (only with null or 0 TA)
        const allPathashalaQuery = `
            SELECT DISTINCT p.ID AS pathashala_id, p.PathashalaName AS pathashala_name, pt.ta_amount, pt.status, pt.id, pt.event_location, pt.updated_at
            FROM student_status ss
            INNER JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            INNER JOIN pathashala p ON s.pathasala_id = p.ID
            LEFT JOIN pathashala_ta pt ON p.ID = pt.pathashala_id AND pt.event_id = ss.event_id
            WHERE ss.event_id = ? AND (pt.ta_amount IS NULL OR pt.ta_amount = 0)
            ORDER BY p.ID
        `;
        const [allPathashalas] = await connection.query(allPathashalaQuery, [event_id]);

        // Unassociated Students
        const studentQuery = `
            SELECT NULL AS pathashala_id, 'Not Available' AS pathashala_name, pt.ta_amount, pt.status, pt.id, pt.student_id, pt.event_location, pt.updated_at
            FROM student_status ss
            INNER JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            LEFT JOIN pathashala_ta pt ON pt.student_id = ss.student_id AND pt.event_id = ss.event_id
            WHERE ss.event_id = ? AND s.pathasala_id IS NULL
            ORDER BY pt.student_id
        `;
        const [studentRecords] = await connection.query(studentQuery, [event_id]);

        // Student TA Summary with Names
        const summaryQuery = `
           SELECT ss.student_id, ss.event_id, s.name_english AS student_name, p.PathashalaName AS pathashala_name, ss.ta, ss.exam_status AS status
FROM student_status ss
LEFT JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
LEFT JOIN pathashala p ON s.pathasala_id = p.ID
WHERE ss.event_id = ?
ORDER BY ss.student_id
        `;
        const [studentSummary] = await connection.query(summaryQuery, [event_id]);

        res.json({
            taRecords: taRecords,
            allPathashalas: allPathashalas,
            studentRecords: studentRecords,
            studentSummary: studentSummary
        });
    } catch (err) {
        errorLogger(err, 'fetching TA records');
        res.status(500).json({ error: 'Failed to fetch TA records', details: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// app.post('/api/ta/submit', async (req, res, next) => {
//     const { event_id, ta_entries } = req.body;
//     let connection;
//     try {
//         connection = await db.getConnection();
//         await connection.beginTransaction();
//         log(LOG_LEVELS.INFO, `Submitting TA for event_id: ${event_id}`);
//         log(LOG_LEVELS.DEBUG, `Received ta_entries: ${JSON.stringify(ta_entries)}`);

//         const eventQuery = 'SELECT location FROM events WHERE event_id = ?';
//         dbQueryLogger(eventQuery, [event_id]);
//         const [event] = await connection.query(eventQuery, [event_id]);

//         if (!event.length) throw new Error('Event not found');
//         const eventLocation = event[0].location;

//         const updatedEntries = [];
//         for (const entry of ta_entries) {
//             const { pathashala_id, student_id, ta_amount } = entry;
//             log(LOG_LEVELS.DEBUG, `Processing entry: pathashala_id=${pathashala_id}, student_id=${student_id}, ta_amount=${ta_amount}`);

//             const normalizedStudentId = student_id === 'null' || student_id === undefined || student_id === '' ? null : student_id;

//             if (!Number.isFinite(Number(ta_amount)) || Number(ta_amount) < 0) {
//                 throw new Error(`Invalid ta_amount for pathashala_id=${pathashala_id}, student_id=${normalizedStudentId}`);
//             }

//             const existingQuery = `
//                 SELECT id FROM pathashala_ta 
//                 WHERE event_id = ? AND pathashala_id = ? AND (student_id = ? OR (student_id IS NULL AND ? IS NULL))
//             `;
//             dbQueryLogger(existingQuery, [event_id, pathashala_id, normalizedStudentId, normalizedStudentId]);
//             const [existing] = await connection.query(existingQuery, [event_id, pathashala_id, normalizedStudentId, normalizedStudentId]);

//             let upsertResult;
//             if (existing.length > 0) {
//                 const updateQuery = `
//                     UPDATE pathashala_ta 
//                     SET ta_amount = ?, status = 'Closed', updated_at = CURRENT_TIMESTAMP, event_location = ?
//                     WHERE event_id = ? AND pathashala_id = ? AND (student_id = ? OR (student_id IS NULL AND ? IS NULL))
//                 `;
//                 dbQueryLogger(updateQuery, [ta_amount, eventLocation, event_id, pathashala_id, normalizedStudentId, normalizedStudentId]);
//                 [upsertResult] = await connection.query(updateQuery, [
//                     ta_amount,
//                     eventLocation,
//                     event_id,
//                     pathashala_id,
//                     normalizedStudentId,
//                     normalizedStudentId
//                 ]);
//                 log(LOG_LEVELS.DEBUG, `Update executed, affectedRows=${upsertResult.affectedRows}`);
//             } else {
//                 const insertQuery = `
//                     INSERT INTO pathashala_ta (event_id, pathashala_id, student_id, ta_amount, status, event_location)
//                     VALUES (?, ?, ?, ?, 'Closed', ?)
//                 `;
//                 dbQueryLogger(insertQuery, [event_id, pathashala_id, normalizedStudentId, ta_amount, eventLocation]);
//                 [upsertResult] = await connection.query(insertQuery, [
//                     event_id,
//                     pathashala_id,
//                     normalizedStudentId,
//                     ta_amount,
//                     eventLocation
//                 ]);
//                 log(LOG_LEVELS.DEBUG, `Insert executed, affectedRows=${upsertResult.affectedRows}`);
//             }

//             let updateStatusQuery, params;
//             if (normalizedStudentId) {
//                 updateStatusQuery = 'UPDATE student_status SET ta = ? WHERE event_id = ? AND student_id = ?';
//                 params = [ta_amount, event_id, normalizedStudentId];
//             } else {
//                 updateStatusQuery = `
//                     UPDATE student_status ss
//                     JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
//                     SET ss.ta = ?
//                     WHERE ss.event_id = ? AND s.pathasala_id = ?
//                 `;
//                 params = [ta_amount, event_id, pathashala_id];
//             }
//             dbQueryLogger(updateStatusQuery, params);
//             const [updateResult] = await connection.query(updateStatusQuery, params);
//             log(LOG_LEVELS.DEBUG, `Student_status update executed, affectedRows=${updateResult.affectedRows}`);
//             if (updateResult.affectedRows === 0) {
//                 log(LOG_LEVELS.WARN, `No student_status rows updated for pathashala_id=${pathashala_id}, student_id=${normalizedStudentId}. Check student assignments.`);
//             }

//             const selectUpdatedQuery = `
//                 SELECT * FROM pathashala_ta 
//                 WHERE event_id = ? AND pathashala_id = ? AND (student_id = ? OR (student_id IS NULL AND ? IS NULL))
//             `;
//             dbQueryLogger(selectUpdatedQuery, [event_id, pathashala_id, normalizedStudentId, normalizedStudentId]);
//             const [updated] = await connection.query(selectUpdatedQuery, [event_id, pathashala_id, normalizedStudentId, normalizedStudentId]);

//             updatedEntries.push(updated[0]);
//         }

//         await connection.commit();
//         log(LOG_LEVELS.INFO, `Transaction committed for event_id: ${event_id}`);
//         res.json({ success: true, message: 'TA submitted successfully', updatedEntries });
//     } catch (err) {
//         if (connection) await connection.rollback();
//         errorLogger(err, 'submitting TA');
//         res.status(500).json({ error: 'Failed to submit TA', details: err.message });
//     } finally {
//         if (connection) connection.release();
//     }
// });

// Start server

app.post('/api/ta/submit', async (req, res, next) => {
    const { event_id, ta_entries } = req.body;
    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, `Submitting TA for event_id: ${event_id}`);

        const eventQuery = 'SELECT location FROM events WHERE event_id = ?';
        const [event] = await connection.query(eventQuery, [event_id]);
        if (!event.length) throw new Error('Event not found');
        const eventLocation = event[0].location;

        const updatedEntries = [];
        for (const entry of ta_entries) {
            const { pathashala_id, student_id, ta_amount } = entry;

            const normalizedStudentId = student_id || null;
            const normalizedPathashalaId = pathashala_id || null;

            // UPSERT into pathashala_ta
            const existingQuery = `
                SELECT id FROM pathashala_ta 
                WHERE event_id = ? AND (pathashala_id = ? OR (pathashala_id IS NULL AND ? IS NULL)) 
                AND (student_id = ? OR (student_id IS NULL AND ? IS NULL))
            `;
            const [existing] = await connection.query(existingQuery, [event_id, normalizedPathashalaId, normalizedPathashalaId, normalizedStudentId, normalizedStudentId]);

            let upsertResult;
            if (existing.length > 0) {
                const updateQuery = `
                    UPDATE pathashala_ta 
                    SET ta_amount = ?, status = 'Closed', updated_at = CURRENT_TIMESTAMP, event_location = ?
                    WHERE event_id = ? AND (pathashala_id = ? OR (pathashala_id IS NULL AND ? IS NULL)) 
                    AND (student_id = ? OR (student_id IS NULL AND ? IS NULL))
                `;
                [upsertResult] = await connection.query(updateQuery, [ta_amount, eventLocation, event_id, normalizedPathashalaId, normalizedPathashalaId, normalizedStudentId, normalizedStudentId]);
            } else {
                const insertQuery = `
                    INSERT INTO pathashala_ta (event_id, pathashala_id, student_id, ta_amount, status, event_location)
                    VALUES (?, ?, ?, ?, 'Closed', ?)
                `;
                [upsertResult] = await connection.query(insertQuery, [event_id, normalizedPathashalaId, normalizedStudentId, ta_amount, eventLocation]);
            }

            // Update student_status TA for associated students
            if (normalizedPathashalaId) {
                const updateStatusQuery = `
                    UPDATE student_status ss
                    JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
                    SET ss.ta = ?
                    WHERE ss.event_id = ? AND s.pathasala_id = ?
                `;
                await connection.query(updateStatusQuery, [ta_amount, event_id, normalizedPathashalaId]);
            } else if (normalizedStudentId) {
                const updateStatusQuery = `
                    UPDATE student_status ss
                    SET ss.ta = ?
                    WHERE ss.event_id = ? AND ss.student_id = ?
                `;
                await connection.query(updateStatusQuery, [ta_amount, event_id, normalizedStudentId]);
            }

            updatedEntries.push(entry);
        }

        await connection.commit();
        res.json({ success: true, message: 'TA submitted successfully', updatedEntries });
    } catch (err) {
        if (connection) await connection.rollback();
        errorLogger(err, 'submitting TA');
        res.status(500).json({ error: 'Failed to submit TA', details: err.message });
    } finally {
        if (connection) connection.release();
    }
});

app.post('/api/ta/add-to-all', async (req, res) => {
    const { event_id, pathashala_id } = req.body;
    let connection;
    try {
        connection = await db.getConnection();
        if (!event_id || isNaN(event_id) || !pathashala_id || isNaN(pathashala_id)) {
            throw new Error('Invalid or missing event_id or pathashala_id');
        }

        // Begin transaction
        await connection.beginTransaction();
        log(LOG_LEVELS.INFO, `Adding TA to all students for event_id: ${event_id}, pathashala_id: ${pathashala_id}`);

        // Fetch the TA amount from pathashala_ta
        const taQuery = `
            SELECT ta_amount FROM pathashala_ta pt
            WHERE pt.event_id = ? AND pt.pathashala_id = ? LIMIT 1
        `;
        const [taResult] = await connection.query(taQuery, [event_id, pathashala_id]);
        if (!taResult.length) {
            throw new Error('No TA amount found for the specified Pathashala and event');
        }
        const taAmount = taResult[0].ta_amount;

        // Update student_status for all associated students
        const updateQuery = `
            UPDATE student_status ss
            JOIN students s ON ss.student_id = s.vidhyarthi_sankhya
            SET ss.ta = ?
            WHERE ss.event_id = ? AND s.pathasala_id = ? AND (ss.ta IS NULL OR ss.ta = 0)
        `;
        const [updateResult] = await connection.query(updateQuery, [taAmount, event_id, pathashala_id]);
        const affectedRows = updateResult.affectedRows;

        await connection.commit();
        res.json({
            success: true,
            message: `TA amount ${taAmount} added to ${affectedRows} student(s) successfully`,
            affectedRows: affectedRows
        });
    } catch (err) {
        if (connection) await connection.rollback();
        errorLogger(err, 'adding TA to all students');
        res.status(500).json({ error: 'Failed to add TA to all students', details: err.message });
    } finally {
        if (connection) connection.release();
    }
});

// Helper function to get current event ID
async function getCurrentEventId() {
    try {
        const connection = await db.getConnection();
        const [events] = await connection.execute(
            'SELECT event_id FROM events ORDER BY event_id DESC LIMIT 1'
        );
        connection.release();
        
        if (events.length === 0) {
            throw new Error('No events found in database');
        }
        
        return events[0].event_id;
    } catch (error) {
        console.error('Error getting current event ID:', error);
        throw error;
    }
}

// Helper function to get database connection
async function getDBConnection() {
    return await db.getConnection();
}

// POST /api/aadara-amount
// app.post('/api/aadara-amount', async (req, res) => {
//     const { students } = req.body;
//     const aadaraAmount = 200; // Fixed amount

//     try {
//         // Validate required fields
//         if (!students || !Array.isArray(students) || students.length === 0) {
//             return res.status(400).json({
//                 error: 'At least one student must be selected'
//             });
//         }

//         // Get current event ID
//         const currentEventId = await getCurrentEventId();

//         const connection = await getDBConnection();

//         // Process each student
//         const results = [];
//         for (const studentId of students) {
//             try {
//                 // Check if student exists
//                 const [studentRows] = await connection.execute(
//                     'SELECT vidhyarthi_sankhya FROM students WHERE vidhyarthi_sankhya = ?',
//                     [studentId]
//                 );

//                 if (studentRows.length === 0) {
//                     results.push({
//                         studentId,
//                         status: 'error',
//                         message: 'Student not found'
//                     });
//                     continue;
//                 }

//                 // Check if student_status record exists for this event
//                 const [statusRows] = await connection.execute(
//                     `SELECT id, miscellaneous FROM student_status 
//                      WHERE student_id = ? AND event_id = ?`,
//                     [studentId, currentEventId]
//                 );

//                 if (statusRows.length > 0) {
//                     // Update existing record - add to current miscellaneous amount
//                     const currentMiscellaneous = statusRows[0].miscellaneous || 0;
//                     const newMiscellaneous = currentMiscellaneous + aadaraAmount;

//                     await connection.execute(
//                         `UPDATE student_status 
//                          SET miscellaneous = ?, updated_at = CURRENT_TIMESTAMP 
//                          WHERE student_id = ? AND event_id = ?`,
//                         [newMiscellaneous, studentId, currentEventId]
//                     );

//                     results.push({
//                         studentId,
//                         status: 'updated',
//                         previousAmount: currentMiscellaneous,
//                         newAmount: newMiscellaneous
//                     });
//                 } else {
//                     // Create new student_status record
//                     await connection.execute(
//                         `INSERT INTO student_status 
//                          (event_id, student_id, miscellaneous, created_at, updated_at) 
//                          VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
//                         [currentEventId, studentId, aadaraAmount]
//                     );

//                     results.push({
//                         studentId,
//                         status: 'created',
//                         amount: aadaraAmount
//                     });
//                 }

//                 // Log the Aadara transaction
//                 await connection.execute(
//                     `INSERT INTO aadara_transactions 
//                      (student_id, event_id, amount, reason, created_at) 
//                      VALUES (?, ?, ?, 'Aadara Amount', CURRENT_TIMESTAMP)`,
//                     [studentId, currentEventId, aadaraAmount]
//                 );

//             } catch (studentError) {
//                 console.error(`Error processing student ${studentId}:`, studentError);
//                 results.push({
//                     studentId,
//                     status: 'error',
//                     message: studentError.message
//                 });
//             }
//         }

//         await connection.end();

//         // Return success response
//         res.json({
//             success: true,
//             message: `Aadara amount (₹${aadaraAmount}) processed for ${students.length} student(s)`,
//             results: results,
//             totalAmount: aadaraAmount * students.length
//         });

//     } catch (error) {
//         console.error('Error submitting Aadara amount:', error);
//         res.status(500).json({
//             error: 'Internal server error while processing Aadara amount'
//         });
//     }
// });

// POST /api/aadara-amount
// app.post('/api/aadara-amount', async (req, res) => {
//     const { students } = req.body;
//     const aadaraAmount = 200; // Fixed amount

//     let connection;
//     try {
//         // Validate required fields
//         if (!students || !Array.isArray(students) || students.length === 0) {
//             return res.status(400).json({
//                 error: 'At least one student must be selected'
//             });
//         }

//         // Get current event ID
//         const currentEventId = await getCurrentEventId();
//         console.log('Current event ID:', currentEventId);

//         connection = await db.getConnection();
        
//         // Begin transaction for data consistency
//         await connection.beginTransaction();

//         const results = [];
//         for (const studentId of students) {
//             try {
//                 // Check if student exists
//                 const [studentRows] = await connection.execute(
//                     'SELECT vidhyarthi_sankhya FROM students WHERE vidhyarthi_sankhya = ?',
//                     [studentId]
//                 );

//                 if (studentRows.length === 0) {
//                     results.push({
//                         studentId,
//                         status: 'error',
//                         message: 'Student not found'
//                     });
//                     continue;
//                 }

//                 // Check if student_status record exists for this event
//                 const [statusRows] = await connection.execute(
//                     `SELECT id, miscellaneous FROM student_status 
//                      WHERE student_id = ? AND event_id = ?`,
//                     [studentId, currentEventId]
//                 );

//                 if (statusRows.length > 0) {
//                     // Update existing record - add to current miscellaneous amount
//                     const currentMiscellaneous = statusRows[0].miscellaneous || 0;
//                     const newMiscellaneous = currentMiscellaneous + aadaraAmount;

//                     await connection.execute(
//                         `UPDATE student_status 
//                          SET miscellaneous = ?, updated_at = CURRENT_TIMESTAMP 
//                          WHERE student_id = ? AND event_id = ?`,
//                         [newMiscellaneous, studentId, currentEventId]
//                     );

//                     results.push({
//                         studentId,
//                         status: 'updated',
//                         previousAmount: currentMiscellaneous,
//                         newAmount: newMiscellaneous
//                     });
//                 } else {
//                     // Create new student_status record
//                     await connection.execute(
//                         `INSERT INTO student_status 
//                          (event_id, student_id, miscellaneous, attandance_status, exam_status, created_at, updated_at) 
//                          VALUES (?, ?, ?, 'Present', 'Not Completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
//                         [currentEventId, studentId, aadaraAmount]
//                     );

//                     results.push({
//                         studentId,
//                         status: 'created',
//                         amount: aadaraAmount
//                     });
//                 }

//                 // Log the Aadara transaction (optional - if aadara_transactions table exists)
//                 try {
//                     await connection.execute(
//                         `INSERT INTO aadara_transactions 
//                          (student_id, event_id, amount, reason, created_at) 
//                          VALUES (?, ?, ?, 'Aadara Amount', CURRENT_TIMESTAMP)`,
//                         [studentId, currentEventId, aadaraAmount]
//                     );
//                 } catch (logError) {
//                     // If table doesn't exist, just log and continue
//                     console.log('Aadara transactions table might not exist:', logError.message);
//                 }

//             } catch (studentError) {
//                 console.error(`Error processing student ${studentId}:`, studentError);
//                 results.push({
//                     studentId,
//                     status: 'error',
//                     message: studentError.message
//                 });
//             }
//         }

//         // Commit transaction
//         await connection.commit();

//         // Return success response
//         res.json({
//             success: true,
//             message: `Aadara amount (₹${aadaraAmount}) processed for ${students.length} student(s)`,
//             results: results,
//             totalAmount: aadaraAmount * students.length
//         });

//     } catch (error) {
//         // Rollback transaction in case of error
//         if (connection) {
//             await connection.rollback();
//         }
        
//         console.error('Error submitting Aadara amount:', error);
//         res.status(500).json({
//             error: 'Internal server error while processing Aadara amount',
//             details: process.env.NODE_ENV === 'development' ? error.message : undefined
//         });
//     } finally {
//         if (connection) {
//             connection.release();
//         }
//     }
// });

// POST /api/aadara-amount with duplicate prevention
// app.post('/api/aadara-amount', async (req, res) => {
//     const { students } = req.body;
//     const aadaraAmount = 200; // Fixed amount
//     const aadaraReason = 'Aadara Amount'; // Reason for tracking

//     let connection;
//     try {
//         // Validate required fields
//         if (!students || !Array.isArray(students) || students.length === 0) {
//             return res.status(400).json({
//                 error: 'At least one student must be selected'
//             });
//         }

//         connection = await db.getConnection();
        
//         // Get the latest event ID
//         const [events] = await connection.execute(
//             'SELECT event_id FROM events ORDER BY event_id DESC LIMIT 1'
//         );
        
//         if (events.length === 0) {
//             return res.status(400).json({ error: 'No events found' });
//         }
        
//         const currentEventId = events[0].event_id;

//         const results = [];
//         const alreadyProcessed = []; // Track students who already received Aadara
        
//         for (const studentId of students) {
//             try {
//                 // Check if student exists
//                 const [studentRows] = await connection.execute(
//                     'SELECT vidhyarthi_sankhya FROM students WHERE vidhyarthi_sankhya = ?',
//                     [studentId]
//                 );

//                 if (studentRows.length === 0) {
//                     results.push({ 
//                         studentId, 
//                         status: 'error', 
//                         message: 'Student not found' 
//                     });
//                     continue;
//                 }

//                 // ✅ CHECK 1: Check if Aadara transaction already exists for this student in this event
//                 let aadaraAlreadyGiven = false;
                
//                 // First, check if aadara_transactions table exists and has a record
//                 try {
//                     const [aadaraRecords] = await connection.execute(
//                         `SELECT id FROM aadara_transactions 
//                          WHERE student_id = ? AND event_id = ? AND reason = ?`,
//                         [studentId, currentEventId, aadaraReason]
//                     );
                    
//                     if (aadaraRecords.length > 0) {
//                         aadaraAlreadyGiven = true;
//                     }
//                 } catch (tableError) {
//                     // If table doesn't exist, we'll use the second check method
//                     console.log('Aadara transactions table might not exist, using alternative check');
//                 }

//                 // ✅ CHECK 2: Check student_status for existing Aadara amount
//                 const [statusRows] = await connection.execute(
//                     `SELECT id, miscellaneous FROM student_status 
//                      WHERE student_id = ? AND event_id = ?`,
//                     [studentId, currentEventId]
//                 );

//                 if (statusRows.length > 0) {
//                     const currentMisc = statusRows[0].miscellaneous || 0;
                    
//                     // If miscellaneous amount already includes Aadara amount, consider it as already processed
//                     if (currentMisc >= aadaraAmount) {
//                         aadaraAlreadyGiven = true;
//                     }
//                 }

//                 // If Aadara already given, skip this student
//                 if (aadaraAlreadyGiven) {
//                     alreadyProcessed.push({
//                         studentId,
//                         status: 'skipped', 
//                         message: 'Aadara amount already given to this student for current event'
//                     });
//                     continue;
//                 }

//                 // Process the student (insert or update)
//                 if (statusRows.length > 0) {
//                     // Update existing record
//                     const currentMisc = statusRows[0].miscellaneous || 0;
//                     const newMisc = currentMisc + aadaraAmount;
                    
//                     await connection.execute(
//                         `UPDATE student_status SET miscellaneous = ?, updated_at = CURRENT_TIMESTAMP 
//                          WHERE student_id = ? AND event_id = ?`,
//                         [newMisc, studentId, currentEventId]
//                     );
                    
//                     results.push({ 
//                         studentId, 
//                         status: 'success', 
//                         action: 'updated',
//                         previousAmount: currentMisc,
//                         newAmount: newMisc 
//                     });
//                 } else {
//                     // Create new student_status record
//                     await connection.execute(
//                         `INSERT INTO student_status 
//                          (event_id, student_id, miscellaneous, attandance_status, exam_status, created_at, updated_at) 
//                          VALUES (?, ?, ?, 'Present', 'Not Completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
//                         [currentEventId, studentId, aadaraAmount]
//                     );
                    
//                     results.push({ 
//                         studentId, 
//                         status: 'success', 
//                         action: 'created',
//                         amount: aadaraAmount 
//                     });
//                 }

//                 // ✅ Record the Aadara transaction to prevent duplicates in future
//                 try {
//                     await connection.execute(
//                         `INSERT INTO aadara_transactions 
//                          (student_id, event_id, amount, reason, created_at) 
//                          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
//                         [studentId, currentEventId, aadaraAmount, aadaraReason]
//                     );
//                 } catch (logError) {
//                     // If table doesn't exist, create it
//                     if (logError.code === 'ER_NO_SUCH_TABLE') {
//                         console.log('Creating aadara_transactions table...');
//                         await connection.execute(`
//                             CREATE TABLE aadara_transactions (
//                                 id INT AUTO_INCREMENT PRIMARY KEY,
//                                 student_id VARCHAR(50) NOT NULL,
//                                 event_id INT NOT NULL,
//                                 amount DECIMAL(10,2) NOT NULL,
//                                 reason VARCHAR(255) NOT NULL,
//                                 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
//                                 UNIQUE KEY unique_aadara_entry (student_id, event_id, reason)
//                             )
//                         `);
//                         // Retry the insert
//                         await connection.execute(
//                             `INSERT INTO aadara_transactions 
//                              (student_id, event_id, amount, reason) 
//                              VALUES (?, ?, ?, ?)`,
//                             [studentId, currentEventId, aadaraAmount, aadaraReason]
//                         );
//                     } else {
//                         console.log('Could not log Aadara transaction:', logError.message);
//                     }
//                 }

//             } catch (studentError) {
//                 console.error(`Error processing student ${studentId}:`, studentError);
//                 results.push({ 
//                     studentId, 
//                     status: 'error', 
//                     message: studentError.message 
//                 });
//             }
//         }

//         // Prepare response message
//         let message = '';
//         if (results.length > 0 && alreadyProcessed.length === 0) {
//             message = `Aadara amount (₹${aadaraAmount}) successfully processed for ${results.length} student(s)`;
//         } else if (results.length > 0 && alreadyProcessed.length > 0) {
//             message = `Aadara amount processed for ${results.length} student(s), ${alreadyProcessed.length} student(s) already had Aadara`;
//         } else if (results.length === 0 && alreadyProcessed.length > 0) {
//             message = `All selected students (${alreadyProcessed.length}) already received Aadara amount for current event`;
//         } else {
//             message = 'No students were processed';
//         }

//         res.json({
//             success: true,
//             message: message,
//             processed: results,
//             alreadyHadAadara: alreadyProcessed,
//             totalProcessed: results.length,
//             totalSkipped: alreadyProcessed.length
//         });

//     } catch (error) {
//         console.error('Error in Aadara endpoint:', error);
//         res.status(500).json({
//             error: 'Failed to process Aadara amount',
//             details: process.env.NODE_ENV === 'development' ? error.message : undefined
//         });
//     } finally {
//         if (connection) {
//             connection.release();
//         }
//     }
// });

// POST /api/aadara-amount with duplicate prevention
// app.post('/api/aadara-amount', async (req, res) => {
//     const { students } = req.body;
//     const aadaraAmount = 200; // Fixed amount
//     const aadaraReason = 'Aadara Amount'; // Reason for tracking

//     let connection;
//     try {
//         // Validate required fields
//         if (!students || !Array.isArray(students) || students.length === 0) {
//             return res.status(400).json({
//                 error: 'At least one student must be selected'
//             });
//         }

//         connection = await db.getConnection();
        
//         // Get the latest event ID
//         const [events] = await connection.execute(
//             'SELECT event_id FROM events ORDER BY event_id DESC LIMIT 1'
//         );
        
//         if (events.length === 0) {
//             return res.status(400).json({ error: 'No events found' });
//         }
        
//         const currentEventId = events[0].event_id;

//         const results = [];
//         const alreadyProcessed = []; // Track students who already received Aadara
        
//         for (const studentId of students) {
//             try {
//                 // Check if student exists
//                 const [studentRows] = await connection.execute(
//                     'SELECT vidhyarthi_sankhya FROM students WHERE vidhyarthi_sankhya = ?',
//                     [studentId]
//                 );

//                 if (studentRows.length === 0) {
//                     results.push({ 
//                         studentId, 
//                         status: 'error', 
//                         message: 'Student not found' 
//                     });
//                     continue;
//                 }

//                 // ✅ CHECK 1: Check if Aadara transaction already exists for this student in this event
//                 let aadaraAlreadyGiven = false;
                
//                 // First, check if aadara_transactions table exists and has a record
//                 try {
//                     const [aadaraRecords] = await connection.execute(
//                         `SELECT id FROM aadara_transactions 
//                          WHERE student_id = ? AND event_id = ? AND reason = ?`,
//                         [studentId, currentEventId, aadaraReason]
//                     );
                    
//                     if (aadaraRecords.length > 0) {
//                         aadaraAlreadyGiven = true;
//                     }
//                 } catch (tableError) {
//                     // If table doesn't exist, we'll use the second check method
//                     console.log('Aadara transactions table might not exist, using alternative check');
//                 }

//                 // ✅ CHECK 2: Check student_status for existing Aadara amount
//                 const [statusRows] = await connection.execute(
//                     `SELECT id, miscellaneous FROM student_status 
//                      WHERE student_id = ? AND event_id = ?`,
//                     [studentId, currentEventId]
//                 );

//                 if (statusRows.length > 0) {
//                     const currentMisc = statusRows[0].miscellaneous || 0;
                    
//                     // If miscellaneous amount already includes Aadara amount, consider it as already processed
//                     if (currentMisc >= aadaraAmount) {
//                         aadaraAlreadyGiven = true;
//                     }
//                 }

//                 // If Aadara already given, skip this student
//                 if (aadaraAlreadyGiven) {
//                     alreadyProcessed.push({
//                         studentId,
//                         status: 'skipped', 
//                         message: 'Aadara amount already given to this student for current event'
//                     });
//                     continue;
//                 }

//                 // Process the student (insert or update)
//                 if (statusRows.length > 0) {
//                     // Update existing record
//                     const currentMisc = statusRows[0].miscellaneous || 0;
//                     const newMisc = currentMisc + aadaraAmount;
                    
//                     await connection.execute(
//                         `UPDATE student_status SET miscellaneous = ?, updated_at = CURRENT_TIMESTAMP 
//                          WHERE student_id = ? AND event_id = ?`,
//                         [newMisc, studentId, currentEventId]
//                     );
                    
//                     results.push({ 
//                         studentId, 
//                         status: 'success', 
//                         action: 'updated',
//                         previousAmount: currentMisc,
//                         newAmount: newMisc 
//                     });
//                 } else {
//                     // Create new student_status record
//                     await connection.execute(
//                         `INSERT INTO student_status 
//                          (event_id, student_id, miscellaneous, attandance_status, exam_status, created_at, updated_at) 
//                          VALUES (?, ?, ?, 'Present', 'Not Completed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
//                         [currentEventId, studentId, aadaraAmount]
//                     );
                    
//                     results.push({ 
//                         studentId, 
//                         status: 'success', 
//                         action: 'created',
//                         amount: aadaraAmount 
//                     });
//                 }

//                 // ✅ Record the Aadara transaction to prevent duplicates in future
//                 try {
//                     await connection.execute(
//                         `INSERT INTO aadara_transactions 
//                          (student_id, event_id, amount, reason, created_at) 
//                          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
//                         [studentId, currentEventId, aadaraAmount, aadaraReason]
//                     );
//                 } catch (logError) {
//                     // If table doesn't exist, create it
//                     if (logError.code === 'ER_NO_SUCH_TABLE') {
//                         console.log('Creating aadara_transactions table...');
//                         await connection.execute(`
//                             CREATE TABLE aadara_transactions (
//                                 id INT AUTO_INCREMENT PRIMARY KEY,
//                                 student_id VARCHAR(50) NOT NULL,
//                                 event_id INT NOT NULL,
//                                 amount DECIMAL(10,2) NOT NULL,
//                                 reason VARCHAR(255) NOT NULL,
//                                 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
//                                 UNIQUE KEY unique_aadara_entry (student_id, event_id, reason)
//                             )
//                         `);
//                         // Retry the insert
//                         await connection.execute(
//                             `INSERT INTO aadara_transactions 
//                              (student_id, event_id, amount, reason) 
//                              VALUES (?, ?, ?, ?)`,
//                             [studentId, currentEventId, aadaraAmount, aadaraReason]
//                         );
//                     } else {
//                         console.log('Could not log Aadara transaction:', logError.message);
//                     }
//                 }

//             } catch (studentError) {
//                 console.error(`Error processing student ${studentId}:`, studentError);
//                 results.push({ 
//                     studentId, 
//                     status: 'error', 
//                     message: studentError.message 
//                 });
//             }
//         }

//         // Prepare response message
//         let message = '';
//         if (results.length > 0 && alreadyProcessed.length === 0) {
//             message = `Aadara amount (₹${aadaraAmount}) successfully processed for ${results.length} student(s)`;
//         } else if (results.length > 0 && alreadyProcessed.length > 0) {
//             message = `Aadara amount processed for ${results.length} student(s), ${alreadyProcessed.length} student(s) already had Aadara`;
//         } else if (results.length === 0 && alreadyProcessed.length > 0) {
//             message = `All selected students (${alreadyProcessed.length}) already received Aadara amount for current event`;
//         } else {
//             message = 'No students were processed';
//         }

//         res.json({
//             success: true,
//             message: message,
//             processed: results,
//             alreadyHadAadara: alreadyProcessed,
//             totalProcessed: results.length,
//             totalSkipped: alreadyProcessed.length
//         });

//     } catch (error) {
//         console.error('Error in Aadara endpoint:', error);
//         res.status(500).json({
//             error: 'Failed to process Aadara amount',
//             details: process.env.NODE_ENV === 'development' ? error.message : undefined
//         });
//     } finally {
//         if (connection) {
//             connection.release();
//         }
//     }
// });

// POST /api/aadara-amount with event selection
app.post('/api/aadara-amount', async (req, res) => {
    const { event_id, students } = req.body;
    const aadaraAmount = 200;
    const aadaraReason = 'Aadara Amount';

    let connection;
    try {
        // Validate required fields
        if (!event_id) {
            return res.status(400).json({
                error: 'Event ID is required'
            });
        }

        if (!students || !Array.isArray(students) || students.length === 0) {
            return res.status(400).json({
                error: 'At least one student must be selected'
            });
        }

        connection = await db.getConnection();
        
        // Verify event exists
        const [events] = await connection.execute(
            'SELECT event_id, location, year FROM events WHERE event_id = ?',
            [event_id]
        );
        
        if (events.length === 0) {
            return res.status(400).json({ error: 'Selected event not found' });
        }

        const currentEvent = events[0];
        const results = [];
        const alreadyProcessed = [];
        const notAssigned = [];
        
        for (const studentId of students) {
            try {
                // Check if student exists
                const [studentRows] = await connection.execute(
                    'SELECT vidhyarthi_sankhya FROM students WHERE vidhyarthi_sankhya = ?',
                    [studentId]
                );

                if (studentRows.length === 0) {
                    results.push({ 
                        studentId, 
                        status: 'error', 
                        message: 'Student not found' 
                    });
                    continue;
                }

                // Check if student is assigned to this event
                const [assignmentRows] = await connection.execute(
                    'SELECT id FROM student_status WHERE student_id = ? AND event_id = ?',
                    [studentId, event_id]
                );

                if (assignmentRows.length === 0) {
                    notAssigned.push({
                        studentId,
                        status: 'error',
                        message: 'Student is not assigned to this event'
                    });
                    continue;
                }

                // Check if Aadara already given
                let aadaraAlreadyGiven = false;
                
                // Check aadara_transactions table
                try {
                    const [aadaraRecords] = await connection.execute(
                        `SELECT id FROM aadara_transactions 
                         WHERE student_id = ? AND event_id = ? AND reason = ?`,
                        [studentId, event_id, aadaraReason]
                    );
                    
                    if (aadaraRecords.length > 0) {
                        aadaraAlreadyGiven = true;
                    }
                } catch (tableError) {
                    // Table might not exist, continue with other checks
                }

                // Check student_status miscellaneous field
                const [statusRows] = await connection.execute(
                    `SELECT id, miscellaneous FROM student_status 
                     WHERE student_id = ? AND event_id = ?`,
                    [studentId, event_id]
                );

                if (statusRows.length > 0) {
                    const currentMisc = statusRows[0].miscellaneous || 0;
                    if (currentMisc >= aadaraAmount) {
                        aadaraAlreadyGiven = true;
                    }
                }

                // If Aadara already given, skip
                if (aadaraAlreadyGiven) {
                    alreadyProcessed.push({
                        studentId,
                        status: 'skipped', 
                        message: 'Aadara amount already given to this student for this event'
                    });
                    continue;
                }

                // Process the student
                if (statusRows.length > 0) {
                    const currentMisc = statusRows[0].miscellaneous || 0;
                    const newMisc = currentMisc + aadaraAmount;
                    
                    await connection.execute(
                        `UPDATE student_status SET miscellaneous = ?, updated_at = CURRENT_TIMESTAMP 
                         WHERE student_id = ? AND event_id = ?`,
                        [newMisc, studentId, event_id]
                    );
                    
                    results.push({ 
                        studentId, 
                        status: 'success', 
                        action: 'updated',
                        previousAmount: currentMisc,
                        newAmount: newMisc 
                    });
                }

                // Log the transaction
                try {
                    await connection.execute(
                        `INSERT INTO aadara_transactions 
                         (student_id, event_id, amount, reason, created_at) 
                         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                        [studentId, event_id, aadaraAmount, aadaraReason]
                    );
                } catch (logError) {
                    // If table doesn't exist, create it
                    if (logError.code === 'ER_NO_SUCH_TABLE') {
                        await connection.execute(`
                            CREATE TABLE aadara_transactions (
                                id INT AUTO_INCREMENT PRIMARY KEY,
                                student_id VARCHAR(50) NOT NULL,
                                event_id INT NOT NULL,
                                amount DECIMAL(10,2) NOT NULL,
                                reason VARCHAR(255) NOT NULL,
                                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                                UNIQUE KEY unique_aadara_entry (student_id, event_id, reason)
                            )
                        `);
                        await connection.execute(
                            `INSERT INTO aadara_transactions 
                             (student_id, event_id, amount, reason) 
                             VALUES (?, ?, ?, ?)`,
                            [studentId, event_id, aadaraAmount, aadaraReason]
                        );
                    }
                }

            } catch (studentError) {
                console.error(`Error processing student ${studentId}:`, studentError);
                results.push({ 
                    studentId, 
                    status: 'error', 
                    message: studentError.message 
                });
            }
        }

        // Prepare response
        let message = `Aadara amount processed for event: ${currentEvent.year} - ${currentEvent.location}`;
        if (results.length > 0) {
            message += ` | Success: ${results.length} student(s)`;
        }
        if (alreadyProcessed.length > 0) {
            message += ` | Already had Aadara: ${alreadyProcessed.length} student(s)`;
        }
        if (notAssigned.length > 0) {
            message += ` | Not assigned to event: ${notAssigned.length} student(s)`;
        }

        res.json({
            success: true,
            message: message,
            processed: results,
            alreadyHadAadara: alreadyProcessed,
            notAssigned: notAssigned,
            event: {
                id: currentEvent.event_id,
                name: `${currentEvent.year} - ${currentEvent.location}`
            }
        });

    } catch (error) {
        console.error('Error in Aadara endpoint:', error);
        res.status(500).json({
            error: 'Failed to process Aadara amount',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    } finally {
        if (connection) {
            connection.release();
        }
    }
});

// GET /api/students/search - For the multi-search functionality
app.get('/api/students/search', async (req, res) => {
    const query = req.query.q;

    if (!query || query.length < 2) {
        return res.json([]);
    }

    try {
        const connection = await getDBConnection();

        const [rows] = await connection.execute(
            `SELECT vidhyarthi_sankhya as id, 
                    COALESCE(name_english, name_telugu, name_sanskrit, 'Unknown') as name
             FROM students 
             WHERE vidhyarthi_sankhya LIKE ? 
                OR name_english LIKE ? 
                OR name_telugu LIKE ?
                OR name_sanskrit LIKE ?
             LIMIT 10`,
            [`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`]
        );

        await connection.end();

        res.json(rows);

    } catch (error) {
        console.error('Error searching students:', error);
        res.status(500).json({ error: 'Error searching students' });
    }
});

// // GET /api/student/:id - For fetching individual student details
// app.get('/api/student/:id', async (req, res) => {
//     const studentId = req.params.id;

//     try {
//         const connection = await getDBConnection();

//         const [rows] = await connection.execute(
//             `SELECT vidhyarthi_sankhya as id, 
//                     COALESCE(name_english, name_telugu, name_sanskrit, 'Unknown') as name
//              FROM students 
//              WHERE vidhyarthi_sankhya = ?`,
//             [studentId]
//         );

//         await connection.end();

//         if (rows.length === 0) {
//             return res.status(404).json({ error: 'Student not found' });
//         }

//         res.json(rows[0]);

//     } catch (error) {
//         console.error('Error fetching student:', error);
//         res.status(500).json({ error: 'Error fetching student details' });
//     }
// });

// // GET /api/students/search - Fixed version
// app.get('/api/students/search', async (req, res) => {
//     const query = req.query.q;
    
//     console.log('Search query:', query);
    
//     if (!query || query.length < 2) {
//         return res.json([]);
//     }
    
//     let connection;
//     try {
//         connection = await getDBConnection();
        
//         // Simple query to search students
//         const [rows] = await connection.execute(
//             `SELECT 
//                 vidhyarthi_sankhya as id,
//                 name_english,
//                 name_telugu, 
//                 name_sanskrit
//              FROM students 
//              WHERE vidhyarthi_sankhya LIKE ? 
//                 OR name_english LIKE ? 
//                 OR name_telugu LIKE ?
//                 OR name_sanskrit LIKE ?
//              LIMIT 10`,
//             [`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`]
//         );
        
//         // Format the response properly
//         const students = rows.map(row => ({
//             id: row.id,
//             name: row.name_english || row.name_telugu || row.name_sanskrit || `Student ${row.id}`
//         }));
        
//         console.log('Search results:', students);
//         res.json(students);
        
//     } catch (error) {
//         console.error('Error searching students:', error);
//         res.status(500).json({ 
//             error: 'Error searching students',
//             message: error.message 
//         });
//     } finally {
//         if (connection) {
//             await connection.end();
//         }
//     }
// });

// // GET /api/student/:id - Working version
// app.get('/api/student/:id', async (req, res) => {
//     const studentId = req.params.id;
    
//     console.log('Fetching student:', studentId);
    
//     let connection;
//     try {
//         connection = await getDBConnection();
        
//         const [rows] = await connection.execute(
//             `SELECT 
//                 vidhyarthi_sankhya as id,
//                 name_english,
//                 name_telugu, 
//                 name_sanskrit
//              FROM students 
//              WHERE vidhyarthi_sankhya = ?`,
//             [studentId]
//         );
        
//         if (rows.length === 0) {
//             return res.status(404).json({ error: 'Student not found' });
//         }
        
//         const student = {
//             id: rows[0].id,
//             name: rows[0].name_english || rows[0].name_telugu || rows[0].name_sanskrit || `Student ${rows[0].id}`
//         };
        
//         res.json(student);
        
//     } catch (error) {
//         console.error('Error fetching student:', error);
//         res.status(500).json({ 
//             error: 'Error fetching student details',
//             message: error.message 
//         });
//     } finally {
//         if (connection) {
//             await connection.end();
//         }
//     }
// });

// // GET /api/student/:id - Fixed response structure
// app.get('/api/student/:id', async (req, res) => {
//     const studentId = req.params.id.trim();
    
//     console.log('Fetching student:', studentId);
    
//     let connection;
//     try {
//         connection = await getDBConnection();
        
//         const [rows] = await connection.execute(
//             `SELECT 
//                 vidhyarthi_sankhya as id,
//                 name_english,
//                 name_telugu, 
//                 name_sanskrit
//              FROM students 
//              WHERE vidhyarthi_sankhya = ?`,
//             [studentId]
//         );
        
//         if (rows.length === 0) {
//             return res.status(404).json({ error: 'Student not found' });
//         }
        
//         const studentData = rows[0];
//         const student = {
//             id: studentData.id,
//             name: studentData.name_english || studentData.name_telugu || studentData.name_sanskrit || `Student ${studentData.id}`
//         };
        
//         console.log('Student response:', student);
//         res.json(student);
        
//     } catch (error) {
//         console.error('Error fetching student:', error);
//         res.status(500).json({ 
//             error: 'Error fetching student details',
//             message: error.message 
//         });
//     } finally {
//         if (connection) {
//             await connection.end();
//         }
//     }
// });

// // NEW: Endpoint for multiple student lookup
// app.post('/api/students/batch', async (req, res) => {
//     const { studentIds } = req.body;
    
//     console.log('Batch fetching students:', studentIds);
    
//     if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
//         return res.status(400).json({ error: 'Student IDs array is required' });
//     }
    
//     let connection;
//     try {
//         connection = await getDBConnection();
        
//         // Create placeholders for the IN clause
//         const placeholders = studentIds.map(() => '?').join(',');
        
//         const [rows] = await connection.execute(
//             `SELECT 
//                 vidhyarthi_sankhya as id,
//                 name_english,
//                 name_telugu, 
//                 name_sanskrit
//              FROM students 
//              WHERE vidhyarthi_sankhya IN (${placeholders})`,
//             studentIds
//         );
        
//         const students = rows.map(row => ({
//             id: row.id,
//             name: row.name_english || row.name_telugu || row.name_sanskrit || `Student ${row.id}`
//         }));
        
//         console.log('Batch students response:', students);
//         res.json(students);
        
//     } catch (error) {
//         console.error('Error batch fetching students:', error);
//         res.status(500).json({ 
//             error: 'Error batch fetching students',
//             message: error.message 
//         });
//     } finally {
//         if (connection) {
//             await connection.end();
//         }
//     }
// });

// GET /api/student/:vidhyarthiSankhya - Fixed to use vidhyarthi_sankhya
app.get('/api/student/:vidhyarthiSankhya', async (req, res) => {
    const vidhyarthiSankhya = req.params.vidhyarthiSankhya.trim();
    
    console.log('Fetching student by vidhyarthi_sankhya:', vidhyarthiSankhya);
    
    let connection;
    try {
        connection = await getDBConnection();
        
        const [rows] = await connection.execute(
            `SELECT 
                vidhyarthi_sankhya,
                name_english,
                name_telugu, 
                name_sanskrit
             FROM students 
             WHERE vidhyarthi_sankhya = ?`,
            [vidhyarthiSankhya]
        );
        
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Student not found' });
        }
        
        const studentData = rows[0];
        const student = {
            vidhyarthi_sankhya: studentData.vidhyarthi_sankhya,
            name: studentData.name_english || studentData.name_telugu || studentData.name_sanskrit || `Student ${studentData.vidhyarthi_sankhya}`
        };
        
        console.log('Student response:', student);
        res.json(student);
        
    } catch (error) {
        console.error('Error fetching student:', error);
        res.status(500).json({ 
            error: 'Error fetching student details',
            message: error.message 
        });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

// // POST /api/students/batch - Fixed to use vidhyarthi_sankhya
// app.post('/api/students/batch', async (req, res) => {
//     const { studentIds } = req.body;
    
//     console.log('Batch fetching students by vidhyarthi_sankhya:', studentIds);
    
//     if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
//         return res.status(400).json({ error: 'Student IDs array is required' });
//     }
    
//     let connection;
//     try {
//         connection = await getDBConnection();
        
//         // Create placeholders for the IN clause
//         const placeholders = studentIds.map(() => '?').join(',');
        
//         const [rows] = await connection.execute(
//             `SELECT 
//                 vidhyarthi_sankhya,
//                 name_english,
//                 name_telugu, 
//                 name_sanskrit
//              FROM students 
//              WHERE vidhyarthi_sankhya IN (${placeholders})`,
//             studentIds
//         );
        
//         const students = rows.map(row => ({
//             vidhyarthi_sankhya: row.vidhyarthi_sankhya,
//             name: row.name_english || row.name_telugu || row.name_sanskrit || `Student ${row.vidhyarthi_sankhya}`
//         }));
        
//         console.log('Batch students response:', students);
//         res.json(students);
        
//     } catch (error) {
//         console.error('Error batch fetching students:', error);
//         res.status(500).json({ 
//             error: 'Error batch fetching students',
//             message: error.message 
//         });
//     } finally {
//         if (connection) {
//             await connection.end();
//         }
//     }
// });

// POST /api/students/batch - Fixed implementation
app.post('/api/students/batch', async (req, res) => {
    const { studentIds } = req.body;
    
    console.log('Batch fetching students by vidhyarthi_sankhya:', studentIds);
    
    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
        return res.status(400).json({ error: 'Student IDs array is required' });
    }
    
    // Validate that all student IDs are strings/numbers
    const validStudentIds = studentIds.filter(id => {
        const isValid = typeof id === 'string' || typeof id === 'number';
        if (!isValid) {
            console.warn('Invalid student ID type:', id, typeof id);
        }
        return isValid;
    }).map(id => id.toString().trim()).filter(id => id.length > 0);
    
    if (validStudentIds.length === 0) {
        return res.status(400).json({ error: 'No valid student IDs provided' });
    }
    
    console.log('Valid student IDs:', validStudentIds);
    
    let connection;
    try {
        connection = await getDBConnection();
        
        // Create placeholders for the IN clause
        const placeholders = validStudentIds.map(() => '?').join(',');
        
        console.log('Executing SQL query with placeholders:', placeholders);
        
        const [rows] = await connection.execute(
            `SELECT 
                vidhyarthi_sankhya,
                name_english,
                name_telugu, 
                name_sanskrit
             FROM students 
             WHERE vidhyarthi_sankhya IN (${placeholders})`,
            validStudentIds
        );
        
        console.log('Database returned rows:', rows.length);
        
        const students = rows.map(row => ({
            vidhyarthi_sankhya: row.vidhyarthi_sankhya,
            name: row.name_english || row.name_telugu || row.name_sanskrit || `Student ${row.vidhyarthi_sankhya}`
        }));
        
        console.log('Batch students response:', students);
        res.json(students);
        
    } catch (error) {
        console.error('Error batch fetching students:', error);
        console.error('Error stack:', error.stack);
        res.status(500).json({ 
            error: 'Error batch fetching students',
            message: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.listen(PORT, () => {
    log(LOG_LEVELS.INFO, `Server running on http://localhost:${PORT}`);
});