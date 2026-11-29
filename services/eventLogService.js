function createEventLogService(dbHelper) {
    async function logAdminEvent({ type, refId, summary, severity }) {
        const event = {
            type,
            refId: refId || null,
            summary: summary || '',
            severity: severity || 'info',
            createdAt: new Date().toISOString(),
            emailed: false
        };

        await dbHelper.addDoc('admin_events', event);
        console.log(`[EventLog] [${event.severity.toUpperCase()}] ${event.summary} (${event.type})`);
        return { success: true };
    }

    return { logAdminEvent };
}

module.exports = {
    createEventLogService
};
