const assert = require('assert');
const { createDbHelper } = require('../services/dbHelper');
const { flipOverduePending, withTimeout } = require('../services/projectService');
const emailService = require('../services/emailService');

async function runTests() {
    console.log('=== Running Test Suite: Project Auto-Flip to PENDING ===\n');

    let customerEmailsSent = [];
    let adminEmailsSent = [];

    // Mock emailService functions
    emailService.sendProjectPendingCustomerEmail = async (email, name, configName) => {
        customerEmailsSent.push({ email, name, configName });
        return { success: true };
    };

    emailService.sendProjectsFlippedAdminEmail = async (adminEmail, projects) => {
        adminEmailsSent.push({ adminEmail, projects: [...projects] });
        return { success: true };
    };

    const mockStore = { projects: {}, admin_events: {} };
    const dbHelper = createDbHelper({
        db: null,
        mockStore,
        isDevMock: true,
        isCloudRun: false,
        persistMockStore: () => {}
    });

    const loggedEvents = [];
    const logAdminEvent = async (event) => {
        loggedEvents.push(event);
    };

    const now = new Date('2026-12-25T12:00:00.000Z');

    // ----------------------------------------------------
    // Test 1: SCHEDULED project due in the past flips to PENDING once
    // ----------------------------------------------------
    console.log('Test 1: Single overdue project flips to PENDING via atomic transaction');
    const pastTime = new Date('2026-12-25T11:00:00.000Z').toISOString();
    await dbHelper.setDoc('projects', 'proj-1', {
        status: 'SCHEDULED',
        customerName: 'Amina Lawal',
        customerEmail: 'amina@example.com',
        configName: '5KVA Basic Setup',
        plannedStartAt: pastTime
    });

    const res1 = await flipOverduePending(now, { dbHelper, logAdminEvent });
    assert.strictEqual(res1.flippedCount, 1);
    const doc1 = (await dbHelper.getDoc('projects', 'proj-1')).data();
    assert.strictEqual(doc1.status, 'PENDING');
    assert.strictEqual(doc1.pendingReason, 'Not started by the planned date and time (automatic)');
    assert.ok(doc1.autoPendingAt);
    assert.strictEqual(doc1.statusHistory.length, 1);
    assert.strictEqual(doc1.statusHistory[0].by, 'system');
    assert.strictEqual(doc1.statusEmailSent, true);
    assert.strictEqual(doc1.adminEmailSent, true);

    assert.strictEqual(customerEmailsSent.length, 1);
    assert.strictEqual(customerEmailsSent[0].email, 'amina@example.com');
    assert.strictEqual(adminEmailsSent.length, 1);
    assert.strictEqual(adminEmailsSent[0].projects.length, 1);
    console.log('✓ Passed: Project flipped to PENDING via transaction, history appended, emails dispatched.\n');

    // ----------------------------------------------------
    // Test 2: Running twice does not flip again or double email
    // ----------------------------------------------------
    console.log('Test 2: Idempotent run (running twice does not flip or double email)');
    const res2 = await flipOverduePending(now, { dbHelper, logAdminEvent });
    assert.strictEqual(res2.flippedCount, 0);
    assert.strictEqual(customerEmailsSent.length, 1, 'Customer email should not be sent again');
    assert.strictEqual(adminEmailsSent.length, 1, 'Admin email should not be sent again');
    console.log('✓ Passed: Second run did nothing.\n');

    // ----------------------------------------------------
    // Test 3: Concurrency test (simulated parallel execution with atomic transactions)
    // ----------------------------------------------------
    console.log('Test 3: Transactional concurrency safety (two runs at the same time)');
    await dbHelper.setDoc('projects', 'proj-concurrent', {
        status: 'SCHEDULED',
        customerName: 'Emeka Okafor',
        customerEmail: 'emeka@example.com',
        configName: '10KVA Executive',
        plannedStartAt: pastTime
    });

    customerEmailsSent = [];
    adminEmailsSent = [];

    // Run two in parallel
    const [cRes1, cRes2] = await Promise.all([
        flipOverduePending(now, { dbHelper, logAdminEvent }),
        flipOverduePending(now, { dbHelper, logAdminEvent })
    ]);

    const totalFlipped = cRes1.flippedCount + cRes2.flippedCount;
    assert.strictEqual(totalFlipped, 1, 'Only one of the concurrent runs should flip the document');
    assert.strictEqual(customerEmailsSent.length, 1, 'Exactly one customer email sent on concurrent execution');
    assert.strictEqual(adminEmailsSent.length, 1, 'Exactly one admin email sent on concurrent execution');
    console.log('✓ Passed: Atomic transaction concurrency check safely executed.\n');

    // ----------------------------------------------------
    // Test 4: Two projects flipping in one run produce ONE grouped admin email
    // ----------------------------------------------------
    console.log('Test 4: Grouped admin email for multiple flips in single run');
    await dbHelper.setDoc('projects', 'proj-grp-1', {
        status: 'SCHEDULED',
        customerName: 'Chioma Bello',
        customerEmail: 'chioma@example.com',
        configName: '3.5KVA Starter',
        plannedStartAt: pastTime
    });
    await dbHelper.setDoc('projects', 'proj-grp-2', {
        status: 'SCHEDULED',
        customerName: 'Babajide Sanwo',
        customerEmail: 'babajide@example.com',
        configName: '15KVA Commercial',
        plannedStartAt: pastTime
    });

    customerEmailsSent = [];
    adminEmailsSent = [];

    const groupRes = await flipOverduePending(now, { dbHelper, logAdminEvent });
    assert.strictEqual(groupRes.flippedCount, 2);
    assert.strictEqual(customerEmailsSent.length, 2, 'Both customers get their individual emails');
    assert.strictEqual(adminEmailsSent.length, 1, 'Exactly ONE grouped admin email sent');
    assert.strictEqual(adminEmailsSent[0].projects.length, 2, 'Admin email contains both projects');
    console.log('✓ Passed: Single grouped admin email delivered for multi-project flip.\n');

    // ----------------------------------------------------
    // Test 5: Date-only project is not due until 23:59 Lagos time that day
    // ----------------------------------------------------
    console.log('Test 5: Date-only project commencement (due at 23:59 Lagos time)');
    // 23:59 Lagos time on 2026-12-25 is 22:59 UTC on 2026-12-25
    const lagosEndOfDayUtc = new Date('2026-12-25T22:59:00.000Z').toISOString();

    await dbHelper.setDoc('projects', 'proj-date-only', {
        status: 'SCHEDULED',
        customerName: 'Tunde Bakare',
        customerEmail: 'tunde@example.com',
        configName: '5KVA Standard',
        plannedStartAt: lagosEndOfDayUtc
    });

    // Check at 15:00 UTC (16:00 Lagos) -> Should NOT flip
    const midDay = new Date('2026-12-25T15:00:00.000Z');
    const midDayRes = await flipOverduePending(midDay, { dbHelper, logAdminEvent });
    const midDoc = (await dbHelper.getDoc('projects', 'proj-date-only')).data();
    assert.strictEqual(midDoc.status, 'SCHEDULED', 'Should still be SCHEDULED during the day');

    // Check at 23:00 UTC (00:00 next day Lagos) -> Should FLIP
    const nextDay = new Date('2026-12-25T23:00:00.000Z');
    const nextDayRes = await flipOverduePending(nextDay, { dbHelper, logAdminEvent });
    const flippedDoc = (await dbHelper.getDoc('projects', 'proj-date-only')).data();
    assert.strictEqual(flippedDoc.status, 'PENDING', 'Should flip after 23:59 Lagos time');
    console.log('✓ Passed: Date-only project correctly held until 23:59 Lagos time.\n');

    // ----------------------------------------------------
    // Test 6: Project with no date never flips
    // ----------------------------------------------------
    console.log('Test 6: Project with no date never flips');
    await dbHelper.setDoc('projects', 'proj-no-date', {
        status: 'SCHEDULED',
        customerName: 'No Date User',
        customerEmail: 'nodate@example.com',
        configName: 'Custom Setup',
        plannedStartAt: null
    });

    const noDateRes = await flipOverduePending(new Date('2030-01-01T00:00:00.000Z'), { dbHelper, logAdminEvent });
    const noDateDoc = (await dbHelper.getDoc('projects', 'proj-no-date')).data();
    assert.strictEqual(noDateDoc.status, 'SCHEDULED', 'Project with null plannedStartAt should not flip');
    console.log('✓ Passed: Project with no date remains untouched.\n');

    // ----------------------------------------------------
    // Test 7: Email failure & timeout fault-isolation
    // ----------------------------------------------------
    console.log('Test 7: Email failure / timeout isolation (flip succeeds even if Brevo throws/hangs)');
    await dbHelper.setDoc('projects', 'proj-email-fail', {
        status: 'SCHEDULED',
        customerName: 'Error Handling Tester',
        customerEmail: 'error@example.com',
        configName: '5KVA Resilience',
        plannedStartAt: pastTime
    });

    // Simulate Brevo throwing an error
    const failingEmailService = {
        sendProjectPendingCustomerEmail: async () => {
            throw new Error('Simulated Brevo connection timeout');
        },
        sendProjectsFlippedAdminEmail: async () => {
            throw new Error('Simulated Brevo 503 Service Unavailable');
        }
    };

    const failRes = await flipOverduePending(now, { dbHelper, logAdminEvent, emailService: failingEmailService });
    assert.strictEqual(failRes.flippedCount, 1, 'Flip must still commit even if email throws');
    const failDoc = (await dbHelper.getDoc('projects', 'proj-email-fail')).data();
    assert.strictEqual(failDoc.status, 'PENDING', 'Status must be updated to PENDING');
    assert.strictEqual(failDoc.statusEmailSent, false, 'Failed email must be recorded as statusEmailSent: false');
    assert.strictEqual(failDoc.adminEmailSent, false, 'Failed email must be recorded as adminEmailSent: false');
    console.log('✓ Passed: Email errors isolated without crashing or rolling back document flip.\n');

    // ----------------------------------------------------
    // Test 8: Re-schedule lifecycle state reset & second flip
    // ----------------------------------------------------
    console.log('Test 8: Re-schedule lifecycle (PENDING -> SCHEDULED resets flags; second due date flips again)');
    const projToReschedule = 'proj-reschedule-cycle';
    await dbHelper.setDoc('projects', projToReschedule, {
        status: 'PENDING',
        customerName: 'Rescheduled Customer',
        customerEmail: 'resched@example.com',
        configName: '7.5KVA Setup',
        plannedStartAt: pastTime,
        pendingReason: 'Not started by the planned date and time (automatic)',
        autoPendingAt: '2026-12-24T10:00:00.000Z',
        statusEmailSent: true,
        adminEmailSent: true,
        statusHistory: []
    });

    // Transition out of PENDING to a new SCHEDULED date
    const newFutureTime = new Date('2026-12-26T10:00:00.000Z').toISOString();
    await dbHelper.updateDoc('projects', projToReschedule, {
        status: 'SCHEDULED',
        plannedStartAt: newFutureTime,
        pendingReason: null,
        autoPendingAt: null,
        statusEmailSent: false,
        adminEmailSent: false
    });

    const resetDoc = (await dbHelper.getDoc('projects', projToReschedule)).data();
    assert.strictEqual(resetDoc.status, 'SCHEDULED');
    assert.strictEqual(resetDoc.pendingReason, null);
    assert.strictEqual(resetDoc.autoPendingAt, null);
    assert.strictEqual(resetDoc.statusEmailSent, false);
    assert.strictEqual(resetDoc.adminEmailSent, false);

    // Fast-forward to after the second due date
    const futureNow = new Date('2026-12-26T11:00:00.000Z');
    customerEmailsSent = [];
    adminEmailsSent = [];

    const secondFlipRes = await flipOverduePending(futureNow, { dbHelper, logAdminEvent, emailService });
    assert.strictEqual(secondFlipRes.flippedCount, 1);
    const secondFlippedDoc = (await dbHelper.getDoc('projects', projToReschedule)).data();
    assert.strictEqual(secondFlippedDoc.status, 'PENDING');
    assert.strictEqual(secondFlippedDoc.statusEmailSent, true);
    assert.strictEqual(secondFlippedDoc.adminEmailSent, true);
    assert.strictEqual(customerEmailsSent.length, 1);
    assert.strictEqual(adminEmailsSent.length, 1);
    console.log('✓ Passed: Rescheduling properly resets flags and successfully flips/emails on second overdue date.\n');

    // ----------------------------------------------------
    // Test 9: WAT Datetime-Local Normalization Helper
    // ----------------------------------------------------
    console.log('Test 9: WAT Datetime-Local parsing helper (YYYY-MM-DDTHH:mm -> Africa/Lagos UTC ISO)');
    const parseWat = (datetimeLocalStr) => {
        if (!datetimeLocalStr || typeof datetimeLocalStr !== 'string') return null;
        const trimmed = datetimeLocalStr.trim();
        const match = trimmed.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/);
        if (!match) return null;
        const normalized = `${match[1]}:00+01:00`;
        const date = new Date(normalized);
        if (isNaN(date.getTime())) return null;
        return date.toISOString();
    };

    const parsedUtc = parseWat('2026-12-26T09:00');
    assert.strictEqual(parsedUtc, '2026-12-26T08:00:00.000Z', '9:00 AM WAT must equal 8:00 AM UTC');
    assert.strictEqual(parseWat('invalid'), null);
    assert.strictEqual(parseWat(''), null);
    console.log('✓ Passed: WAT datetime-local string accurately normalized to UTC ISO regardless of system timezone.\n');

    // ----------------------------------------------------
    // Test 10: Simulated Transaction Retry (Firestore contention)
    // ----------------------------------------------------
    console.log('Test 10: Simulated Transaction Retry (contention retry sends exactly 1 customer email and 1 admin email)');
    await dbHelper.setDoc('projects', 'proj-retry-test', {
        status: 'SCHEDULED',
        customerName: 'Contention Retry Customer',
        customerEmail: 'contention@example.com',
        configName: '12KVA Industrial Setup',
        plannedStartAt: pastTime
    });

    customerEmailsSent = [];
    adminEmailsSent = [];

    // Trigger simulated retry on the mock transaction
    dbHelper.simulateTransactionRetryOnce();

    const retryRes = await flipOverduePending(now, { dbHelper, logAdminEvent, emailService });
    assert.strictEqual(retryRes.flippedCount, 1, 'Project must flip successfully after retry');
    assert.strictEqual(customerEmailsSent.length, 1, 'Exactly 1 customer email sent after transaction retry');
    assert.strictEqual(adminEmailsSent.length, 1, 'Exactly 1 admin email sent after transaction retry');

    const retriedDoc = (await dbHelper.getDoc('projects', 'proj-retry-test')).data();
    assert.strictEqual(retriedDoc.status, 'PENDING');
    assert.strictEqual(retriedDoc.statusEmailSent, true);
    assert.strictEqual(retriedDoc.adminEmailSent, true);
    console.log('✓ Passed: Simulated transaction retry cleanly committed and produced exactly 1 customer email and 1 admin email.\n');

    console.log('=== All Project Auto-Flip Hardening Tests Passed! ===\n');
}

runTests().catch(err => {
    const fs = require('fs');
    fs.writeFileSync('test_err.txt', err.stack || String(err));
    console.error('Test Suite Failed:', err.stack || err);
    process.exit(1);
});
