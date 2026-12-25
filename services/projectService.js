const emailServiceModule = require('./emailService');

let defaultDbHelper = null;
let defaultLogAdminEvent = null;
const activeLocks = new Set();

function initProjectService({ dbHelper, logAdminEvent }) {
    defaultDbHelper = dbHelper;
    defaultLogAdminEvent = logAdminEvent;
}

/**
 * Shared function to check and flip overdue SCHEDULED projects to PENDING.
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

    // 1. Find all SCHEDULED projects
    const allProjects = await dbHelper.getCollection('projects', [
        { field: 'status', operator: '==', value: 'SCHEDULED' }
    ]);

    const flippedProjects = [];

    for (const item of allProjects) {
        const proj = item.data;
        const projId = item.id;

        // Check if plannedStartAt is defined and <= now
        if (proj.plannedStartAt && proj.plannedStartAt <= nowIso) {
            if (activeLocks.has(projId)) {
                continue;
            }
            activeLocks.add(projId);

            try {
                // Conditional re-read right before writing to prevent race conditions
                const fresh = await dbHelper.getDoc('projects', projId);
                if (!fresh.exists || fresh.data().status !== 'SCHEDULED') {
                    continue; // Already flipped or changed concurrently
                }

                const freshData = fresh.data();
                const reason = 'Not started by the planned date and time (automatic)';
                const autoPendingAt = new Date().toISOString();

                const statusHistory = freshData.statusHistory || [];
                statusHistory.push({
                    status: 'PENDING',
                    by: 'system',
                    note: reason,
                    timestamp: autoPendingAt
                });

                // Write DB first
                await dbHelper.updateDoc('projects', projId, {
                    status: 'PENDING',
                    pendingReason: reason,
                    autoPendingAt,
                    statusHistory,
                    updatedAt: autoPendingAt
                });

                // Track flipped project for admin digest and customer email
                flippedProjects.push({
                    id: projId,
                    customerName: freshData.customerName,
                    customerEmail: freshData.customerEmail,
                    configName: freshData.configName,
                    plannedStartAt: freshData.plannedStartAt
                });

                // Log admin event
                if (logAdminEvent) {
                    await logAdminEvent({
                        type: 'project_auto_pending',
                        refId: projId,
                        summary: `Project for ${freshData.customerName || 'Customer'} (#${projId}) automatically flipped to PENDING (missed start time).`,
                        severity: 'attention'
                    });
                }
            } finally {
                activeLocks.delete(projId);
            }
        }
    }

    // Process emails for flipped projects
    for (const p of flippedProjects) {
        let statusEmailSent = false;
        try {
            if (p.customerEmail) {
                await emailService.sendProjectPendingCustomerEmail(p.customerEmail, p.customerName, p.configName);
                statusEmailSent = true;
            }
        } catch (err) {
            console.error(`[ProjectService] Failed to send customer pending email for project ${p.id}:`, err.message);
        }

        await dbHelper.updateDoc('projects', p.id, { statusEmailSent });
    }

    // Send admin email if any flipped
    if (flippedProjects.length > 0) {
        const adminEmail = process.env.GIFT_POWER_NOTIFY_EMAIL || 'swiphtgreen@gmail.com';
        let adminEmailSent = false;
        try {
            await emailService.sendProjectsFlippedAdminEmail(adminEmail, flippedProjects);
            adminEmailSent = true;
        } catch (err) {
            console.error(`[ProjectService] Failed to send admin alert email for auto-flipped projects:`, err.message);
        }

        for (const p of flippedProjects) {
            await dbHelper.updateDoc('projects', p.id, { adminEmailSent });
        }
    }

    return {
        flippedCount: flippedProjects.length,
        flippedProjects
    };
}

module.exports = {
    initProjectService,
    flipOverduePending
};
