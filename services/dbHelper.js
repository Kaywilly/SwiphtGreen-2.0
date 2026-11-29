const crypto = require('crypto');
const fs = require('fs');

function resolveDbMode(env = process.env) {
    const isCloudRun = Boolean(env.K_SERVICE);
    if (!isCloudRun && env.USE_MOCK_DB === 'true') {
        return { isCloudRun: false, isDevMock: true };
    }
    const keyPath = env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH || env.GCS_KEY_PATH;
    const hasKeyFile = Boolean(keyPath && fs.existsSync(keyPath));
    const isDevMock = !isCloudRun && env.USE_REAL_DB_LOCALLY !== 'true' && !hasKeyFile;
    return { isCloudRun, isDevMock };
}

function loadMockStore(mockStore, filePath, isDevMock, isCloudRun) {
    if (!isDevMock || isCloudRun || !fs.existsSync(filePath)) {
        return;
    }

    try {
        const fileData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        Object.assign(mockStore, fileData);
        console.log('[DevMock] Restored local data from mockStore.json.');
    } catch (error) {
        console.error('[DevMock] Failed to load mockStore.json:', error);
        throw error;
    }
}

function createDbHelper({ db, mockStore, isDevMock, isCloudRun, persistMockStore }) {
    function applyUpdates(target, data) {
        for (const [field, value] of Object.entries(data)) {
            const parts = field.split('.');
            let current = target;
            for (const part of parts.slice(0, -1)) {
                current[part] = current[part] && typeof current[part] === 'object'
                    ? current[part]
                    : {};
                current = current[part];
            }
            current[parts[parts.length - 1]] = value;
        }
    }

    function collectionStore(collection) {
        if (!mockStore[collection]) {
            mockStore[collection] = {};
        }
        return mockStore[collection];
    }

    function persist() {
        if (isDevMock && !isCloudRun) {
            persistMockStore();
        }
    }

    function matchesFilters(data, filters) {
        return filters.every(({ field, operator, value }) => {
            const fieldValue = field.split('.').reduce((current, part) => current && current[part], data);
            if (operator === '==') {
                return fieldValue === value;
            }
            throw new Error(`Unsupported mock query operator: ${operator}`);
        });
    }

    return {
        async getDoc(collection, docId) {
            if (!isDevMock) {
                const snap = await db.collection(collection).doc(docId).get();
                return { exists: snap.exists, data: () => snap.data() };
            }

            const data = collectionStore(collection)[docId];
            return { exists: !!data, data: () => data };
        },

        async checkConnection() {
            if (!isDevMock) {
                await db.collection('user_configs').limit(1).get();
            }
        },

        async setDoc(collection, docId, data, options) {
            if (!isDevMock) {
                await db.collection(collection).doc(docId).set(data, options);
                return true;
            }

            const docs = collectionStore(collection);
            docs[docId] = options && options.merge
                ? { ...(docs[docId] || {}), ...data }
                : data;
            persist();
            return true;
        },

        async updateDoc(collection, docId, data) {
            if (!isDevMock) {
                await db.collection(collection).doc(docId).update(data);
                return true;
            }

            const docs = collectionStore(collection);
            const updated = { ...(docs[docId] || {}) };
            applyUpdates(updated, data);
            docs[docId] = updated;
            persist();
            return true;
        },

        async deleteDoc(collection, docId) {
            if (!isDevMock) {
                await db.collection(collection).doc(docId).delete();
                return true;
            }

            delete collectionStore(collection)[docId];
            persist();
            return true;
        },

        async getCollection(collection, filters = []) {
            if (!isDevMock) {
                let query = db.collection(collection);
                for (const { field, operator, value } of filters) {
                    query = query.where(field, operator, value);
                }
                const snapshot = await query.get();
                return snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
            }

            return Object.entries(collectionStore(collection))
                .filter(([, data]) => matchesFilters(data, filters))
                .map(([id, data]) => ({ id, data }));
        },

        async addDoc(collection, data) {
            if (!isDevMock) {
                const docRef = await db.collection(collection).add(data);
                return docRef.id;
            }

            const id = `mock_${crypto.randomBytes(12).toString('hex')}`;
            collectionStore(collection)[id] = data;
            persist();
            return id;
        },

        async consumeSlidingWindow(collection, docId, now, windowMs, maxRequests) {
            if (!isDevMock) {
                const ref = db.collection(collection).doc(docId);
                return db.runTransaction(async transaction => {
                    const snapshot = await transaction.get(ref);
                    const requests = (snapshot.exists ? snapshot.get('requests') || [] : [])
                        .filter(timestamp => now - timestamp < windowMs);
                    if (requests.length >= maxRequests) {
                        return { allowed: false };
                    }
                    requests.push(now);
                    transaction.set(ref, { requests });
                    return { allowed: true };
                });
            }

            const docs = collectionStore(collection);
            const requests = (docs[docId] && docs[docId].requests || [])
                .filter(timestamp => now - timestamp < windowMs);
            if (requests.length >= maxRequests) {
                return { allowed: false };
            }
            requests.push(now);
            docs[docId] = { requests };
            persist();
            return { allowed: true };
        },

        async incrementCounter(collection, docId, now, windowMs) {
            if (!isDevMock) {
                const ref = db.collection(collection).doc(docId);
                return db.runTransaction(async transaction => {
                    const snapshot = await transaction.get(ref);
                    const previousResetAt = snapshot.exists ? snapshot.get('resetAt') : 0;
                    const resetAt = previousResetAt > now ? previousResetAt : now + windowMs;
                    const totalHits = previousResetAt > now
                        ? Number(snapshot.get('totalHits') || 0) + 1
                        : 1;
                    transaction.set(ref, { totalHits, resetAt });
                    return { totalHits, resetTime: new Date(resetAt) };
                });
            }

            const docs = collectionStore(collection);
            const current = docs[docId] || {};
            const resetAt = current.resetAt > now ? current.resetAt : now + windowMs;
            const totalHits = current.resetAt > now ? Number(current.totalHits || 0) + 1 : 1;
            docs[docId] = { totalHits, resetAt };
            persist();
            return { totalHits, resetTime: new Date(resetAt) };
        },

        async decrementCounter(collection, docId, now) {
            if (!isDevMock) {
                const ref = db.collection(collection).doc(docId);
                await db.runTransaction(async transaction => {
                    const snapshot = await transaction.get(ref);
                    if (!snapshot.exists || snapshot.get('resetAt') <= now) {
                        return;
                    }
                    const totalHits = Math.max(0, Number(snapshot.get('totalHits') || 0) - 1);
                    transaction.set(ref, { totalHits, resetAt: snapshot.get('resetAt') });
                });
                return;
            }

            const current = collectionStore(collection)[docId];
            if (current && current.resetAt > now) {
                current.totalHits = Math.max(0, Number(current.totalHits || 0) - 1);
                persist();
            }
        }
    };
}

class FirestoreRateLimitStore {
    constructor(dbHelper, windowMs) {
        this.dbHelper = dbHelper;
        this.windowMs = windowMs;
    }

    init(options) {
        this.windowMs = options.windowMs;
    }

    getDocumentId(key) {
        return `global_ip_${crypto.createHash('sha256').update(key).digest('hex')}`;
    }

    async increment(key) {
        return this.dbHelper.incrementCounter('rate_limits', this.getDocumentId(key), Date.now(), this.windowMs);
    }

    async decrement(key) {
        await this.dbHelper.decrementCounter('rate_limits', this.getDocumentId(key), Date.now());
    }

    async resetKey(key) {
        await this.dbHelper.deleteDoc('rate_limits', this.getDocumentId(key));
    }
}

module.exports = {
    createDbHelper,
    FirestoreRateLimitStore,
    loadMockStore,
    resolveDbMode
};
