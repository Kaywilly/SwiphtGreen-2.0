const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

let db = null;

function getDbInstance() {
    if (db) return db;
    try {
        if (admin.apps.length > 0) {
            db = admin.firestore();
            return db;
        }
        // If not initialized, try to initialize using env variables
        const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH;
        if (saPath && fs.existsSync(saPath)) {
            const serviceAccount = require(path.resolve(saPath));
            admin.initializeApp({
                credential: admin.credential.cert(serviceAccount)
            });
            db = admin.firestore();
            return db;
        }
    } catch (err) {
        console.warn('[EventLogService] Failed to initialize Firestore instance:', err.message);
    }
    return null;
}

/**
 * Log an administrative event to the "admin_events" Firestore collection.
 * 
 * @param {Object} params
 * @param {string} params.type - The type of event (e.g., "gift_power_new", "survey_requested")
 * @param {string} [params.refId] - The document or reference ID associated with the event
 * @param {string} params.summary - A short one-line human-readable summary of the event
 * @param {string} params.severity - "info" or "attention" (attention = needs manual follow-up)
 */
async function logAdminEvent({ type, refId, summary, severity }) {
    const event = {
        type,
        refId: refId || null,
        summary: summary || '',
        severity: severity || 'info',
        createdAt: new Date().toISOString(),
        emailed: false
    };

    console.log(`[EventLog] [${event.severity.toUpperCase()}] ${event.summary} (${event.type})`);

    const firestoreDb = getDbInstance();
    if (firestoreDb) {
        try {
            await firestoreDb.collection('admin_events').add(event);
            return { success: true };
        } catch (err) {
            console.error('[EventLogService] Failed to write event to Firestore:', err.message);
        }
    } else {
        console.warn('[EventLogService] Firestore is unavailable. Event logged only to console.');
    }
    return { success: false, event };
}

module.exports = {
    logAdminEvent
};
