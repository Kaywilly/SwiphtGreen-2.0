require('dotenv').config();
const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH;
const isMock = !saPath || !fs.existsSync(saPath);

console.log('--- Gift Power Statuses Migration Script ---');
console.log(`Database Mode: ${isMock ? 'MOCK STORE' : 'FIRESTORE'}`);

const statusMapping = {
    'new': 'prospect',
    'contacted': 'nurturing',
    'in_progress': 'committed_to_pay',
    'completed': 'closed_won',
    'declined': 'closed_lost',
    'closed': 'closed_lost'
};

async function runMigration() {
    let records = [];

    if (!isMock) {
        // Initialize Firebase Admin
        const serviceAccount = require(path.resolve(saPath));
        admin.initializeApp({
            credential: admin.credential.cert(serviceAccount)
        });
        const db = admin.firestore();
        
        const snap = await db.collection('gift_power_submissions').get();
        console.log(`Fetched ${snap.size} submissions from Firestore.`);
        
        let migratedCount = 0;
        for (const doc of snap.docs) {
            const data = doc.data();
            const oldStatus = data.status || 'prospect';
            
            if (statusMapping[oldStatus]) {
                const newStatus = statusMapping[oldStatus];
                await db.collection('gift_power_submissions').doc(doc.id).update({
                    status: newStatus,
                    updatedAt: new Date().toISOString()
                });
                console.log(`Migrated doc ${doc.id} [${data.fullName}]: ${oldStatus} -> ${newStatus}`);
                migratedCount++;
            } else {
                console.log(`Doc ${doc.id} [${data.fullName}] already has new status: ${oldStatus}`);
            }
        }
        console.log(`Migration finished. Migrated ${migratedCount} records in Firestore.`);
    } else {
        // Migrate mockStore.json
        const MOCK_STORE_FILE = path.resolve(__dirname, '../mockStore.json');
        if (!fs.existsSync(MOCK_STORE_FILE)) {
            console.warn('mockStore.json not found. Creating a blank one.');
            fs.writeFileSync(MOCK_STORE_FILE, JSON.stringify({ gift_power_submissions: {} }, null, 4));
        }
        
        const mockStore = JSON.parse(fs.readFileSync(MOCK_STORE_FILE, 'utf8'));
        const submissions = mockStore.gift_power_submissions || {};
        const entries = Object.entries(submissions);
        console.log(`Fetched ${entries.length} submissions from mockStore.json.`);
        
        let migratedCount = 0;
        entries.forEach(([id, record]) => {
            const oldStatus = record.status || 'prospect';
            if (statusMapping[oldStatus]) {
                const newStatus = statusMapping[oldStatus];
                record.status = newStatus;
                record.updatedAt = new Date().toISOString();
                console.log(`Migrated mock doc ${id} [${record.fullName}]: ${oldStatus} -> ${newStatus}`);
                migratedCount++;
            } else {
                console.log(`Mock doc ${id} [${record.fullName}] already has new status: ${oldStatus}`);
            }
        });
        
        fs.writeFileSync(MOCK_STORE_FILE, JSON.stringify(mockStore, null, 4), 'utf8');
        console.log(`Migration finished. Migrated ${migratedCount} records in mockStore.json.`);
    }
}

runMigration().catch(err => {
    console.error('Migration failed:', err);
});
