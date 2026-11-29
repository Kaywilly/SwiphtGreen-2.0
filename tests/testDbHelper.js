const assert = require('assert');
const { createDbHelper, FirestoreRateLimitStore, resolveDbMode } = require('../services/dbHelper');

async function run() {
    assert.deepStrictEqual(resolveDbMode({}), { isCloudRun: false, isDevMock: true });
    assert.deepStrictEqual(resolveDbMode({ USE_REAL_DB_LOCALLY: 'true' }), { isCloudRun: false, isDevMock: false });
    assert.deepStrictEqual(resolveDbMode({ K_SERVICE: 'swiphtgreen-backend', USE_REAL_DB_LOCALLY: 'true' }), {
        isCloudRun: true,
        isDevMock: false
    });
    assert.deepStrictEqual(resolveDbMode({ K_SERVICE: 'swiphtgreen-backend', USE_MOCK_DB: 'true' }), {
        isCloudRun: true,
        isDevMock: false
    });

    const mockStore = {};
    let persistCount = 0;
    const mockDbHelper = createDbHelper({
        db: null,
        mockStore,
        isDevMock: true,
        isCloudRun: false,
        persistMockStore: () => { persistCount += 1; }
    });

    await mockDbHelper.setDoc('sessions', 'session-1', { email: 'person@example.com' });
    assert.strictEqual((await mockDbHelper.getDoc('sessions', 'session-1')).data().email, 'person@example.com');
    await mockDbHelper.setDoc('admin_events', 'event-1', { emailed: false, nested: { value: 1 } });
    await mockDbHelper.updateDoc('admin_events', 'event-1', {
        emailed: true,
        'nested.value': 2
    });
    assert.deepStrictEqual(await mockDbHelper.getCollection('admin_events', [
        { field: 'emailed', operator: '==', value: true }
    ]), [{ id: 'event-1', data: { emailed: true, nested: { value: 2 } } }]);

    const rateLimitStore = new FirestoreRateLimitStore(mockDbHelper, 1000);
    const firstHit = await rateLimitStore.increment('client-ip');
    const secondHit = await rateLimitStore.increment('client-ip');
    assert.strictEqual(firstHit.totalHits, 1);
    assert.strictEqual(secondHit.totalHits, 2);

    const windowResults = await Promise.all([
        mockDbHelper.consumeSlidingWindow('rate_limits', 'email-window', 1000, 10000, 3),
        mockDbHelper.consumeSlidingWindow('rate_limits', 'email-window', 1001, 10000, 3),
        mockDbHelper.consumeSlidingWindow('rate_limits', 'email-window', 1002, 10000, 3),
        mockDbHelper.consumeSlidingWindow('rate_limits', 'email-window', 1003, 10000, 3)
    ]);
    assert.deepStrictEqual(windowResults.map(result => result.allowed), [true, true, true, false]);
    assert.ok(persistCount >= 4);

    const firestoreError = new Error('Firestore unavailable');
    const failingDb = {
        collection() {
            return {
                doc() {
                    return {
                        get: async () => { throw firestoreError; },
                        set: async () => { throw firestoreError; }
                    };
                }
            };
        }
    };
    const firestoreDbHelper = createDbHelper({
        db: failingDb,
        mockStore: {},
        isDevMock: false,
        isCloudRun: true,
        persistMockStore: () => {
            throw new Error('Mock persistence must not run in Cloud Run');
        }
    });
    await assert.rejects(
        firestoreDbHelper.getDoc('users', 'person@example.com'),
        error => error === firestoreError
    );
    await assert.rejects(
        firestoreDbHelper.setDoc('users', 'person@example.com', {}),
        error => error === firestoreError
    );

    console.log('Database helper tests passed.');
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
