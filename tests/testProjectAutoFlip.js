const assert = require('assert');
const { createDbHelper } = require('../services/dbHelper');
const { flipOverduePending } = require('../services/projectService');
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
    console.log('Test 1: Single overdue project flips to PENDING');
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
    console.log('✓ Passed: Project flipped to PENDING, history appended, emails dispatched.\n');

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
    // Test 3: Concurrency test (simulated parallel execution)
    // ----------------------------------------------------
    console.log('Test 3: Concurrency safety (two runs at the same time)');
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
    console.log('✓ Passed: Concurrency check safely executed.\n');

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

    console.log('=== All Project Auto-Flip Service Tests Passed! ===\n');
}

runTests().catch(err => {
    const fs = require('fs');
    fs.writeFileSync('test_err.txt', err.stack || String(err));
    console.error('Test Suite Failed:', err.stack || err);
    process.exit(1);
});
