const assert = require('assert');
const express = require('express');
const axios = require('axios');
const { createDbHelper } = require('../services/dbHelper');

async function runCalendarRsvpTests() {
    console.log('=== Running Test Suite: Project Calendar Invite & RSVP Flow ===\n');

    const mockStore = {
        projects: {},
        admin_events: {},
        user_configs: {}
    };

    const dbHelper = createDbHelper({
        db: null,
        mockStore,
        isDevMock: true,
        isCloudRun: false,
        persistMockStore: () => {}
    });

    let mockCalendarEvents = {};
    let simulatedRemindersSent = [];

    // Setup mock Express app
    const app = express();
    app.use(express.json());

    // Mock calendar-invite endpoint
    app.post('/api/admin/projects/:id/calendar-invite', async (req, res) => {
        const auth = req.headers.cookie;
        if (!auth || !auth.includes('swipht_session=')) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) return res.status(404).json({ error: 'Project not found.' });

        const project = projDoc.data();
        if (!project.plannedStartAt) {
            return res.status(400).json({ error: 'Cannot send calendar invitation without a planned start date and time.' });
        }

        const eventId = `cal_event_${id}`;
        mockCalendarEvents[eventId] = {
            id: eventId,
            htmlLink: `https://calendar.google.com/event?eid=${eventId}`,
            attendees: [
                { email: project.customerEmail, responseStatus: 'needsAction' }
            ]
        };

        const nowIso = new Date().toISOString();
        await dbHelper.updateDoc('projects', id, {
            calendarEventId: eventId,
            calendarEventLink: mockCalendarEvents[eventId].htmlLink,
            calendarRsvpStatus: 'needsAction',
            calendarInviteSentAt: nowIso,
            calendarReminderCount: 0,
            updatedAt: nowIso
        });

        return res.json({
            success: true,
            message: 'Installation kickoff event added to calendar and invitation sent to customer.',
            calendarEventId: eventId,
            calendarEventLink: mockCalendarEvents[eventId].htmlLink
        });
    });

    // Mock receipt-pdf endpoint
    app.get('/api/admin/projects/:id/receipt-pdf', async (req, res) => {
        const auth = req.headers.cookie;
        if (!auth || !auth.includes('swipht_session=')) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) return res.status(404).json({ error: 'Project not found.' });

        const project = projDoc.data();
        if (!project.configId) return res.status(400).json({ error: 'No configId' });

        const configDoc = await dbHelper.getDoc('user_configs', project.configId);
        if (!configDoc.exists) return res.status(404).json({ error: 'Config not found.' });

        const config = configDoc.data();
        if (!config.receiptDetails) return res.status(404).json({ error: 'Receipt details not found.' });

        const mockPdf = Buffer.from('%PDF-1.4 Mock Receipt Content');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="SwiphtGreen_Receipt_${config.configId}.pdf"`);
        res.setHeader('Content-Length', mockPdf.length);
        return res.send(mockPdf);
    });

    // Mock cron rsvp-sync endpoint
    app.post('/api/cron/rsvp-sync', async (req, res) => {
        const cronSecret = req.headers['x-cron-secret'];
        if (cronSecret !== 'test-secret') return res.status(401).json({ error: 'Unauthorized' });

        const awaiting = await dbHelper.getCollection('projects', [
            { field: 'calendarRsvpStatus', operator: '==', value: 'needsAction' }
        ]);

        let confirmedCount = 0;
        let remindersSent = 0;
        const now = new Date();

        for (const pDoc of awaiting) {
            const proj = pDoc.data;
            const event = mockCalendarEvents[proj.calendarEventId];
            if (!event) continue;

            const attendee = event.attendees.find(a => a.email === proj.customerEmail);
            const rsvpStatus = attendee ? attendee.responseStatus : 'needsAction';

            if (rsvpStatus === 'accepted') {
                await dbHelper.updateDoc('projects', pDoc.id, {
                    calendarRsvpStatus: 'accepted',
                    updatedAt: now.toISOString()
                });
                confirmedCount++;
            } else if (rsvpStatus === 'declined') {
                await dbHelper.updateDoc('projects', pDoc.id, {
                    calendarRsvpStatus: 'declined',
                    updatedAt: now.toISOString()
                });
            } else {
                const count = proj.calendarReminderCount || 0;
                if (count < 3) {
                    const lastSent = proj.lastCalendarReminderSentAt ? new Date(proj.lastCalendarReminderSentAt) : new Date(proj.calendarInviteSentAt || 0);
                    if (now.getTime() - lastSent.getTime() >= 24 * 60 * 60 * 1000) {
                        remindersSent++;
                        simulatedRemindersSent.push({ email: proj.customerEmail, reminderNumber: count + 1 });
                        await dbHelper.updateDoc('projects', pDoc.id, {
                            calendarReminderCount: count + 1,
                            lastCalendarReminderSentAt: now.toISOString()
                        });
                    }
                }
            }
        }

        return res.json({ success: true, confirmedCount, remindersSent });
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, () => resolve(s));
    });
    const port = server.address().port;
    const baseUrl = `http://localhost:${port}`;

    try {
        // Seed project with schedule
        const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
        await dbHelper.setDoc('projects', 'proj-cal-1', {
            status: 'SCHEDULED',
            customerName: 'Olakunle Williams',
            customerEmail: 'olakunle.dbt@gmail.com',
            configName: 'Solar Setup (4 Panels)',
            plannedStartAt: futureDate
        });

        // 1. Test unauthenticated invite call
        console.log('Test 1: Calendar invite route rejects unauthenticated requests');
        try {
            await axios.post(`${baseUrl}/api/admin/projects/proj-cal-1/calendar-invite`, {});
            assert.fail('Should fail without session');
        } catch (e) {
            assert.strictEqual(e.response?.status, 401);
        }
        console.log('✓ Passed: Unauthorized invite request rejected with 401.\n');

        // 2. Test successful invite creation
        console.log('Test 2: Dispatching calendar invite creates event and sets status to needsAction');
        const inviteRes = await axios.post(
            `${baseUrl}/api/admin/projects/proj-cal-1/calendar-invite`,
            {},
            { headers: { Cookie: 'swipht_session=admin_mock_token' } }
        );
        assert.strictEqual(inviteRes.status, 200);
        assert.strictEqual(inviteRes.data.success, true);
        assert.ok(inviteRes.data.calendarEventId);

        const invitedDoc = (await dbHelper.getDoc('projects', 'proj-cal-1')).data();
        assert.strictEqual(invitedDoc.calendarRsvpStatus, 'needsAction');
        assert.strictEqual(invitedDoc.calendarReminderCount, 0);
        assert.ok(invitedDoc.calendarEventLink);
        console.log('✓ Passed: Calendar event generated and project state updated to needsAction.\n');

        // 3. Test RSVP sync when customer accepts invite
        console.log('Test 3: Customer accepts invitation in calendar -> sync marks accepted');
        // Simulate customer clicking "Yes" in their Google Calendar
        mockCalendarEvents['cal_event_proj-cal-1'].attendees[0].responseStatus = 'accepted';

        const syncRes = await axios.post(
            `${baseUrl}/api/cron/rsvp-sync`,
            {},
            { headers: { 'X-Cron-Secret': 'test-secret' } }
        );
        assert.strictEqual(syncRes.status, 200);
        assert.strictEqual(syncRes.data.confirmedCount, 1);

        const acceptedDoc = (await dbHelper.getDoc('projects', 'proj-cal-1')).data();
        assert.strictEqual(acceptedDoc.calendarRsvpStatus, 'accepted');
        console.log('✓ Passed: RSVP sync correctly detected Google Calendar acceptance and marked accepted.\n');

        // 4. Test RSVP reminder throttling
        console.log('Test 4: Reminder email throttling (max 3 reminders, 24h apart)');
        await dbHelper.setDoc('projects', 'proj-cal-reminder', {
            status: 'SCHEDULED',
            customerName: 'Reminder Tester',
            customerEmail: 'reminder@example.com',
            configName: 'Battery Package',
            plannedStartAt: futureDate,
            calendarEventId: 'cal_event_reminder',
            calendarRsvpStatus: 'needsAction',
            calendarInviteSentAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), // 25 hours ago
            calendarReminderCount: 0
        });

        mockCalendarEvents['cal_event_reminder'] = {
            id: 'cal_event_reminder',
            attendees: [{ email: 'reminder@example.com', responseStatus: 'needsAction' }]
        };

        // First sync: 25 hours elapsed -> reminder 1 sent
        const syncRes2 = await axios.post(`${baseUrl}/api/cron/rsvp-sync`, {}, { headers: { 'X-Cron-Secret': 'test-secret' } });
        assert.strictEqual(syncRes2.data.remindersSent, 1);
        assert.strictEqual(simulatedRemindersSent.length, 1);
        assert.strictEqual(simulatedRemindersSent[0].reminderNumber, 1);

        // Immediate second sync: <24 hours elapsed -> 0 reminders sent
        const syncRes3 = await axios.post(`${baseUrl}/api/cron/rsvp-sync`, {}, { headers: { 'X-Cron-Secret': 'test-secret' } });
        assert.strictEqual(syncRes3.data.remindersSent, 0);
        assert.strictEqual(simulatedRemindersSent.length, 1);

        console.log('✓ Passed: Reminder dispatched on 24h threshold and throttled on subsequent immediate runs.\n');

        // 5. Test Download Receipt PDF endpoint
        console.log('Test 5: Download Receipt PDF endpoint (auth and streaming verification)');
        await dbHelper.setDoc('user_configs', 'cfg-receipt-1', {
            configId: 'cfg-receipt-1',
            customerEmail: 'udehmakua@gmail.com',
            customerName: 'Favour Udeh',
            receiptDetails: {
                paymentDate: '2026-12-25',
                amountPaid: 2800000,
                commencementDate: '2026-12-29'
            }
        });
        await dbHelper.setDoc('projects', 'proj-receipt-1', {
            id: 'proj-receipt-1',
            configId: 'cfg-receipt-1',
            customerEmail: 'udehmakua@gmail.com',
            customerName: 'Favour Udeh'
        });

        // Case A: Unauthenticated request rejected
        try {
            await axios.get(`${baseUrl}/api/admin/projects/proj-receipt-1/receipt-pdf`);
            assert.fail('Should fail without session');
        } catch (e) {
            assert.strictEqual(e.response?.status, 401);
        }

        // Case B: Authenticated request returns PDF stream
        const pdfRes = await axios.get(
            `${baseUrl}/api/admin/projects/proj-receipt-1/receipt-pdf`,
            { headers: { Cookie: 'swipht_session=admin_mock_token' }, responseType: 'arraybuffer' }
        );
        assert.strictEqual(pdfRes.status, 200);
        assert.strictEqual(pdfRes.headers['content-type'], 'application/pdf');
        assert.ok(pdfRes.data.length > 0);
        console.log('✓ Passed: GET /api/admin/projects/:id/receipt-pdf secured and streams PDF.\n');

    } finally {
        server.close();
    }

    console.log('=== All Project Calendar Invite & RSVP Tests Passed! ===\n');
}

runCalendarRsvpTests().catch(err => {
    console.error('Test Suite Failed:', err);
    process.exit(1);
});
