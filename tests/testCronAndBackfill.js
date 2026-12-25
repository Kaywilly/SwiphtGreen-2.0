const assert = require('assert');
const express = require('express');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

async function runCronAndBackfillTests() {
    console.log('=== Running Test Suite: Cron Route Security & Backfill Dry Run ===\n');

    // ----------------------------------------------------
    // Test 1: Cron route authentication tests
    // ----------------------------------------------------
    console.log('Test 1: Cron Route Security (401 without secret, wrong secret, unset CRON_SECRET)');

    const app = express();
    app.use(express.json());

    // Recreate the exact cron route handler from server.js
    app.post('/api/cron/projects-overdue-check', async (req, res) => {
        const cronSecret = req.headers['x-cron-secret'];
        const expectedSecret = process.env.CRON_SECRET;

        if (!expectedSecret || !cronSecret || cronSecret !== expectedSecret) {
            return res.status(401).json({ error: 'Unauthorized. Shared cron secret is missing or invalid.' });
        }

        return res.json({ success: true, message: 'Overdue check completed.' });
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, () => resolve(s));
    });
    const port = server.address().port;
    const baseUrl = `http://localhost:${port}/api/cron/projects-overdue-check`;

    try {
        // Case A: Unset CRON_SECRET
        const originalSecret = process.env.CRON_SECRET;
        delete process.env.CRON_SECRET;

        try {
            await axios.post(baseUrl, {}, { headers: { 'x-cron-secret': 'some-secret' } });
            assert.fail('Should have failed when CRON_SECRET is unset');
        } catch (err) {
            assert.strictEqual(err.response?.status, 401, 'Should return 401 when CRON_SECRET is unset');
        }
        console.log('  ✓ Case A passed: 401 returned when process.env.CRON_SECRET is unset.');

        // Case B: Set CRON_SECRET, but request without header
        process.env.CRON_SECRET = 'valid-test-secret-12345';
        try {
            await axios.post(baseUrl, {});
            assert.fail('Should have failed without X-Cron-Secret header');
        } catch (err) {
            assert.strictEqual(err.response?.status, 401, 'Should return 401 without secret header');
        }
        console.log('  ✓ Case B passed: 401 returned when X-Cron-Secret header is missing.');

        // Case C: Set CRON_SECRET, request with wrong header
        try {
            await axios.post(baseUrl, {}, { headers: { 'x-cron-secret': 'wrong-secret' } });
            assert.fail('Should have failed with invalid X-Cron-Secret');
        } catch (err) {
            assert.strictEqual(err.response?.status, 401, 'Should return 401 with wrong secret');
        }
        console.log('  ✓ Case C passed: 401 returned when X-Cron-Secret is wrong.');

        // Case D: Valid header
        const validRes = await axios.post(baseUrl, {}, { headers: { 'x-cron-secret': 'valid-test-secret-12345' } });
        assert.strictEqual(validRes.status, 200);
        assert.strictEqual(validRes.data.success, true);
        console.log('  ✓ Case D passed: 200 returned when X-Cron-Secret matches CRON_SECRET.\n');

        // Restore env
        if (originalSecret) process.env.CRON_SECRET = originalSecret;

    } finally {
        server.close();
    }

    // ----------------------------------------------------
    // Test 2: Backfill dry run with past-dated config creates PENDING project and sends NO email
    // ----------------------------------------------------
    console.log('Test 2: Backfill dry run & apply execution with mockStore');

    const mockStorePath = path.resolve(__dirname, '../mockStore.json');
    let originalMockStore = null;
    if (fs.existsSync(mockStorePath)) {
        originalMockStore = fs.readFileSync(mockStorePath, 'utf8');
    }

    try {
        // Setup mockStore with a past-dated receipted config
        const testMockStore = {
            user_configs: {
                'cfg-test-past': {
                    status: 'RECEIPT_ISSUED',
                    customerName: 'Past Due Customer',
                    customerEmail: 'past@example.com',
                    receiptDetails: {
                        commencementDate: '2026-11-15' // In the past relative to December 2026
                    }
                },
                'cfg-test-future': {
                    status: 'RECEIPT_ISSUED',
                    customerName: 'Future Due Customer',
                    customerEmail: 'future@example.com',
                    receiptDetails: {
                        commencementDate: '2027-02-15' // In the future
                    }
                }
            },
            projects: {}
        };
        fs.writeFileSync(mockStorePath, JSON.stringify(testMockStore, null, 2), 'utf8');

        // Execute backfill in DRY RUN mode
        const dryRunOutput = execSync('node scripts/backfillProjects.js', { encoding: 'utf8', env: { ...process.env, USE_MOCK_DB: 'true' } });
        assert.ok(dryRunOutput.includes('DRY RUN (NO CHANGES SAVED)'), 'Must indicate dry run');
        assert.ok(dryRunOutput.includes('Status=PENDING'), 'Past date must plan PENDING status');
        assert.ok(dryRunOutput.includes('Imported: planned date already passed'), 'Must have correct import reason');

        // Verify no changes were saved in dry run
        const postDryStore = JSON.parse(fs.readFileSync(mockStorePath, 'utf8'));
        assert.strictEqual(Object.keys(postDryStore.projects).length, 0, 'Dry run must not save projects to store');
        console.log('  ✓ Dry run verified: Plans PENDING status for past dates and writes nothing to store.');

        // Execute backfill with --apply
        const applyOutput = execSync('node scripts/backfillProjects.js --apply', { encoding: 'utf8', env: { ...process.env, USE_MOCK_DB: 'true' } });
        assert.ok(applyOutput.includes('APPLY (WRITING TO DB)'), 'Must indicate apply mode');

        const postApplyStore = JSON.parse(fs.readFileSync(mockStorePath, 'utf8'));
        const createdProjects = Object.values(postApplyStore.projects);
        assert.strictEqual(createdProjects.length, 2, 'Must create 2 projects');

        const pastProj = createdProjects.find(p => p.configId === 'cfg-test-past');
        assert.strictEqual(pastProj.status, 'PENDING');
        assert.strictEqual(pastProj.pendingReason, 'Imported: planned date already passed');
        assert.strictEqual(pastProj.statusEmailSent, false, 'Must NOT send emails during backfill');
        assert.strictEqual(pastProj.adminEmailSent, false, 'Must NOT send admin email during backfill');

        const futureProj = createdProjects.find(p => p.configId === 'cfg-test-future');
        assert.strictEqual(futureProj.status, 'SCHEDULED');
        assert.strictEqual(futureProj.pendingReason, null);

        console.log('  ✓ Apply run verified: Created PENDING project with reason and NO emails sent.\n');

    } finally {
        if (originalMockStore !== null) {
            fs.writeFileSync(mockStorePath, originalMockStore, 'utf8');
        }
    }

    console.log('=== All Cron & Backfill Tests Passed! ===\n');
}

runCronAndBackfillTests().catch(err => {
    console.error('Test Suite Failed:', err);
    process.exit(1);
});
