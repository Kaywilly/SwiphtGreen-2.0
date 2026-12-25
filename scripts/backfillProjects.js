require('dotenv').config();
const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');
const { resolveDbMode } = require('../services/dbHelper');

const isApply = process.argv.includes('--apply');
const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH;
const isMock = process.env.USE_MOCK_DB === 'true' || process.env.USE_REAL_DB_LOCALLY !== 'true';

console.log('--- Backfill Projects Migration Script ---');
console.log(`Execution Mode: ${isApply ? 'APPLY (WRITING TO DB)' : 'DRY RUN (NO CHANGES SAVED)'}`);
console.log(`Database Mode:  ${isMock ? 'MOCK STORE' : 'FIRESTORE'}`);

/**
 * Converts a commencement date string into an ISO UTC timestamp representing 23:59 Lagos time (UTC+1).
 * 23:59 WAT = 22:59 UTC.
 */
function convertCommencementDateToLagosIso(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;

    // Build UTC date string for 22:59:00.000Z
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return new Date(`${y}-${m}-${day}T22:59:00.000Z`).toISOString();
}

async function runBackfill() {
    const now = new Date();
    const nowIso = now.toISOString();

    if (!isMock) {
        const serviceAccount = require(path.resolve(saPath));
        admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
        const db = admin.firestore();

        const configsSnap = await db.collection('user_configs').where('status', '==', 'RECEIPT_ISSUED').get();
        console.log(`Found ${configsSnap.size} configurations with RECEIPT_ISSUED in Firestore.`);

        let createdCount = 0;
        for (const doc of configsSnap.docs) {
            const config = doc.data();
            const configId = doc.id;

            // Check if project already exists for this config
            const existingProjects = await db.collection('projects').where('configId', '==', configId).limit(1).get();
            if (!existingProjects.empty) {
                console.log(`[Skip] Project already exists for config #${configId}`);
                continue;
            }

            const rawCommencement = (config.receiptDetails && config.receiptDetails.commencementDate) || config.commencementDate;
            const plannedStartAt = convertCommencementDateToLagosIso(rawCommencement);

            let status = 'SCHEDULED';
            let pendingReason = null;

            if (!plannedStartAt) {
                status = 'PENDING';
                pendingReason = 'No date set';
            } else if (plannedStartAt <= nowIso) {
                status = 'PENDING';
                pendingReason = 'Imported: planned date already passed';
            }

            const projectData = {
                configId,
                customerName: config.customerName || 'Valued Customer',
                customerEmail: config.customerEmail || '',
                customerPhone: config.customerPhone || '',
                configName: config.configName || `Solar Setup (${config.specs?.panelCount || 0} Panels)`,
                status,
                plannedStartAt,
                pendingReason,
                autoPendingAt: null,
                statusEmailSent: false,
                adminEmailSent: false,
                statusHistory: [
                    {
                        status,
                        by: 'system_import',
                        note: pendingReason || 'Imported from receipt',
                        timestamp: nowIso
                    }
                ],
                createdAt: config.createdAt || nowIso,
                updatedAt: nowIso
            };

            console.log(`[Plan] Create project for config #${configId}: Status=${status}, PlannedStartAt=${plannedStartAt || 'NONE'}, Reason=${pendingReason || 'N/A'}`);

            if (isApply) {
                await db.collection('projects').add(projectData);
                createdCount++;
            }
        }

        console.log(`Backfill finished. ${isApply ? `Created ${createdCount} project(s).` : 'Dry run complete. Run with --apply to commit.'}`);

    } else {
        const MOCK_STORE_FILE = path.resolve(__dirname, '../mockStore.json');
        if (!fs.existsSync(MOCK_STORE_FILE)) {
            fs.writeFileSync(MOCK_STORE_FILE, JSON.stringify({ user_configs: {}, projects: {} }, null, 4));
        }

        const mockStore = JSON.parse(fs.readFileSync(MOCK_STORE_FILE, 'utf8'));
        if (!mockStore.projects) {
            mockStore.projects = {};
        }

        const configs = mockStore.user_configs || {};
        const configEntries = Object.entries(configs).filter(([, cfg]) => cfg.status === 'RECEIPT_ISSUED');
        console.log(`Found ${configEntries.length} configurations with RECEIPT_ISSUED in mockStore.json.`);

        let createdCount = 0;
        for (const [configId, config] of configEntries) {
            const existing = Object.values(mockStore.projects).find(p => p.configId === configId);
            if (existing) {
                console.log(`[Skip] Project already exists in mock store for config #${configId}`);
                continue;
            }

            const rawCommencement = (config.receiptDetails && config.receiptDetails.commencementDate) || config.commencementDate;
            const plannedStartAt = convertCommencementDateToLagosIso(rawCommencement);

            let status = 'SCHEDULED';
            let pendingReason = null;

            if (!plannedStartAt) {
                status = 'PENDING';
                pendingReason = 'No date set';
            } else if (plannedStartAt <= nowIso) {
                status = 'PENDING';
                pendingReason = 'Imported: planned date already passed';
            }

            const projectId = `proj_${configId}_${Date.now()}`;
            const projectData = {
                id: projectId,
                configId,
                customerName: config.customerName || 'Valued Customer',
                customerEmail: config.customerEmail || '',
                customerPhone: config.customerPhone || '',
                configName: config.configName || `Solar Setup (${config.specs?.panelCount || 0} Panels)`,
                status,
                plannedStartAt,
                pendingReason,
                autoPendingAt: null,
                statusEmailSent: false,
                adminEmailSent: false,
                statusHistory: [
                    {
                        status,
                        by: 'system_import',
                        note: pendingReason || 'Imported from receipt',
                        timestamp: nowIso
                    }
                ],
                createdAt: config.createdAt || nowIso,
                updatedAt: nowIso
            };

            console.log(`[Plan] Create project for config #${configId}: Status=${status}, PlannedStartAt=${plannedStartAt || 'NONE'}, Reason=${pendingReason || 'N/A'}`);

            if (isApply) {
                mockStore.projects[projectId] = projectData;
                createdCount++;
            }
        }

        if (isApply) {
            fs.writeFileSync(MOCK_STORE_FILE, JSON.stringify(mockStore, null, 4), 'utf8');
        }

        console.log(`Backfill finished. ${isApply ? `Created ${createdCount} project(s) in mockStore.json.` : 'Dry run complete. Run with --apply to commit.'}`);
    }
}

runBackfill().catch(err => {
    console.error('Backfill failed:', err);
});
