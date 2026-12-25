const emailServiceModule = require('./emailService');

let defaultDbHelper = null;
let defaultLogAdminEvent = null;
const EMAIL_TIMEOUT_MS = 5000;

function withTimeout(promise, ms = EMAIL_TIMEOUT_MS, description = 'Email dispatch') {
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            const timer = setTimeout(() => {
                reject(new Error(`${description} timed out after ${ms}ms`));
            }, ms);
            if (typeof timer.unref === 'function') timer.unref();
        })
    ]);
}

function initProjectService({ dbHelper, logAdminEvent }) {
    defaultDbHelper = dbHelper;
    defaultLogAdminEvent = logAdminEvent;
}

/**
 * Shared function to check and flip overdue SCHEDULED projects to PENDING.
 * Uses atomic Firestore transactions per run/project to guarantee multi-instance concurrency safety.
 *
 * All side-effects (emails, admin event logs, and status flag updates) strictly run
 * ONLY AFTER dbHelper.runTransaction resolves and commits.
 *
 * @param {Date|string} now - Current time reference
 * @param {Object} [deps] - Optional dependency overrides
 * @returns {Promise<{flippedCount: number, flippedProjects: Array}>}
 */
async function flipOverduePending(now = new Date(), deps = {}) {
    const dbHelper = deps.dbHelper || defaultDbHelper;
    const logAdminEvent = deps.logAdminEvent || defaultLogAdminEvent;
    const emailService = deps.emailService || emailServiceModule;

    if (!dbHelper) {
        throw new Error('[ProjectService] dbHelper is not initialized.');
    }

    const nowDate = now instanceof Date ? now : new Date(now);
    const nowIso = nowDate.toISOString();

    // 1. Exact Firestore query matching composite index (status ASC, plannedStartAt ASC)
    let candidateDocs;
    try {
        candidateDocs = await dbHelper.getCollection(
            'projects',
            [
                { field: 'status', operator: '==', value: 'SCHEDULED' },
                { field: 'plannedStartAt', operator: '<=', value: nowIso }
            ],
            { field: 'plannedStartAt', direction: 'asc' }
        );
    } catch (queryErr) {
        console.error('[ProjectService] Overdue lookup query failed. Ensure composite index (status ASC, plannedStartAt ASC) exists:', queryErr.message || queryErr);
        throw queryErr;
    }

    if (!candidateDocs || candidateDocs.length === 0) {
        return { flippedCount: 0, flippedProjects: [] };
    }

    // 2. Atomic Transaction: Pure database updates with ZERO side effects inside the callback
    const committedFlippedProjects = await dbHelper.runTransaction(async (tx) => {
        // Collect flipped ids/projects in an array that is reset at the start of each attempt
        const attemptFlipped = [];

        for (const candidate of candidateDocs) {
            const projId = candidate.id;
            const fresh = await tx.getDoc('projects', projId);
            if (!fresh.exists) continue;

            const freshData = fresh.data();
            // Verify status is still SCHEDULED and plannedStartAt <= nowIso
            if (
                freshData.status !== 'SCHEDULED' ||
                !freshData.plannedStartAt ||
                freshData.plannedStartAt > nowIso
            ) {
                continue; // Already flipped or changed by another instance
            }

            const reason = 'Not started by the planned date and time (automatic)';
            const autoPendingAt = nowIso;

            const statusHistory = Array.isArray(freshData.statusHistory) ? [...freshData.statusHistory] : [];
            statusHistory.push({
                status: 'PENDING',
                by: 'system',
                note: reason,
                timestamp: autoPendingAt
            });

            tx.updateDoc('projects', projId, {
                status: 'PENDING',
                pendingReason: reason,
                autoPendingAt,
                statusHistory,
                updatedAt: autoPendingAt
            });

            attemptFlipped.push({
                id: projId,
                customerName: freshData.customerName,
                customerEmail: freshData.customerEmail,
                configName: freshData.configName,
                plannedStartAt: freshData.plannedStartAt
            });
        }

        return attemptFlipped;
    });

    // 3. Side-effects ONLY run after dbHelper.runTransaction resolves
    // (a) Admin Events
    if (logAdminEvent && committedFlippedProjects.length > 0) {
        for (const p of committedFlippedProjects) {
            try {
                await logAdminEvent({
                    type: 'project_auto_pending',
                    refId: p.id,
                    summary: `Project for ${p.customerName || 'Customer'} (#${p.id}) automatically flipped to PENDING (missed start time).`,
                    severity: 'attention'
                });
            } catch (logErr) {
                console.error(`[ProjectService] Failed to log admin event for project ${p.id}:`, logErr.message);
            }
        }
    }

    // (b) Customer Pending Emails with timeout isolation
    for (const p of committedFlippedProjects) {
        let statusEmailSent = false;
        try {
            if (p.customerEmail) {
                await withTimeout(
                    emailService.sendProjectPendingCustomerEmail(p.customerEmail, p.customerName, p.configName),
                    EMAIL_TIMEOUT_MS,
                    `Customer pending email to ${p.customerEmail}`
                );
                statusEmailSent = true;
            }
        } catch (err) {
            console.error(`[ProjectService] Failed to send customer pending email for project ${p.id}:`, err.message);
        }

        try {
            await dbHelper.updateDoc('projects', p.id, { statusEmailSent });
        } catch (dbErr) {
            console.error(`[ProjectService] Failed to record statusEmailSent for project ${p.id}:`, dbErr.message);
        }
    }

    // (c) Grouped Admin Alert Email with timeout isolation
    if (committedFlippedProjects.length > 0) {
        const adminEmail = process.env.GIFT_POWER_NOTIFY_EMAIL || 'swiphtgreen@gmail.com';
        let adminEmailSent = false;
        try {
            await withTimeout(
                emailService.sendProjectsFlippedAdminEmail(adminEmail, committedFlippedProjects),
                EMAIL_TIMEOUT_MS,
                `Admin alert email for ${committedFlippedProjects.length} flipped projects`
            );
            adminEmailSent = true;
        } catch (err) {
            console.error(`[ProjectService] Failed to send admin alert email for auto-flipped projects:`, err.message);
        }

        for (const p of committedFlippedProjects) {
            try {
                await dbHelper.updateDoc('projects', p.id, { adminEmailSent });
            } catch (dbErr) {
                console.error(`[ProjectService] Failed to record adminEmailSent for project ${p.id}:`, dbErr.message);
            }
        }
    }

    return {
        flippedCount: committedFlippedProjects.length,
        flippedProjects: committedFlippedProjects
    };
}

module.exports = {
    initProjectService,
    flipOverduePending,
    withTimeout
};
