
require('dotenv').config({ override: true });
const express = require('express');
const axios = require('axios');
const bodyParser = require('body-parser');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { google } = require('googleapis');
const { Storage } = require('@google-cloud/storage');

const { createDbHelper, FirestoreRateLimitStore, loadMockStore, resolveDbMode } = require('./services/dbHelper');
const { calculateSystemPackage, getPowerProfile } = require('./utils/solarSizingEngine');
const { getSheetsData, getAuthorizedUsers, getACClasses, getApplianceLoads, getRegistrations, getInvestmentPortals, getInvestmentBreakdowns, getPayouts, addRegistration, addPayout, updateRegistrationStatus, getDeals } = require('./services/sheetsService');
const { getUsdToNgnRate } = require('./services/currencyService');
const { sendOtpEmail, sendQuoteEmail, sendBookingConfirmationEmail, sendRSVPReminderEmail, sendReceiptEmail, sendInvestorPledgeEmail, sendInvestorApprovalEmail, sendInvestorPayoutEmail, sendGiftPowerConfirmationEmail, sendGiftPowerInternalNotificationEmail, sendAdminDigestEmail, sendInstallationRSVPReminderEmail, generateReceiptPdf } = require('./services/emailService');
const { getAvailableSlots, createSurveyEvent, getCalendarEvent, deleteCalendarEvent, createInstallationKickoffEvent } = require('./services/calendarService');
const { createEventLogService } = require('./services/eventLogService');
const { initProjectService, flipOverduePending } = require('./services/projectService');

// --- Initialization ---
const app = express();
const port = process.env.PORT || 3000;
const { isCloudRun, isDevMock } = resolveDbMode();
const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || 'swiphtgreen-prod';

let db, storage, bucket;
let dbHelper;

if (!isDevMock) {
    const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH;
    if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
        const serviceAccount = require(serviceAccountPath);
        initializeApp({ credential: cert(serviceAccount), projectId });
    } else {
        initializeApp({ projectId });
    }
    db = getFirestore();

    const storageOptions = { projectId };
    if (process.env.GCS_KEY_PATH && fs.existsSync(process.env.GCS_KEY_PATH)) {
        storageOptions.keyFilename = process.env.GCS_KEY_PATH;
    }
    storage = new Storage(storageOptions);
    bucket = storage.bucket(process.env.GCS_BUCKET_NAME || 'swiphtgreen-media');
} else {
    console.warn('*** LOCAL MOCK DATABASE ENABLED. No Firestore writes will be made. Set USE_REAL_DB_LOCALLY=true only when intentionally testing against Firestore. ***');
    db = null;
    storage = {
        bucket: () => ({
            // Mock any required GCS functions here
        })
    };
    bucket = storage.bucket();
}

// --- Middleware ---
// Secure HTTP headers
app.use(helmet({
    contentSecurityPolicy: false // Disabled for fonts/external stylesheets compatibility
}));

// API Rate Limiting (DDoS & Scan Protection)
const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000, // limit each IP to 1000 requests per 15 mins
    message: { error: 'Too many requests from this IP, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
    store: new FirestoreRateLimitStore({
        incrementCounter: (...args) => dbHelper.incrementCounter(...args),
        decrementCounter: (...args) => dbHelper.decrementCounter(...args),
        deleteDoc: (...args) => dbHelper.deleteDoc(...args)
    }, 15 * 60 * 1000)
});
app.use('/api', globalLimiter);

// Raw body parser for Kuda webhook verification
app.use(express.json({
    verify: (req, res, buf) => {
        req.rawBody = buf;
    }
}));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public'), {
    extensions: ['html', 'htm'],
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.xml')) {
            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        } else if (filePath.endsWith('robots.txt')) {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        }
    }
}));


// --- API Routes ---

/**
 * @route POST /api/kuda/webhook
 * @description Handles Kuda Bank webhook for payment notifications.
 * @access Public
 */
app.post('/api/kuda/webhook', async (req, res) => {
    const signature = req.headers['x-kuda-signature'];
    const secret = process.env.KUDA_WEBHOOK_SECRET;

    if (!signature) {
        return res.status(401).send('No signature found');
    }

    const hash = crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');

    if (hash !== signature) {
        return res.status(401).send('Invalid signature');
    }

    const { event, data } = req.body;

    if (event === 'transfer.successful') {
        const orderRef = data.reference;
        const transactionId = data.transactionId;

        try {
            const orders = await dbHelper.getCollection('orders', [
                { field: 'orderReferenceCode', operator: '==', value: orderRef }
            ]);
            if (orders.length === 0) {
                console.log('No matching orders found.');
            } else {
                await Promise.all(orders.map(order => dbHelper.updateDoc('orders', order.id, {
                    status: 'PAYMENT_RECEIVED',
                    'paymentTracking.kudaTransactionId': transactionId
                })));
            }
        } catch (error) {
            console.error('Error updating order:', error);
            return res.status(500).send('Failed to update order.');
        }
    }

    res.status(200).send('Webhook received');
});

/**
 * @route GET /api/weather
 * @description Proxy endpoint to fetch current weather and UV index from Open-Meteo, bypassing client-side CORS and adblocker issues.
 * @access Public
 */
app.get('/api/weather', async (req, res) => {
    const { latitude, longitude } = req.query;

    if (!latitude || !longitude) {
        return res.status(400).json({ error: 'Latitude and longitude query parameters are required.' });
    }

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=uv_index&current_weather=true`;
        const response = await axios.get(url, { timeout: 5000 });
        return res.json(response.data);
    } catch (err) {
        console.error('[WeatherProxy] Failed to fetch weather data from Open-Meteo:', err.message);
        return res.status(502).json({ error: 'Failed to retrieve weather from Open-Meteo server-side.' });
    }
});

/**
 * @route GET /api/sizing
 * @description Computes solar package sizing using sheets database pricing and variables.
 * @access Public
 */
app.get('/api/sizing', async (req, res, next) => {
    try {
        const panels = parseInt(req.query.panels, 10);
        const wattage = parseInt(req.query.wattage, 10);

        if (isNaN(panels) || panels < 4) {
            return res.status(400).json({ error: 'Invalid or missing "panels" parameter. Must be an integer of at least 4.' });
        }

        if (isNaN(wattage) || wattage <= 0) {
            return res.status(400).json({ error: 'Invalid or missing "wattage" parameter. Must be a positive integer.' });
        }

        const packageResult = await calculateSystemPackage(panels, wattage);
        const usdRate = await getUsdToNgnRate();
        if (packageResult && packageResult.financials) {
            packageResult.financials.usd_to_ngn_rate = usdRate;
        }

        const [applianceLoads, acClasses] = await Promise.all([
            getApplianceLoads(),
            getACClasses()
        ]);

        const pv_kWp = packageResult.systemMetrics.pv_kWp;
        const reliableNightLoadWatts = packageResult.backupPerformance.reliable_night_load_watts;
        const inverterCount = packageResult.hardwareCounts.inverter.count;
        const inverterModel = packageResult.hardwareCounts.inverter.model;
        const inverter_kVA = (parseInt(inverterModel, 10) || 5) * inverterCount;
        const totalBatteryKwh = packageResult.hardwareCounts.battery.total_capacity_kWh;

        const powerProfile = getPowerProfile(
            pv_kWp,
            reliableNightLoadWatts,
            inverter_kVA,
            applianceLoads,
            acClasses,
            totalBatteryKwh
        );
        
        // Include raw variables so the frontend can dynamically load descriptive content (e.g. appliance profiles)
        const sheetsData = await getSheetsData();
        const variables = sheetsData.variables || {};

        return res.json({
            ...packageResult,
            variables,
            powerProfile
        });
    } catch (error) {
        console.error('[Sizing API Route] Sizing calculation failed:', error);
        return res.status(500).json({ error: 'Sizing calculation failed', details: error.message });
    }
});

/**
 * @route GET /api/config
 * @description Retrieves key economic variables from Google Sheets.
 * @access Public
 */
app.get('/api/config', async (req, res) => {
    try {
        const sheetsData = await getSheetsData();
        const variables = sheetsData.variables || {};
        const usdRate = await getUsdToNgnRate();

        return res.json({
            UTILITY_KWH_RATE: parseFloat(variables['UTILITY_KWH_RATE'] || 0),
            PEAK_SUN_HOURS: parseFloat(variables['PEAK_SUN_HOURS'] || 4.5),
            SYSTEM_EFFICIENCY: parseFloat(variables['SYSTEM_EFFICIENCY'] || 0.82),
            GRID_HOURS_DEFAULT: parseFloat(variables['GRID_HOURS_DEFAULT'] || 6),
            GENERATOR_RATE_PETROL_PER_KWH: parseFloat(variables['GENERATOR_RATE_PETROL_PER_KWH'] || 421),
            CAPEX_MULTIPLIER_PER_WATT: parseFloat(variables['CAPEX_MULTIPLIER_PER_WATT'] || 400),
            USD_TO_NGN_RATE: usdRate,
            pricing: sheetsData.pricing || {}
        });
    } catch (error) {
        console.error('[Config API Route] Failed to fetch configuration:', error);
        return res.status(500).json({ error: 'Config fetch failed', details: error.message });
    }
});

/**
 * @route GET /api/hardware-catalog
 * @description Retrieves full hardware inventory catalog directly from Google Sheets.
 * @access Public
 */
app.get('/api/hardware-catalog', async (req, res) => {
    try {
        const sheetsData = await getSheetsData();
        return res.json({ pricing: sheetsData.pricing || {} });
    } catch (error) {
        console.error('[Catalog API Route] Failed to fetch catalog:', error);
        return res.status(500).json({ error: 'Catalog fetch failed', details: error.message });
    }
});

/**
 * @route GET /api/deals
 * @description Retrieves promotional deals bundles from Google Sheets, calculating standard CapEx vs deal price.
 * @access Public
 */
app.get('/api/deals', async (req, res) => {
    try {
        const [deals, sheetsData, usdRate] = await Promise.all([
            getDeals(),
            getSheetsData(),
            getUsdToNgnRate()
        ]);

        const { pricing, variables } = sheetsData;
        const getPrice = (specKey) => {
            const item = pricing && pricing[specKey];
            if (!item) return 0;
            return parseFloat(item.Unit_Cost_Naira || item.unit_price_ngn || 0);
        };

        const baselineKey = (variables && variables['BASELINE_PANEL_KEY']) || 'JINKO_530W';
        const baselineWattage = parseFloat((variables && variables['BASELINE_PANEL_WATTAGE']) || 530);
        const baselinePanelPrice = getPrice(baselineKey) || 135000;
        const pricePerWatt = baselinePanelPrice / baselineWattage;

        const enrichedDeals = deals.map(deal => {
            const panelCount = deal.panel_count;
            const panelWattage = deal.panel_wattage || 530;
            const inverterModel = deal.inverter_size || '5KVA';
            const inverterCount = 1;
            const bat5Count = deal.battery_5kwh_count || 0;
            const bat15Count = deal.battery_15kwh_count || 0;

            const costPanels = panelCount * panelWattage * pricePerWatt;
            const invPrice = getPrice(inverterModel) || (inverterModel.includes('15') ? 2200000 : (inverterModel.includes('10') ? 1450000 : 750000));
            const bat5Price = getPrice('5KWH') || 1100000;
            const bat15Price = getPrice('15KWH') || 2900000;

            const costInverters = inverterCount * invPrice;
            const costBatteries = (bat5Count * bat5Price) + (bat15Count * bat15Price);

            const hardwareTotalNgn = costPanels + costInverters + costBatteries;
            const serviceChargeNgn = Math.round(hardwareTotalNgn * 0.20);
            const standardPriceNgn = Math.round(hardwareTotalNgn + serviceChargeNgn);

            const dealPriceNgn = deal.deal_price_ngn;
            const discountNgn = Math.max(0, standardPriceNgn - dealPriceNgn);
            const discountPercent = standardPriceNgn > 0 ? Math.round((discountNgn / standardPriceNgn) * 100) : 0;

            const rate = usdRate || 1400;
            const standardPriceUsd = Math.round(standardPriceNgn / rate);
            const dealPriceUsd = Math.round(dealPriceNgn / rate);
            const discountUsd = Math.max(0, standardPriceUsd - dealPriceUsd);

            const pv_kWp = parseFloat(((panelCount * panelWattage) / 1000).toFixed(2));
            const daily_kWh = parseFloat((pv_kWp * 4.5 * 0.82).toFixed(1));
            const totalBatteryKwh = (bat5Count * 5) + (bat15Count * 15);

            return {
                ...deal,
                standard_price_ngn: standardPriceNgn,
                standard_price_usd: standardPriceUsd,
                deal_price_usd: dealPriceUsd,
                discount_ngn: discountNgn,
                discount_usd: discountUsd,
                discount_percent: discountPercent,
                pv_kwp: pv_kWp,
                daily_generation_kwh: daily_kWh,
                total_battery_kwh: totalBatteryKwh,
                terms_notice: "Deal pricing is available subject to hardware availability and stock verification."
            };
        });

        return res.json({ deals: enrichedDeals, usdRate });
    } catch (error) {
        console.error('[Deals API Route] Failed to fetch deals:', error);
        return res.status(500).json({ error: 'Deals fetch failed', details: error.message });
    }
});

/**
 * @route POST /api/calculate-custom
 * @description Recalculates quote pricing dynamically based on individual hardware overrides.
 * @access Public
 */
app.post('/api/calculate-custom', async (req, res) => {
    try {
        const { specs } = req.body;
        if (!specs) {
            return res.status(400).json({ error: 'Missing specs block in body.' });
        }
        const panelCount = parseInt(specs.panelCount, 10);
        const panelWattage = parseInt(specs.panelWattage, 10);
        const inverterCount = parseInt(specs.inverterCount, 10);
        const inverterModel = specs.inverterModel || '5KVA';
        const battery5kwhCount = parseInt(specs.battery5kwhCount || 0, 10);
        const battery15kwhCount = parseInt(specs.battery15kwhCount || 0, 10);

        const sheetsData = await getSheetsData();
        const { pricing, variables } = sheetsData;

        const getPrice = (specKey) => {
            const item = pricing[specKey];
            if (!item) throw new Error(`Missing pricing for ${specKey}`);
            return parseFloat(item.Unit_Cost_Naira || item.unit_price_ngn);
        };

        const baselineKey = variables['BASELINE_PANEL_KEY'] || 'JINKO_530W';
        const baselineWattage = parseFloat(variables['BASELINE_PANEL_WATTAGE'] || 530);
        const pricePerWatt = getPrice(baselineKey) / baselineWattage;

        const costPanels = panelCount * panelWattage * pricePerWatt;
        const costInverters = inverterCount * getPrice(inverterModel);
        const costBatteries = (battery5kwhCount * getPrice('5KWH')) + (battery15kwhCount * getPrice('15KWH'));

        const hardwareTotalNgn = costPanels + costInverters + costBatteries;
        const serviceChargeNgn = Math.round(hardwareTotalNgn * 0.20);
        const totalCapExNgn = hardwareTotalNgn + serviceChargeNgn;

        const pv_kWp = (panelCount * panelWattage) / 1000;
        const peakSunHours = parseFloat(variables['PEAK_SUN_HOURS'] || 4.5);
        const systemEfficiency = parseFloat(variables['SYSTEM_EFFICIENCY'] || 0.82);
        const daily_kWh = pv_kWp * peakSunHours * systemEfficiency;

        const utilityKwhRate = parseFloat(variables['UTILITY_KWH_RATE'] || 0);
        const gridHoursDefault = parseFloat(variables['GRID_HOURS_DEFAULT'] || 6);
        const generatorRatePetrol = parseFloat(variables['GENERATOR_RATE_PETROL_PER_KWH'] || 421);
        const effectiveRate = (gridHoursDefault / 24) * utilityKwhRate + ((24 - gridHoursDefault) / 24) * generatorRatePetrol;
        const annualSavings = daily_kWh * 365 * effectiveRate;
        const paybackYears = annualSavings > 0 ? (totalCapExNgn / annualSavings) : 0;

        const totalBatteryKwh = (battery5kwhCount * 5) + (battery15kwhCount * 15);
        const usableKwh = totalBatteryKwh * 0.80 * 0.90;
        const reliableNightLoadWatts = Math.round(((usableKwh * 1000) / 13) * 0.85);

        const usdRate = await getUsdToNgnRate();

        const [applianceLoads, acClasses] = await Promise.all([
            getApplianceLoads(),
            getACClasses()
        ]);

        const inverter_kVA = (parseInt(inverterModel, 10) || 5) * inverterCount;
        const powerProfile = getPowerProfile(
            pv_kWp,
            reliableNightLoadWatts,
            inverter_kVA,
            applianceLoads,
            acClasses,
            totalBatteryKwh
        );

        return res.json({
            specs: { panelCount, panelWattage, inverterCount, inverterModel, battery5kwhCount, battery15kwhCount },
            systemMetrics: { pv_kWp: parseFloat(pv_kWp.toFixed(2)), daily_generation_kWh: parseFloat(daily_kWh.toFixed(2)) },
            backupPerformance: { total_storage_kWh: totalBatteryKwh, usable_storage_kWh: parseFloat(usableKwh.toFixed(2)), reliable_night_load_watts: reliableNightLoadWatts },
            pricing: { hardwareTotalNgn, serviceChargeNgn, totalCapExNgn, usdRate },
            powerProfile
        });
    } catch (error) {
        console.error('[CalculateCustom] Calculation failed:', error);
        return res.status(500).json({ error: 'Custom calculation failed', details: error.message });
    }
});


// --- Interactive Configuration System Support & RBAC ---

const mockStore = {
    otps: {},
    sessions: {},
    rate_limits: {},
    users: {},
    user_configs: {},
    booked_slots: {},
    gift_power_submissions: {},
    gift_power_bookings: {},
    admin_events: {},
    admin_tab_state: {},
    projects: {}
};

const MOCK_STORE_FILE = path.resolve(__dirname, 'mockStore.json');

function saveMockStore() {
    if (!isDevMock || isCloudRun) {
        return;
    }
    fs.writeFileSync(MOCK_STORE_FILE, JSON.stringify(mockStore, null, 4), 'utf8');
}

loadMockStore(mockStore, MOCK_STORE_FILE, isDevMock, isCloudRun);
dbHelper = createDbHelper({
    db,
    mockStore,
    isDevMock,
    isCloudRun,
    persistMockStore: saveMockStore
});
const { logAdminEvent } = createEventLogService(dbHelper);
initProjectService({ dbHelper, logAdminEvent });

/**
 * Parses cookies from raw request headers.
 */
function getCookie(req, name) {
    const cookies = req.headers.cookie;
    if (!cookies) return null;
    const match = cookies.match(new RegExp('(^| )' + name + '=([^;]+)'));
    if (match) return match[2];
    return null;
}

/**
 * Access Control and Session Verification Middleware
 */
async function requireAuth(req, res, next) {
    const sessionToken = getCookie(req, 'swipht_session');
    if (!sessionToken) {
        return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }

    try {
        const sessionDoc = await dbHelper.getDoc('sessions', sessionToken);
        const session = sessionDoc.exists ? sessionDoc.data() : null;

        if (!session) {
            return res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
        }

        if (new Date() > new Date(session.expiresAt)) {
            await dbHelper.deleteDoc('sessions', sessionToken);
            return res.status(401).json({ error: 'Session expired. Please log in again.' });
        }

        req.user = session;
        next();
    } catch (err) {
        console.error('[AuthMiddleware] Error verifying session:', err);
        return res.status(500).json({ error: 'Authentication check failed.' });
    }
}

/**
 * @route POST /api/auth/request-otp
 * @description Generates a 6-digit access OTP, rate-limits, and sends via Brevo.
 * @access Public
 */
app.post('/api/auth/request-otp', async (req, res) => {
    const email = String(req.body.email || '').toLowerCase().trim();
    if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'Valid email address is required.' });
    }

    const now = Date.now();

    try {
        // Rate limiting OTP requests: max 3 requests per 10 minutes per email
        const requestLimit = await dbHelper.consumeSlidingWindow(
            'rate_limits',
            `otp_request_${email}`,
            now,
            10 * 60 * 1000,
            3
        );
        if (!requestLimit.allowed) {
            return res.status(429).json({ error: 'Too many OTP requests. Please wait up to 10 minutes before requesting again.' });
        }

        // Generate 6-digit code
        const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
        const otpExpiry = new Date(now + 5 * 60 * 1000); // 5 mins TTL

        const otpPayload = {
            code: otpCode,
            expiresAt: otpExpiry.toISOString(),
            failedAttempts: 0,
            locked: false
        };
        if (req.body.phone) {
            otpPayload.phone = String(req.body.phone).trim();
        }

        await dbHelper.setDoc('otps', email, otpPayload);

        // Send OTP Email via Brevo helper
        try {
            await sendOtpEmail(email, otpCode);
            console.log(`[Auth] OTP successfully dispatched to ${email}`);
            return res.json({ success: true, message: 'OTP code has been sent to your email.' });
        } catch (emailErr) {
            if (isDevMock) {
                console.warn('[Auth] OTP email delivery failed in local mock mode; OTP is available in local server output.');
                console.warn(`[Auth] Local OTP for ${email}: ${otpCode}`);
                return res.json({ success: true, message: 'OTP code generated (local console fallback active).' });
            }
            console.error('[Auth] OTP email delivery failed:', emailErr);
            return res.status(502).json({ error: 'OTP was saved, but email delivery failed. Please try again.' });
        }
    } catch (err) {
        console.error('[Auth] Request OTP failed:', err);
        return res.status(500).json({ error: 'Failed to request OTP. Please try again.' });
    }
});

/**
 * @route POST /api/auth/verify-otp
 * @description Verifies OTP, registers user in database, checks sheets for RBAC role, and issues secure 30-day session cookie.
 * @access Public
 */
app.post('/api/auth/verify-otp', async (req, res) => {
    const email = String(req.body.email || '').toLowerCase().trim();
    const code = String(req.body.code || '').trim();

    if (!email || !code) {
        return res.status(400).json({ error: 'Email and verification code are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('otps', email);
        const otpData = snap.exists ? snap.data() : null;

        if (!otpData) {
            return res.status(400).json({ error: 'Invalid OTP or code has expired. Please request a new code.' });
        }

        if (otpData.locked || otpData.failedAttempts >= 5) {
            return res.status(400).json({ error: 'This OTP has been locked due to too many failed attempts. Please request a new code.' });
        }

        if (new Date() > new Date(otpData.expiresAt)) {
            return res.status(400).json({ error: 'This OTP has expired. Please request a new code.' });
        }

        // Compare OTP code
        if (otpData.code !== code) {
            const newAttempts = (otpData.failedAttempts || 0) + 1;
            const isLocked = newAttempts >= 5;

            const updatePayload = {
                failedAttempts: newAttempts,
                locked: isLocked
            };

            await dbHelper.updateDoc('otps', email, updatePayload);

            if (isLocked) {
                return res.status(400).json({ error: 'OTP locked due to 5 consecutive failed attempts. Please request a new code.' });
            }
            return res.status(400).json({ error: `Incorrect verification code. ${5 - newAttempts} attempts remaining.` });
        }

        // Retrieve Role from Google Sheets Authorized_Users tab
        let role = 'CUSTOMER';
        let firstName = '';
        const staffLookup = await getAuthorizedUsers();
        const staffRecord = staffLookup[email];
        
        if (staffRecord && staffRecord.active) {
            role = staffRecord.role;
            firstName = staffRecord.firstName || '';
        }

        if (!firstName && email) {
            const localPart = email.split('@')[0];
            const segment = localPart.split(/[._-]/)[0];
            firstName = segment.charAt(0).toUpperCase() + segment.slice(1);
        }

        // Register user in users collection if missing, or update their role
        const userPayload = {
            email,
            role,
            firstName,
            updatedAt: new Date().toISOString()
        };

        const userSnap = await dbHelper.getDoc('users', email);
        if (!userSnap.exists) {
            await dbHelper.setDoc('users', email, { ...userPayload, createdAt: new Date().toISOString() });
        } else {
            await dbHelper.updateDoc('users', email, userPayload);
        }

        // Create secure 30-day session
        const sessionToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30); // 30 days

        const sessionPayload = {
            email,
            role,
            firstName,
            expiresAt: expiresAt.toISOString()
        };

        await dbHelper.setDoc('sessions', sessionToken, sessionPayload);

        // Clean up the used OTP only after user and session are saved.
        // A cleanup failure must not block login; the OTP still expires on its own.
        try {
            await dbHelper.deleteDoc('otps', email);
        } catch (cleanupErr) {
            console.error(`[Auth] Failed to delete used OTP for ${email}:`, cleanupErr);
        }

        // If a custom configuration is supplied in the request body, automatically save it and dispatch proposal quote email
        if (req.body.config) {
            const configId = `cfg_${crypto.randomBytes(8).toString('hex')}`;
            const configData = {
                configId,
                customerEmail: email,
                customerName: firstName,
                specs: req.body.config.specs,
                pricing: req.body.config.pricing,
                systemMetrics: req.body.config.systemMetrics,
                status: 'SUBMITTED',
                createdAt: new Date().toISOString()
            };

            await dbHelper.setDoc('user_configs', configId, configData);
            console.log(`[Auth] Saved config ${configId} for ${email}`);

            try {
                await sendQuoteEmail(email, req.body.config);
            } catch (quoteErr) {
                console.error('[Auth] Failed to email saved configuration quote:', quoteErr);
            }
        }

        // Issue strictly secure HTTP-only session cookie
        res.cookie('swipht_session', sessionToken, {
            httpOnly: true,
            secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
            sameSite: 'strict',
            expires: expiresAt
        });

        return res.json({ success: true, email, role, firstName });
    } catch (err) {
        console.error('[Auth] Verification failed:', err);
        return res.status(500).json({ error: 'Failed to verify OTP. Please try again.' });
    }
});

/**
 * @route POST /api/auth/logout
 * @description Logs out the user by clearing the session cookie and database session record.
 * @access Public
 */
app.post('/api/auth/logout', async (req, res) => {
    const sessionToken = getCookie(req, 'swipht_session');
    try {
        if (sessionToken) {
            await dbHelper.deleteDoc('sessions', sessionToken);
        }
        res.clearCookie('swipht_session');
        return res.json({ success: true, message: 'Logged out successfully.' });
    } catch (error) {
        console.error('[Auth] Logout failed:', error);
        return res.status(500).json({ error: 'Failed to log out.' });
    }
});

/**
 * @route GET /api/auth/me
 * @description Checks and returns authenticated user status.
 * @access Public
 */
app.get('/api/auth/me', async (req, res) => {
    const sessionToken = getCookie(req, 'swipht_session');
    if (!sessionToken) {
        return res.json({ authenticated: false });
    }

    try {
        const doc = await dbHelper.getDoc('sessions', sessionToken);
        const session = doc.exists ? doc.data() : null;

        if (!session || new Date() > new Date(session.expiresAt)) {
            return res.json({ authenticated: false });
        }

        let firstName = session.firstName || '';
        if (!firstName && session.email) {
            // 1. Try to fetch from users collection
            const userDoc = await dbHelper.getDoc('users', session.email);
            if (userDoc.exists) {
                firstName = userDoc.data().firstName || '';
            }
        }
        
        if (!firstName && session.email) {
            // 2. Try to fetch from staffLookup
            try {
                const { getAuthorizedUsers } = require('./services/sheetsService');
                const staffLookup = await getAuthorizedUsers();
                const staffRecord = staffLookup[session.email];
                if (staffRecord && staffRecord.active) {
                    firstName = staffRecord.firstName || '';
                }
            } catch (sheetsErr) {
                console.warn('[AuthMe] Failed to check staff list:', sheetsErr);
            }
        }

        if (!firstName && session.email) {
            // 3. Fallback: email local-part segment extraction
            const localPart = session.email.split('@')[0];
            const segment = localPart.split(/[._-]/)[0];
            firstName = segment.charAt(0).toUpperCase() + segment.slice(1);
        }

        return res.json({
            authenticated: true,
            email: session.email,
            role: session.role,
            firstName: firstName
        });
    } catch (err) {
        console.error('[Auth] Me check failed:', err);
        return res.json({ authenticated: false });
    }
});

/**
 * @route GET /admin/calendar/authorize
 * @description Initiates Google Calendar OAuth2 authorization flow.
 * @access Public / Admin
 */
app.get('/admin/calendar/authorize', (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        return res.status(500).send('Google Client ID and Secret are not configured in environment.');
    }

    const host = req.get('host') || `localhost:${port}`;
    const protocol = req.protocol || 'http';
    const redirectUri = `${protocol}://${host}/oauth2callback`;
    const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    const scopes = [
        'https://www.googleapis.com/auth/calendar',
        'https://www.googleapis.com/auth/calendar.events'
    ];

    const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: scopes
    });

    return res.redirect(authUrl);
});

/**
 * @route GET /oauth2callback
 * @description Handles OAuth2 redirect callback from Google and persists the new refresh token.
 * @access Public (Google OAuth2 redirect)
 */
app.get('/oauth2callback', async (req, res) => {
    const code = req.query.code;
    const error = req.query.error;

    if (error) {
        const safeError = String(error).replace(/[&<>"']/g, '');
        return res.status(400).send(`<h3>Google Authorization Failed</h3><p>${safeError}</p>`);
    }

    if (!code) {
        return res.status(400).send('<h3>Missing authorization code from Google.</h3>');
    }

    try {
        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
        const host = req.get('host') || `localhost:${port}`;
        const protocol = req.protocol || 'http';
        const redirectUri = `${protocol}://${host}/oauth2callback`;
        const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

        const { tokens } = await oauth2Client.getToken(code);
        if (tokens.refresh_token) {
            process.env.GOOGLE_CALENDAR_REFRESH_TOKEN = tokens.refresh_token;

            // Automatically update .env file
            const envPath = path.resolve(__dirname, '.env');
            if (fs.existsSync(envPath)) {
                let envContent = fs.readFileSync(envPath, 'utf8');
                if (envContent.includes('GOOGLE_CALENDAR_REFRESH_TOKEN=')) {
                    envContent = envContent.replace(/GOOGLE_CALENDAR_REFRESH_TOKEN=.*/, `GOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}`);
                } else {
                    envContent += `\nGOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}\n`;
                }
                fs.writeFileSync(envPath, envContent, 'utf8');
                console.log('[CalendarAuth] Successfully updated GOOGLE_CALENDAR_REFRESH_TOKEN in .env file!');
            }
        }

        return res.send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>SwiphtGreen Calendar Authorized</title>
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
            </head>
            <body style="font-family: Arial, sans-serif; text-align: center; padding: 60px 20px; background: #fafbfb; color: #131313;">
                <div style="max-width: 500px; margin: 0 auto; background: #ffffff; border: 1.5px solid #049f82; border-radius: 12px; padding: 40px 30px; box-shadow: 0 4px 12px rgba(4,159,130,0.1);">
                    <div style="font-size: 3rem; color: #049f82; margin-bottom: 1rem;">&#10004;</div>
                    <h2 style="color: #049f82; margin-top: 0;">Authorization Successful!</h2>
                    <p style="color: #474848; font-size: 1rem; line-height: 1.6;">
                        Google Calendar and Google Meet have been successfully linked to SwiphtGreen.
                    </p>
                    <p style="font-size: 0.85rem; color: #049f82; font-weight: 600; margin-top: 1.5rem;">
                        The fresh refresh token has been saved. You can close this tab and return to the application.
                    </p>
                    <a href="/configure.html" style="display: inline-block; margin-top: 1rem; padding: 0.6rem 1.2rem; background: #049f82; color: #fff; text-decoration: none; border-radius: 6px; font-weight: bold;">Return to App</a>
                </div>
            </body>
            </html>
        `);
    } catch (err) {
        console.error('[CalendarAuth] Failed to exchange code for tokens:', err);
        const safeMsg = String(err.message).replace(/[&<>"']/g, '');
        return res.status(500).send(`<h3>Failed to complete authorization</h3><p>${safeMsg}</p>`);
    }
});

/**
 * @route GET /api/booking/available-slots
 * @description Retrieves open booking slots for a given date.
 * @access Public
 */
app.get('/api/booking/available-slots', async (req, res) => {
    const date = req.query.date; // Expecting YYYY-MM-DD
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ error: 'Invalid date parameter. Format must be YYYY-MM-DD.' });
    }

    try {
        const slots = await getAvailableSlots(date);
        return res.json({ slots });
    } catch (err) {
        console.error('[Booking] Failed to list slots:', err);
        return res.status(500).json({ error: 'Failed to fetch available slots.' });
    }
});

/**
 * @route POST /api/gift-power/submit
 * @description Submits details of a philanthropic solar project, persists to Firestore, and sends emails.
 * @access Public
 */
app.post('/api/gift-power/submit', async (req, res) => {
    const { fullName, sponsorType, organizationName, location, email, projectSummary, requestedTimeSlot } = req.body;
    
    // 1. Basic empty fields check (including mandatory consultation appointment)
    if (!fullName || !sponsorType || !location || !email || !projectSummary) {
        return res.status(400).json({ error: 'All fields (Sponsor Name, Sponsor Type, Project Location, Email Address, and Project Summary) are required.' });
    }
    if (!requestedTimeSlot) {
        return res.status(400).json({ error: 'Booking a virtual consultation is mandatory to submit your Gift Power details.' });
    }

    const emailTrimmed = String(email).toLowerCase().trim();

    // 2. Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(emailTrimmed)) {
        return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    // 3. Validate and standardize Sponsor Type case-insensitively
    let sType = String(sponsorType).trim().toLowerCase();
    if (sType !== 'individual' && sType !== 'organization') {
        return res.status(400).json({ error: 'Sponsor Type must be either "Individual" or "Organization".' });
    }
    sType = sType.charAt(0).toUpperCase() + sType.slice(1);

    // 4. Validate organizationName if type is Organization
    if (sType === 'Organization' && (!organizationName || !String(organizationName).trim())) {
        return res.status(400).json({ error: 'Organization name is required when Sponsor Type is Organization.' });
    }

    // 5. Basic Rate-Limiting: Max 3 submissions per 10 minutes per email
    const now = Date.now();
    try {
        const requestLimit = await dbHelper.consumeSlidingWindow(
            'rate_limits',
            `gift_power_submit_${emailTrimmed}`,
            now,
            10 * 60 * 1000,
            3
        );
        if (!requestLimit.allowed) {
            return res.status(429).json({ error: 'Too many project submissions from this email. Please wait up to 10 minutes before trying again.' });
        }

        // 6. Persist to Firestore / mock fallback inside 'gift_power_submissions' collection
        const id = 'gp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const record = {
            id,
            fullName: String(fullName).trim(),
            sponsorType: sType,
            organizationName: sType === 'Organization' ? String(organizationName).trim() : '',
            location: String(location).trim(),
            email: emailTrimmed,
            projectSummary: String(projectSummary).trim(),
            status: 'prospect',
            submittedAt: new Date().toISOString()
        };

        await dbHelper.setDoc('gift_power_submissions', id, record);
        console.log(`[GiftPower] Submission ${id} successfully persisted for ${fullName} (${emailTrimmed})`);

        await logAdminEvent({
            type: "gift_power_new",
            refId: id,
            summary: `New Gift Power lead from ${record.fullName} (${record.location})`,
            severity: "info"
        });

        let clientNotified = false;
        let adminNotified = false;

        // 7. Send Client Confirmation Email via Brevo
        try {
            await sendGiftPowerConfirmationEmail(emailTrimmed, record);
            clientNotified = true;
            console.log(`[GiftPower] Sent confirmation email to ${emailTrimmed}`);
        } catch (emailErr) {
            console.error(`[GiftPower] Failed to send confirmation email to ${emailTrimmed}:`, emailErr.message);
        }

        // 8. Send Admin Notification Email via Brevo (Configurable via env var)
        const adminNotifyEmail = process.env.GIFT_POWER_NOTIFY_EMAIL || 'swiphtgreen@gmail.com';
        if (adminNotifyEmail) {
            try {
                await sendGiftPowerInternalNotificationEmail(adminNotifyEmail, record);
                adminNotified = true;
                console.log(`[GiftPower] Sent internal admin notification to ${adminNotifyEmail}`);
            } catch (adminEmailErr) {
                console.error(`[GiftPower] Failed to send admin notification email to ${adminNotifyEmail}:`, adminEmailErr.message);
            }
        }

        // 9. Update the Firestore record with email delivery status flags
        await dbHelper.updateDoc('gift_power_submissions', id, {
            clientNotified,
            adminNotified
        });

        if (!clientNotified) {
            await logAdminEvent({
                type: "email_failed",
                refId: id,
                summary: `Gift Power confirmation email failed to send to client ${emailTrimmed} for lead #${id}`,
                severity: "attention"
            });
        }
        if (!adminNotified && adminNotifyEmail) {
            await logAdminEvent({
                type: "email_failed",
                refId: id,
                summary: `Gift Power admin notification email failed to send to ${adminNotifyEmail} for lead #${id}`,
                severity: "attention"
            });
        }

        return res.json({ success: true, submissionId: id });

    } catch (err) {
        console.error('[GiftPower] Failed to process submission:', err);
        return res.status(500).json({ error: 'Internal server error.' });
    }
});

/**
 * @route POST /api/gift-power/book
 * @description Schedules a virtual meeting request for a Gift Power project discussion.
 * @access Public
 */
app.post('/api/gift-power/book', async (req, res) => {
    const { email, fullName, requestedTimeSlot } = req.body;
    
    if (!email || !fullName || !requestedTimeSlot) {
        return res.status(400).json({ error: 'Email, full name, and requested slot are required.' });
    }

    const emailTrimmed = String(email).toLowerCase().trim();

    // Rate limit booking requests: Max 3 requests per 10 minutes per email
    const now = Date.now();
    try {
        const requestLimit = await dbHelper.consumeSlidingWindow(
            'rate_limits',
            `gift_power_book_${emailTrimmed}`,
            now,
            10 * 60 * 1000,
            3
        );
        if (!requestLimit.allowed) {
            return res.status(429).json({ error: 'Too many booking requests from this email. Please wait up to 10 minutes before trying again.' });
        }

        const id = 'gpb_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const requestedDate = requestedTimeSlot.split('T')[0];

        const record = {
            id,
            email: emailTrimmed,
            fullName: String(fullName).trim(),
            requestedDate,
            requestedTimeSlot,
            status: 'PENDING_APPROVAL',
            createdAt: new Date().toISOString()
        };

        await dbHelper.setDoc('gift_power_bookings', id, record);
        console.log(`[GiftPower] Booking request ${id} successfully persisted for ${fullName} (${emailTrimmed})`);

        return res.json({ success: true, bookingId: id });
    } catch (err) {
        console.error('[GiftPower] Booking request failed:', err);
        return res.status(500).json({ error: 'Internal server error.' });
    }
});

/**
 * @route POST /api/booking/request
 * @description Submits a request for a virtual survey on an existing saved configuration.
 * @access Private
 */
/**
 * @route POST /api/booking/request
 * @description Submits a request for a virtual survey on an existing saved configuration and validates mandatory phone number.
 * @access Private
 */
app.post('/api/booking/request', requireAuth, async (req, res) => {
    const { configId, requestedDate, requestedTimeSlot, phone } = req.body;
    const email = req.user.email;

    if (!configId || !requestedDate || !requestedTimeSlot) {
        return res.status(400).json({ error: 'Configuration ID, requested date, and time slot are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) {
            return res.status(404).json({ error: 'Configuration not found.' });
        }

        const currentConfig = snap.data();
        if (currentConfig.customerEmail !== email) {
            return res.status(403).json({ error: 'Access denied to this configuration.' });
        }

        // Validate and retrieve phone number
        let userPhone = phone ? String(phone).trim() : '';
        const userSnap = await dbHelper.getDoc('users', email);
        if (userSnap.exists) {
            userPhone = userPhone || userSnap.data().phone || '';
        }

        if (!userPhone) {
            return res.status(400).json({ error: 'A mandatory phone number is required to request a virtual survey.' });
        }

        // Update profile phone number in database if supplied
        if (phone && userSnap.exists) {
            await dbHelper.updateDoc('users', email, { phone: userPhone, updatedAt: new Date().toISOString() });
        }

        // Automatically create Google Calendar Event with Google Meet conference
        let calendarResult;
        try {
            calendarResult = await createSurveyEvent(email, requestedTimeSlot);
        } catch (calErr) {
            console.error('[Booking] Calendar event creation failed:', calErr);
            return res.status(500).json({ error: calErr.message || 'Failed to schedule calendar event.' });
        }

        const hangoutLink = calendarResult.hangoutLink || null;
        const calendarLink = calendarResult.htmlLink || null;
        const eventId = calendarResult.id || null;

        const appointmentData = {
            requestedDate,
            requestedTimeSlot,
            dateTimeWAT: requestedTimeSlot,
            eventId,
            calendarLink,
            hangoutLink,
            status: 'AWAITING_RSVP',
            rsvpStatus: 'needsAction',
            bookedAt: new Date().toISOString(),
            lastReminderSentAt: null,
            reminderCount: 0
        };

        const updateData = {
            surveyAppointment: appointmentData,
            customerPhone: userPhone,
            status: 'AWAITING_RSVP',
            updatedAt: new Date().toISOString()
        };

        try {
            await dbHelper.updateDoc('user_configs', configId, updateData);
        } catch (dbErr) {
            console.error('[Booking] Database update failed after creating calendar event. Triggering compensating delete for event:', eventId);
            if (eventId) {
                try {
                    await deleteCalendarEvent(eventId);
                } catch (delErr) {
                    console.error('[ORPHANED_CALENDAR_EVENT] Critical: Failed to delete orphaned event on DB write failure:', delErr);
                }
            }
            throw dbErr;
        }

        // Dispatch confirmation email with Google Meet link and .ics attachment
        try {
            await sendBookingConfirmationEmail(email, requestedTimeSlot, {
                hangoutLink,
                calendarLink
            });
        } catch (emailErr) {
            console.error('[Booking] Confirmation email dispatch failed:', emailErr);
        }

        // Log administrative event for hourly digest
        await logAdminEvent({
            type: "survey_booked",
            refId: configId,
            summary: `Survey automatically scheduled by ${email} (Phone: ${userPhone}) for ${requestedTimeSlot}. Meet: ${hangoutLink || 'Google Meet'}. Awaiting customer RSVP.`,
            severity: "info"
        });

        console.log(`[Booking] Survey automatically scheduled by ${email} for slot ${requestedTimeSlot} on config ${configId} (Event: ${eventId}, Meet: ${hangoutLink})`);
        return res.json({
            success: true,
            configId,
            status: 'AWAITING_RSVP',
            hangoutLink,
            message: 'Virtual survey scheduled successfully. Your calendar invite and Google Meet link have been emailed.'
        });
    } catch (err) {
        console.error('[Booking] Survey booking failed:', err);
        return res.status(500).json({ error: err.message || 'Survey booking failed.' });
    }
});

/**
 * @route POST /api/configs/save
 * @description Saves or updates a customer solar configuration with custom name and notes.
 * @access Private
 */
app.post('/api/configs/save', requireAuth, async (req, res) => {
    try {
        const { configId, specs, pricing, systemMetrics, configName, notes, isDeal, dealId, dealName, dealPriceNgn, dealPriceUsd, termsNotice, originalPriceNgn } = req.body;
        const email = req.user.email;

        if (!specs || !pricing || !systemMetrics) {
            return res.status(400).json({ error: 'Complete solar configurations are required.' });
        }

        const id = configId || `cfg_${crypto.randomBytes(8).toString('hex')}`;
        
        const existingRecordSnap = await dbHelper.getDoc('user_configs', id);
        const existingRecord = existingRecordSnap.exists ? existingRecordSnap.data() : null;
        const userSnap = await dbHelper.getDoc('users', email);
        const customerName = userSnap.exists ? userSnap.data().firstName || '' : '';

        const configData = {
            configId: id,
            customerEmail: email,
            specs,
            pricing,
            systemMetrics,
            configName: configName || (isDeal && dealName ? dealName : 'My Custom Configuration'),
            notes: notes || '',
            isDeal: Boolean(isDeal),
            dealId: dealId || null,
            dealName: dealName || null,
            dealPriceNgn: dealPriceNgn || null,
            dealPriceUsd: dealPriceUsd || null,
            termsNotice: termsNotice || (isDeal ? "Deal available subject to hardware availability and stock verification." : null),
            originalPriceNgn: originalPriceNgn || null,
            status: existingRecord ? existingRecord.status : 'SAVED',
            createdAt: existingRecord ? existingRecord.createdAt : new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        await dbHelper.setDoc('user_configs', id, configData, { merge: true });
        console.log(`[ConfigSave] Config ${id} successfully saved for ${email}`);

        // Email proposal quote dynamically
        try {
            await sendQuoteEmail(email, configData, null, null, customerName);
            console.log(`[ConfigSave] Quote email sent for config ${id} to ${email}`);
        } catch (emailErr) {
            console.error('[ConfigSave] Error sending quote email:', emailErr);
        }

        return res.json({ success: true, configId: id, message: 'Configuration saved successfully.' });
    } catch (err) {
        console.error('[ConfigSave] Error saving configuration:', err);
        return res.status(500).json({ error: 'Failed to save configuration.' });
    }
});

/**
 * @route GET /api/configs/history
 * @description Retrieves history of solar system designs for the authenticated customer.
 * @access Private
 */
app.get('/api/configs/history', requireAuth, async (req, res) => {
    try {
        const historyDocs = await dbHelper.getCollection('user_configs', [
            { field: 'customerEmail', operator: '==', value: req.user.email }
        ]);
        const history = historyDocs.map(({ data }) => data);

        // Auto-sync any AWAITING_RSVP bookings with Google Calendar
        for (const cfg of history) {
            if (cfg.status === 'AWAITING_RSVP' && cfg.surveyAppointment && cfg.surveyAppointment.eventId) {
                try {
                    const event = await getCalendarEvent(cfg.surveyAppointment.eventId);
                    if (event) {
                        const customerEmail = (req.user.email || '').toLowerCase().trim();
                        const attendee = (event.attendees || []).find(a => (a.email || '').toLowerCase().trim() === customerEmail);
                        const rsvpStatus = attendee ? attendee.responseStatus : 'needsAction';
                        const hangoutLink = event.hangoutLink || (event.conferenceData && event.conferenceData.entryPoints ? event.conferenceData.entryPoints.find(e => e.entryPointType === 'video')?.uri : null) || cfg.surveyAppointment.hangoutLink || null;

                        if (rsvpStatus === 'accepted') {
                            cfg.status = 'CONFIRMED';
                            cfg.surveyAppointment.status = 'CONFIRMED';
                            cfg.surveyAppointment.rsvpStatus = 'accepted';
                            cfg.surveyAppointment.hangoutLink = hangoutLink;
                            cfg.updatedAt = new Date().toISOString();

                            await dbHelper.updateDoc('user_configs', cfg.configId, {
                                status: 'CONFIRMED',
                                'surveyAppointment.status': 'CONFIRMED',
                                'surveyAppointment.rsvpStatus': 'accepted',
                                'surveyAppointment.hangoutLink': hangoutLink,
                                updatedAt: cfg.updatedAt
                            });

                            await logAdminEvent({
                                type: "survey_rsvp_accepted",
                                refId: cfg.configId,
                                summary: `Customer ${customerEmail} confirmed RSVP ('accepted') for survey on ${cfg.surveyAppointment.dateTimeWAT || cfg.surveyAppointment.requestedDate}. Meet: ${hangoutLink || 'Google Meet'}.`,
                                severity: "info"
                            });
                        } else if (rsvpStatus && rsvpStatus !== cfg.surveyAppointment.rsvpStatus) {
                            cfg.surveyAppointment.rsvpStatus = rsvpStatus;
                            cfg.surveyAppointment.hangoutLink = hangoutLink;
                            await dbHelper.updateDoc('user_configs', cfg.configId, {
                                'surveyAppointment.rsvpStatus': rsvpStatus,
                                'surveyAppointment.hangoutLink': hangoutLink,
                                updatedAt: new Date().toISOString()
                            });
                        }
                    }
                } catch (calErr) {
                    console.error('[ConfigHistory] Non-fatal calendar sync check error:', calErr.message);
                }
            }
        }

        // Sort history by creation date descending
        history.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        return res.json({ history });
    } catch (err) {
        console.error('[Config] Failed to fetch customer history:', err);
        return res.status(500).json({ error: 'Failed to retrieve configuration history.' });
    }
});

/**
 * @route GET /api/configs/calendar-status
 * @description Checks whether a saved booking event exists in the SwiphtGreen calendar and updates status.
 * @access Private
 */
app.get('/api/configs/calendar-status', requireAuth, async (req, res) => {
    const configId = req.query.configId;
    if (!configId) {
        return res.status(400).json({ error: 'Configuration ID is required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) {
            return res.status(404).json({ error: 'Configuration record not found.' });
        }
        const cfg = snap.data();
        if (cfg.customerEmail !== req.user.email && !['ADMIN', 'SURVEYOR', 'SALES'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Access denied.' });
        }

        const appointment = cfg.surveyAppointment;
        if (!appointment || !appointment.eventId) {
            return res.status(400).json({ error: 'No calendar event is associated with this booking.' });
        }

        let confirmed = false;
        let rsvpStatus = appointment.rsvpStatus || 'needsAction';
        let hangoutLink = appointment.hangoutLink || null;

        try {
            const event = await getCalendarEvent(appointment.eventId);
            if (event && event.id) {
                hangoutLink = event.hangoutLink || (event.conferenceData && event.conferenceData.entryPoints ? event.conferenceData.entryPoints.find(e => e.entryPointType === 'video')?.uri : null) || hangoutLink;
                const customerEmail = (cfg.customerEmail || '').toLowerCase().trim();
                const attendee = (event.attendees || []).find(a => (a.email || '').toLowerCase().trim() === customerEmail);
                if (attendee && attendee.responseStatus) {
                    rsvpStatus = attendee.responseStatus;
                }
                if (rsvpStatus === 'accepted') {
                    confirmed = true;
                }
            }
        } catch (error) {
            if (error.response && error.response.status === 404) {
                confirmed = false;
            } else {
                console.error('[CalendarStatus] Error checking calendar event:', error);
                return res.status(500).json({ error: 'Failed to verify calendar event status.' });
            }
        }

        const newStatus = confirmed ? 'CONFIRMED' : (cfg.status === 'CONFIRMED' ? 'CONFIRMED' : (cfg.status || 'AWAITING_RSVP'));
        const updatePayload = {
            status: newStatus,
            surveyAppointment: {
                ...appointment,
                hangoutLink,
                rsvpStatus,
                status: newStatus
            },
            updatedAt: new Date().toISOString()
        };

        await dbHelper.updateDoc('user_configs', configId, updatePayload);
        return res.json({
            success: true,
            status: newStatus,
            rsvpStatus,
            hangoutLink
        });
    } catch (err) {
        console.error('[CalendarStatus] Error verifying appointment status:', err);
        return res.status(500).json({ error: 'Failed to verify appointment status.' });
    }
});

/**
 * @route POST /api/configs/delete
 * @description Deletes a saved configuration and releases any booked slot.
 * @access Private
 */
app.post('/api/configs/delete', requireAuth, async (req, res) => {
    const { configId } = req.body;
    if (!configId) {
        return res.status(400).json({ error: 'Configuration ID is required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) {
            return res.status(404).json({ error: 'Configuration record not found.' });
        }

        const cfg = snap.data();
        if (cfg.customerEmail !== req.user.email && !['ADMIN', 'SURVEYOR', 'SALES'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Access denied.' });
        }

        if (cfg.surveyAppointment && cfg.surveyAppointment.dateTimeWAT) {
            const slotId = `slot_${new Date(cfg.surveyAppointment.dateTimeWAT).toISOString()}`;
            await dbHelper.deleteDoc('booked_slots', slotId);
        }

        await dbHelper.deleteDoc('user_configs', configId);
        return res.json({ success: true, message: 'Configuration deleted successfully.' });
    } catch (err) {
        console.error('[ConfigDelete] Failed to delete configuration:', err);
        return res.status(500).json({ error: 'Failed to delete configuration.' });
    }
});

/**
 * @route GET /api/admin/tab-state
 * @description Retrieves current staff member's last seen tab timestamps.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.get('/api/admin/tab-state', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const email = req.user.email;
    try {
        const snap = await dbHelper.getDoc('admin_tab_state', email);
        if (snap.exists) {
            return res.json(snap.data());
        }
        return res.json({});
    } catch (err) {
        console.error('[Admin] Failed to fetch tab state:', err);
        return res.status(500).json({ error: 'Failed to retrieve tab state.' });
    }
});

/**
 * @route POST /api/admin/tab-state/:tabName
 * @description Updates the last seen timestamp of a specific tab for the authenticated staff member.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/tab-state/:tabName', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const { tabName } = req.params;
    const allowedTabs = ['slots', 'configs', 'approvals', 'investors', 'giftPower'];
    if (!allowedTabs.includes(tabName)) {
        return res.status(400).json({ error: 'Invalid tab name.' });
    }

    const email = req.user.email;
    const nowISO = new Date().toISOString();

    try {
        const updateData = { [tabName]: nowISO };
        const snap = await dbHelper.getDoc('admin_tab_state', email);
        if (snap.exists) {
            await dbHelper.updateDoc('admin_tab_state', email, updateData);
        } else {
            await dbHelper.setDoc('admin_tab_state', email, updateData);
        }
        return res.json({ success: true, tabName, timestamp: nowISO });
    } catch (err) {
        console.error('[Admin] Failed to update tab state:', err);
        return res.status(500).json({ error: 'Failed to update tab state.' });
    }
});

/**
 * @route GET /api/admin/configs
 * @description Admin route to list all submitted customer designs.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.get('/api/admin/configs', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    try {
        const configDocs = await dbHelper.getCollection('user_configs');
        const configs = configDocs.map(({ data }) => data);

        configs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        return res.json({ configs });
    } catch (err) {
        console.error('[Admin] Failed to load config database:', err);
        return res.status(500).json({ error: 'Failed to fetch admin configurations.' });
    }
});

/**
 * @route POST /api/admin/update-config
 * @description Admin override endpoint to modify configurations, apply custom pricing discounts, and lock survey reports.
 * @access Private (Staff Roles: ADMIN, SURVEYOR)
 */
/**
 * @route POST /api/admin/update-config
 * @description Admin/Staff override endpoint to modify configurations, apply custom pricing discounts, and lock survey reports.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/update-config', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff role required.' });
    }

    const {
        configId,
        specs,
        pricing,
        systemMetrics,
        status,
        customerName,
        emailMessage,
        isDeal,
        dealId,
        dealName,
        dealPriceNgn,
        dealPriceUsd,
        termsNotice,
        originalPriceNgn,
        customItems
    } = req.body;
    if (!configId) {
        return res.status(400).json({ error: 'Configuration ID is required.' });
    }

    try {
        let currentRecord;
        const snap = await dbHelper.getDoc('user_configs', configId);
        currentRecord = snap.exists ? snap.data() : null;

        if (!currentRecord) {
            return res.status(404).json({ error: 'Configuration record not found.' });
        }

        const targetStatus = role === 'ADMIN' ? (status || currentRecord.status) : 'PENDING_APPROVAL';
        const updateData = {
            specs: specs || currentRecord.specs,
            pricing: pricing || currentRecord.pricing,
            systemMetrics: systemMetrics || currentRecord.systemMetrics,
            status: targetStatus,
            customerName: customerName || currentRecord.customerName || '',
            updatedAt: new Date().toISOString()
        };

        if (targetStatus === 'INVOICED' && !currentRecord.invoiceNumber) {
            const year = new Date().getFullYear();
            const cleanHash = configId.replace(/^cfg_/, '').substring(0, 6).toUpperCase();
            updateData.invoiceNumber = `SG-INV-${year}-${cleanHash}`;
            updateData.invoicedAt = new Date().toISOString();
        }

        const wasDeal = Boolean(currentRecord.isDeal || currentRecord.pricing?.isDeal);
        let parsedCustomItems;
        if (customItems !== undefined) {
            if (!Array.isArray(customItems)) {
                return res.status(400).json({ error: 'Additional line items must be an array.' });
            }
            parsedCustomItems = [];
            for (const item of customItems) {
                const name = String(item?.name || '').trim();
                const cost = Number(item?.cost);
                if (!name || !Number.isFinite(cost) || cost <= 0) {
                    return res.status(400).json({ error: 'Each additional line item needs a name and a positive amount.' });
                }
                parsedCustomItems.push({ name, cost });
            }
        }

        const effectiveCustomItems = parsedCustomItems || (Array.isArray(currentRecord.customItems) ? currentRecord.customItems : []);
        const customItemsTotal = effectiveCustomItems.reduce((sum, item) => sum + Number(item.cost), 0);
        if (!Number.isFinite(customItemsTotal)) {
            return res.status(400).json({ error: 'Additional line item total must be a valid number.' });
        }

        if (isDeal === true) {
            const fallbackDealBase = currentRecord.dealPriceNgn ??
                (Number(currentRecord.pricing?.totalCapExNgn) - customItemsTotal);
            const dealBaseTotal = Number(dealPriceNgn ?? fallbackDealBase);
            const normalTotal = Number(pricing?.hardwareTotalNgn ?? currentRecord.pricing?.hardwareTotalNgn) +
                Number(pricing?.serviceChargeNgn ?? currentRecord.pricing?.serviceChargeNgn);
            if (!Number.isFinite(dealBaseTotal) || dealBaseTotal <= 0 || !Number.isFinite(normalTotal) || normalTotal <= 0) {
                return res.status(400).json({ error: 'Deal and standard invoice totals must be valid positive numbers.' });
            }
            const resolvedDealName = dealName || currentRecord.dealName || currentRecord.pricing?.dealName || null;
            updateData.isDeal = true;
            updateData.dealId = dealId ?? currentRecord.dealId ?? null;
            updateData.dealName = resolvedDealName;
            updateData.dealPriceNgn = dealBaseTotal;
            updateData.dealPriceUsd = dealPriceUsd ?? currentRecord.dealPriceUsd ?? null;
            updateData.termsNotice = termsNotice ?? currentRecord.termsNotice ?? null;
            updateData.originalPriceNgn = normalTotal;
            updateData.customItems = effectiveCustomItems;
            updateData.pricing = {
                ...(currentRecord.pricing || {}),
                ...(pricing || {}),
                totalCapExNgn: dealBaseTotal + customItemsTotal,
                originalCapExNgn: normalTotal,
                isDeal: true,
                dealName: resolvedDealName
            };
        } else if (isDeal === false && wasDeal) {
            updateData.isDeal = false;
            updateData.dealId = null;
            updateData.dealName = null;
            updateData.dealPriceNgn = null;
            updateData.dealPriceUsd = null;
            updateData.termsNotice = null;
            updateData.originalPriceNgn = null;
            updateData.customItems = effectiveCustomItems;
            updateData.pricing = { ...(pricing || currentRecord.pricing || {}) };
            delete updateData.pricing.isDeal;
            delete updateData.pricing.dealName;
            delete updateData.pricing.originalCapExNgn;
        } else if (wasDeal && isDeal === undefined) {
            updateData.pricing = {
                ...(currentRecord.pricing || {}),
                ...(pricing || {})
            };
            updateData.customItems = effectiveCustomItems;
        } else if (parsedCustomItems) {
            updateData.customItems = parsedCustomItems;
        }

        const invoiceDetails = { ...currentRecord, ...updateData, configId };

        if (role !== 'ADMIN') {
            updateData.editedBy = req.user.email;
        }

        await dbHelper.updateDoc('user_configs', configId, updateData);

        if (targetStatus === 'PENDING_APPROVAL') {
            await logAdminEvent({
                type: "approval_pending",
                refId: configId,
                summary: `Proposal config #${configId} submitted for admin approval by ${role !== 'ADMIN' ? req.user.email : 'admin'}`,
                severity: "info"
            });
        }

        // Notify client based on status transitions
        if (targetStatus === 'PENDING_APPROVAL') {
            try {
                await sendQuoteEmail(
                    currentRecord.customerEmail,
                    invoiceDetails,
                    null,
                    null,
                    customerName || currentRecord.customerName,
                    'DRAFT'
                );
                await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: true });
                console.log(`[Staff] Draft Proposal submitted for approval and client notified.`);
            } catch (emailErr) {
                console.error(`[Staff] Failed to send draft quote email to ${currentRecord.customerEmail}:`, emailErr.message);
                await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: false });
                await logAdminEvent({
                    type: "email_failed",
                    refId: configId,
                    summary: `Draft quote email failed to send for config #${configId} to ${currentRecord.customerEmail} — needs manual resend`,
                    severity: "attention"
                });
            }
        } else if (targetStatus === 'INVOICED') {
            try {
                await sendQuoteEmail(
                    currentRecord.customerEmail,
                    invoiceDetails,
                    null,
                    emailMessage,
                    customerName || currentRecord.customerName,
                    'STANDARD'
                );
                await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: true });
                console.log(`[Admin] Final Invoice issued directly and emailed to ${currentRecord.customerEmail}`);
            } catch (emailErr) {
                console.error(`[Admin] Failed to send final invoice email to ${currentRecord.customerEmail}:`, emailErr.message);
                await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: false });
                await logAdminEvent({
                    type: "email_failed",
                    refId: configId,
                    summary: `Final invoice email failed to send for config #${configId} to ${currentRecord.customerEmail} — needs manual resend`,
                    severity: "attention"
                });
            }
        }

        return res.json({ success: true, message: 'Configuration successfully updated.' });
    } catch (err) {
        console.error('[Admin] Failed to update config record:', err);
        return res.status(500).json({ error: 'Failed to update administrative configuration.' });
    }
});


/**
 * @route POST /api/admin/configs/approve-survey
 * @description Admin approves a survey request. Creates calendar event, sends invite, sets status AWAITING_RSVP.
 * @access Private
 */
app.post('/api/admin/configs/approve-survey', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const { configId } = req.body;
    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });
        
        const currentRecord = snap.data();
        const requestedTimeSlot = currentRecord.surveyAppointment.requestedTimeSlot;
        
        // Create Calendar Event using OAuth2
        const calendarResult = await createSurveyEvent(currentRecord.customerEmail, requestedTimeSlot);
        
        const updateData = {
            status: 'AWAITING_RSVP',
            surveyAppointment: {
                ...currentRecord.surveyAppointment,
                eventId: calendarResult.id,
                calendarLink: calendarResult.htmlLink,
                approvedBy: req.user.email,
                approvedAt: new Date().toISOString()
            },
            updatedAt: new Date().toISOString()
        };

        try {
            await dbHelper.updateDoc('user_configs', configId, updateData);
        } catch (dbErr) {
            console.error('[Admin] Database update failed after creating calendar event. Triggering compensating delete action for event:', calendarResult.id);
            try {
                await deleteCalendarEvent(calendarResult.id);
            } catch (delErr) {
                console.error(`[ORPHANED_CALENDAR_EVENT] Critical: Failed to delete orphaned calendar event on database save failure for event ID: ${calendarResult.id}`, delErr);
            }
            throw dbErr;
        }
        
        // Also send Brevo fallback email
        await sendBookingConfirmationEmail(currentRecord.customerEmail, requestedTimeSlot);

        return res.json({ success: true, message: 'Survey request approved and invite sent.' });
    } catch (err) {
        console.error('[Admin] Approve survey failed:', err);
        return res.status(500).json({ error: err.message || 'Approval failed.' });
    }
});

/**
 * @route POST /api/admin/configs/decline-survey
 * @description Admin declines a survey request. Reverts status to SAVED.
 * @access Private
 */
app.post('/api/admin/configs/decline-survey', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const { configId } = req.body;
    try {
        const updateData = {
            status: 'SAVED',
            surveyAppointment: null, // Clear the request
            updatedAt: new Date().toISOString()
        };

        await dbHelper.updateDoc('user_configs', configId, updateData);
        return res.json({ success: true, message: 'Survey request declined.' });
    } catch (err) {
        console.error('[Admin] Decline survey failed:', err);
        return res.status(500).json({ error: 'Declination failed.' });
    }
});

/**
 * @route POST /api/admin/configs/approve
 * @description Admin approves a custom proposal. Sets status to INVOICED, sends approved PDF invoice email.
 * @access Private (ADMIN only)
 */
app.post('/api/admin/configs/approve', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. ADMIN permission required.' });
    }

    const { configId, customerName, emailMessage } = req.body;
    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });

        const currentRecord = snap.data();
        if (currentRecord.status !== 'PENDING_APPROVAL') {
            return res.status(400).json({ error: 'This configuration is not pending approval.' });
        }

        const updateData = {
            status: 'INVOICED',
            customerName: customerName || currentRecord.customerName || '',
            approvedBy: req.user.email,
            approvedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        await dbHelper.updateDoc('user_configs', configId, updateData);

        const emailMsgToUse = emailMessage || `Your custom solar proposal has been approved! Please find the official invoice attached below with details on completing your payment.`;
        
        let invoiceEmailSent = false;
        try {
            // Dispatch official approved invoice PDF email
            await sendQuoteEmail(
                currentRecord.customerEmail,
                {
                    ...currentRecord,
                    ...updateData
                },
                null,
                emailMsgToUse,
                customerName || currentRecord.customerName,
                'APPROVED'
            );
            invoiceEmailSent = true;
            console.log(`[Admin] Approved proposal ${configId} and emailed invoice to ${currentRecord.customerEmail}`);
        } catch (emailErr) {
            console.error(`[Admin] Failed to send invoice email for approved proposal ${configId} to ${currentRecord.customerEmail}:`, emailErr.message);
        }

        // Save email delivery state
        await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent });

        if (!invoiceEmailSent) {
            await logAdminEvent({
                type: "email_failed",
                refId: configId,
                summary: `Approved invoice email failed to send for config #${configId} to ${currentRecord.customerEmail} — needs manual resend`,
                severity: "attention"
            });
            return res.json({ success: true, message: 'Proposal successfully approved in database, but the client email notification failed to send.' });
        }
        return res.json({ success: true, message: 'Proposal successfully approved and invoice emailed.' });
    } catch (err) {
        console.error('[Admin] Failed to approve proposal:', err);
        return res.status(500).json({ error: 'Failed to approve proposal.' });
    }
});

/**
 * @route POST /api/admin/configs/deny
 * @description Admin denies a custom proposal. Sets status to DENIED, emails client with custom denial reason.
 * @access Private (ADMIN only)
 */
app.post('/api/admin/configs/deny', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. ADMIN permission required.' });
    }

    const { configId, denialReason } = req.body;
    if (!denialReason) {
        return res.status(400).json({ error: 'A denial reason is required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });

        const currentRecord = snap.data();
        if (currentRecord.status !== 'PENDING_APPROVAL') {
            return res.status(400).json({ error: 'This configuration is not pending approval.' });
        }

        const creatorName = currentRecord.editedBy || 'your SwiphtGreen representative';

        const updateData = {
            status: 'DENIED',
            denialReason,
            deniedBy: req.user.email,
            deniedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        await dbHelper.updateDoc('user_configs', configId, updateData);

        // Send denial email notification
        await sendQuoteEmail(
            currentRecord.customerEmail,
            {
                ...currentRecord,
                ...updateData
            },
            null,
            null,
            currentRecord.customerName,
            'DENIED',
            denialReason
        );

        console.log(`[Admin] Denied proposal ${configId} and notified client.`);
        return res.json({ success: true, message: 'Proposal denied and client notified.' });
    } catch (err) {
        console.error('[Admin] Failed to deny proposal:', err);
        return res.status(500).json({ error: 'Failed to deny proposal.' });
    }
});

/**
 * @route POST /api/admin/configs/append-surveyor-note
 * @description Appends comments/auditing feedback to a user configuration.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/configs/append-surveyor-note', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff role required.' });
    }

    const { configId, noteText } = req.body;
    if (!configId || !noteText) {
        return res.status(400).json({ error: 'Configuration ID and comment text are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });

        const currentRecord = snap.data();
        const timestamp = new Date().toLocaleDateString('en-US', { hour: '2-digit', minute: '2-digit' });
        const author = req.user.firstName || req.user.email.split('@')[0];
        const newComment = `[${timestamp} - ${author}]: ${noteText}`;
        
        let existingNotes = currentRecord.surveyorNotes || '';
        const updatedNotes = existingNotes ? `${existingNotes}\n${newComment}` : newComment;

        await dbHelper.updateDoc('user_configs', configId, {
            surveyorNotes: updatedNotes,
            updatedAt: new Date().toISOString()
        });

        return res.json({ success: true, surveyorNotes: updatedNotes });
    } catch (err) {
        console.error('[Admin] Failed to append note:', err);
        return res.status(500).json({ error: 'Failed to save surveyor comment.' });
    }
});

/**
 * @route POST /api/admin/configs/confirm
 * @description Admin manually confirms the RSVP. Sets status to CONFIRMED.
 * @access Private
 */
app.post('/api/admin/configs/confirm', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const { configId } = req.body;
    try {
        await dbHelper.updateDoc('user_configs', configId, {
            status: 'CONFIRMED',
            'surveyAppointment.status': 'CONFIRMED',
            'surveyAppointment.rsvpStatus': 'accepted',
            updatedAt: new Date().toISOString()
        });
        return res.json({ success: true, message: 'Survey RSVP confirmed.' });
    } catch (err) {
        console.error('[Admin] Confirm RSVP failed:', err);
        return res.status(500).json({ error: 'Confirmation failed.' });
    }
});

/**
 * @route POST /api/admin/configs/issue-receipt
 * @description Issues a receipt for an INVOICED configuration and saves administrative receipt notes. Sets status to RECEIPT_ISSUED.
 * @access Private
 */
app.post('/api/admin/configs/issue-receipt', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. Only ADMIN can issue receipts.' });
    }

    const { configId, paymentDate, amountPaid, commencementDate, commencementTime, receiptNotes } = req.body;
    if (!configId || !paymentDate || !amountPaid || !commencementDate) {
        return res.status(400).json({ error: 'All receipt details are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });

        const currentRecord = snap.data();
        const isPrePricedDeal = Boolean(currentRecord.isDeal || currentRecord.dealId);
        if (currentRecord.status !== 'INVOICED' && !isPrePricedDeal) {
            return res.status(400).json({ error: 'Configuration must be INVOICED before issuing receipt, unless it is a pre-priced Solar Deal.' });
        }

        // Parse commencement date & time to Lagos WAT ISO
        let plannedStartAt = null;
        if (commencementDate) {
            const trimmedDate = String(commencementDate).trim();
            const timePart = (commencementTime && String(commencementTime).trim()) || '09:00';
            if (trimmedDate.includes('T')) {
                // Datetime local format: YYYY-MM-DDTHH:mm
                const [dPart, tPart] = trimmedDate.split('T');
                const [y, m, d] = dPart.split('-');
                const [hr, min] = tPart.split(':');
                const utcMs = Date.UTC(parseInt(y), parseInt(m) - 1, parseInt(d), parseInt(hr) - 1, parseInt(min));
                plannedStartAt = new Date(utcMs).toISOString();
            } else {
                // Standard YYYY-MM-DD format
                const [y, m, d] = trimmedDate.split('-').map(Number);
                const [hr, min] = timePart.split(':').map(Number);
                if (y && m && d) {
                    // WAT is UTC+1 -> UTC is hr - 1
                    const utcMs = Date.UTC(y, m - 1, d, (hr || 9) - 1, min || 0);
                    plannedStartAt = new Date(utcMs).toISOString();
                }
            }
        }

        const year = new Date().getFullYear();
        const cleanHash = configId.replace(/^cfg_/, '').substring(0, 6).toUpperCase();
        const receiptNumber = `SG-REC-${year}-${cleanHash}`;
        const receiptIssuedAt = new Date().toISOString();

        const updateData = {
            status: 'RECEIPT_ISSUED',
            receiptDetails: {
                paymentDate,
                amountPaid: parseFloat(amountPaid),
                commencementDate,
                commencementTime: commencementTime || '09:00',
                plannedStartAt,
                receiptNumber,
                receiptIssuedAt,
                notes: receiptNotes || ''
            },
            updatedAt: new Date().toISOString()
        };

        if (currentRecord.surveyAppointment) {
            updateData['surveyAppointment.status'] = 'CONFIRMED';
            updateData['surveyAppointment.rsvpStatus'] = 'accepted';
        }

        await dbHelper.updateDoc('user_configs', configId, updateData);

        // --- Automatically Create and Sync Project Tracking Record ---
        const projectId = `proj_${configId}`;
        const now = new Date();
        const nowIso = now.toISOString();

        let projectStatus = 'SCHEDULED';
        let pendingReason = null;
        if (!plannedStartAt) {
            projectStatus = 'PENDING';
            pendingReason = 'No date set';
        } else if (plannedStartAt <= nowIso) {
            projectStatus = 'PENDING';
            pendingReason = 'Commencement date already passed';
        }

        const projectData = {
            id: projectId,
            configId,
            customerName: currentRecord.customerName || 'Valued Customer',
            customerEmail: currentRecord.customerEmail,
            customerPhone: currentRecord.customerPhone || '',
            configName: currentRecord.configName || `Solar Setup (${currentRecord.specs?.panelCount || 0} Panels)`,
            status: projectStatus,
            plannedStartAt,
            pendingReason,
            autoPendingAt: null,
            statusEmailSent: false,
            adminEmailSent: false,
            statusHistory: [
                {
                    status: projectStatus,
                    by: req.user.email,
                    note: 'Project automatically created upon payment receipt issuance',
                    timestamp: nowIso
                }
            ],
            createdAt: nowIso,
            updatedAt: nowIso
        };

        await dbHelper.setDoc('projects', projectId, projectData, { merge: true });

        // --- Automatically Schedule Installation Kickoff in Google Calendar ---
        let calendarEventId = null;
        let calendarEventLink = null;
        if (plannedStartAt) {
            try {
                const calRes = await createInstallationKickoffEvent({
                    email: currentRecord.customerEmail,
                    customerName: currentRecord.customerName,
                    configName: currentRecord.configName,
                    startIso: plannedStartAt,
                    customerPhone: currentRecord.customerPhone
                });
                if (calRes && calRes.id) {
                    calendarEventId = calRes.id;
                    calendarEventLink = calRes.htmlLink || null;
                    await dbHelper.updateDoc('projects', projectId, {
                        calendarEventId,
                        calendarEventLink,
                        calendarRsvpStatus: 'needsAction',
                        calendarInviteSentAt: nowIso
                    });
                }
            } catch (calErr) {
                console.error('[CalendarService] Failed to create installation calendar kickoff event:', calErr.message || calErr);
            }
        }
        
        let receiptEmailSent = false;
        try {
            // Generate receipt PDF and email it
            const updatedConfig = {
                ...currentRecord,
                ...updateData
            };
            await sendReceiptEmail(currentRecord.customerEmail, updatedConfig, currentRecord.customerName);
            receiptEmailSent = true;
            console.log(`[Admin] Receipt successfully issued and emailed to ${currentRecord.customerEmail}`);
        } catch (emailErr) {
            console.error(`[Admin] Failed to send receipt email to ${currentRecord.customerEmail}:`, emailErr.message);
        }

        // Save email delivery state
        await dbHelper.updateDoc('user_configs', configId, { receiptEmailSent });

        if (!receiptEmailSent) {
            await logAdminEvent({
                type: "email_failed",
                refId: configId,
                summary: `Payment receipt email failed to send for config #${configId} to ${currentRecord.customerEmail} — needs manual resend`,
                severity: "attention"
            });
            return res.json({ success: true, message: 'Receipt issued in database, but the customer email receipt failed to send.' });
        }
        return res.json({ success: true, message: 'Receipt issued successfully.' });
    } catch (err) {
        console.error('[Admin] Issue receipt failed:', err);
        return res.status(500).json({ error: 'Issuing receipt failed.' });
    }
});


/**
 * @route POST /api/admin/configs/create-custom
 * @description Admin creates a custom configuration, registers/updates user details, sets status INVOICED, and emails the proposal PDF.
 * @access Private (Admin/Staff only)
 */
app.post('/api/admin/configs/create-custom', requireAuth, async (req, res) => {
    if (!req.user || !['ADMIN', 'SURVEYOR', 'SALES'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Unauthorized administrative operation.' });
    }

    try {
        const { 
            customerEmail, 
            customerPhone, 
            customerName, 
            panelCount, 
            panelWattage, 
            inverterCount, 
            inverterModel, 
            battery5kwhCount, 
            battery15kwhCount, 
            customFinalPrice, 
            customItems,
            notes 
        } = req.body;

        if (!customerEmail || !customerEmail.includes('@')) {
            return res.status(400).json({ error: 'Valid customer email is required.' });
        }

        const pCount = parseInt(panelCount, 10);
        const pWattage = parseInt(panelWattage, 10);
        const iCount = parseInt(inverterCount, 10);
        const iModel = inverterModel || '5KVA';
        const b5Count = parseInt(battery5kwhCount || 0, 10);
        const b15Count = parseInt(battery15kwhCount || 0, 10);

        if (isNaN(pCount) || isNaN(pWattage) || isNaN(iCount)) {
            return res.status(400).json({ error: 'Invalid specifications provided.' });
        }

        // Parse and validate custom accessories / surcharges
        const parsedCustomItems = Array.isArray(customItems) ? customItems.map(item => ({
            name: String(item.name || '').trim(),
            cost: parseFloat(item.cost) || 0
        })).filter(item => item.name && item.cost > 0) : [];

        const surchargesTotalNgn = parsedCustomItems.reduce((sum, item) => sum + item.cost, 0);

        // Run pricing calculations using live database variables
        const sheetsData = await getSheetsData();
        const { pricing, variables } = sheetsData;

        const getPrice = (specKey) => {
            const item = pricing[specKey];
            if (!item) throw new Error(`Missing pricing for ${specKey}`);
            return parseFloat(item.Unit_Cost_Naira || item.unit_price_ngn);
        };

        const baselineKey = variables['BASELINE_PANEL_KEY'] || 'JINKO_530W';
        const baselineWattage = parseFloat(variables['BASELINE_PANEL_WATTAGE'] || 530);
        const pricePerWatt = getPrice(baselineKey) / baselineWattage;

        const costPanels = pCount * pWattage * pricePerWatt;
        const costInverters = iCount * getPrice(iModel);
        const costBatteries = (b5Count * getPrice('5KWH')) + (b15Count * getPrice('15KWH'));

        const hardwareTotalNgn = costPanels + costInverters + costBatteries;
        const serviceChargeNgn = Math.round(hardwareTotalNgn * 0.20);
        const standardTotalNgn = hardwareTotalNgn + serviceChargeNgn + surchargesTotalNgn;
        let totalCapExNgn = standardTotalNgn;

        // Apply Custom Price Override if specified
        if (customFinalPrice && parseFloat(customFinalPrice) > 0) {
            totalCapExNgn = parseFloat(customFinalPrice);
        }

        const pv_kWp = (pCount * pWattage) / 1000;
        const peakSunHours = parseFloat(variables['PEAK_SUN_HOURS'] || 4.5);
        const systemEfficiency = parseFloat(variables['SYSTEM_EFFICIENCY'] || 0.82);
        const daily_kWh = pv_kWp * peakSunHours * systemEfficiency;

        const usdRate = await getUsdToNgnRate();

        const specsPayload = {
            panelCount: pCount,
            panelWattage: pWattage,
            inverterCount: iCount,
            inverterModel: iModel,
            battery5kwhCount: b5Count,
            battery15kwhCount: b15Count
        };

        const pricingPayload = {
            hardwareTotalNgn: Math.round(hardwareTotalNgn),
            serviceChargeNgn: Math.round(serviceChargeNgn),
            totalCapExNgn: Math.round(totalCapExNgn),
            usdRate
        };

        const systemMetricsPayload = {
            pv_kWp,
            daily_generation_kWh: daily_kWh
        };

        // 1. Auto-provision Customer User Account if missing
        const userSnap = await dbHelper.getDoc('users', customerEmail);
        const userPayload = {
            email: customerEmail,
            role: 'CUSTOMER',
            firstName: customerName || customerEmail.split('@')[0],
            phone: customerPhone || '',
            updatedAt: new Date().toISOString()
        };

        if (!userSnap.exists) {
            await dbHelper.setDoc('users', customerEmail, {
                ...userPayload,
                createdAt: new Date().toISOString()
            });
            console.log(`[Admin] Provisioned new user profile for: ${customerEmail}`);
        } else {
            const updateObj = {};
            if (customerName) updateObj.firstName = customerName;
            if (customerPhone) updateObj.phone = customerPhone;
            updateObj.updatedAt = new Date().toISOString();
            await dbHelper.updateDoc('users', customerEmail, updateObj);
        }

        // 2. Save Custom Configuration under user_configs with status = 'INVOICED'
        const configId = `cfg_${crypto.randomBytes(8).toString('hex')}`;
        const year = new Date().getFullYear();
        const cleanHash = configId.replace(/^cfg_/, '').substring(0, 6).toUpperCase();
        const newConfig = {
            configId,
            invoiceNumber: `SG-INV-${year}-${cleanHash}`,
            invoicedAt: new Date().toISOString(),
            customerEmail,
            customerName: customerName || '',
            customerPhone: customerPhone || '',
            specs: specsPayload,
            pricing: pricingPayload,
            systemMetrics: systemMetricsPayload,
            customItems: parsedCustomItems,
            status: 'INVOICED',
            configName: 'Custom Custom Quote',
            notes: notes || '',
            createdBy: 'ADMIN',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        await dbHelper.setDoc('user_configs', configId, newConfig);

        // 3. Generate Invoice PDF and email it
        const emailMsg = `Hi ${customerName || 'there'},\n\nWe have designed and structured a customized solar solution for your electricity requirements. Please find the official proposal invoice attached to this email.\n\nWarm regards,\nThe SwiphtGreen Team`;
        
        let invoiceEmailSent = false;
        try {
            await sendQuoteEmail(customerEmail, newConfig, null, emailMsg, customerName);
            invoiceEmailSent = true;
            console.log(`[Admin] Custom invoice generated and emailed to ${customerEmail}`);
        } catch (emailErr) {
            console.error(`[Admin] Failed to email custom invoice to ${customerEmail}:`, emailErr.message);
        }

        // Save email delivery state
        await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent });

        if (!invoiceEmailSent) {
            await logAdminEvent({
                type: "email_failed",
                refId: configId,
                summary: `Custom invoice email failed to send for config #${configId} to ${customerEmail} — needs manual resend`,
                severity: "attention"
            });
            return res.json({ success: true, configId, message: 'Custom invoice successfully created in database, but email receipt notification failed.' });
        }
        return res.json({ success: true, configId, message: 'Custom invoice sent and user profile successfully provisioned.' });

    } catch (err) {
        console.error('[Admin] Custom config generation failed:', err);
        return res.status(500).json({ error: 'Failed to generate custom configuration and email invoice.' });
    }
});

/**
 * @route POST /api/admin/configs/resend-email
 * @description Retries sending the invoice or receipt email for a configuration.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/configs/resend-email', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied.' });
    }

    const { configId } = req.body;
    if (!configId) {
        return res.status(400).json({ error: 'Configuration ID is required.' });
    }

    try {
        const snap = await dbHelper.getDoc('user_configs', configId);
        if (!snap.exists) return res.status(404).json({ error: 'Configuration not found.' });

        const cfg = snap.data();

        if (cfg.status === 'RECEIPT_ISSUED') {
            if (cfg.receiptEmailSent === true) {
                return res.status(400).json({ error: 'Receipt email has already been successfully sent to this customer. Resend blocked to prevent duplicates.' });
            }
            await sendReceiptEmail(cfg.customerEmail, cfg, cfg.customerName);
            await dbHelper.updateDoc('user_configs', configId, { receiptEmailSent: true });
            return res.json({ success: true, message: 'Receipt email resent successfully.' });
        } else if (cfg.status === 'INVOICED') {
            if (cfg.invoiceEmailSent === true) {
                return res.status(400).json({ error: 'Invoice email has already been successfully sent to this customer. Resend blocked to prevent duplicates.' });
            }
            const emailMsg = cfg.notes || `Please find your official SwiphtGreen proposal invoice attached to this email.`;
            await sendQuoteEmail(cfg.customerEmail, cfg, null, emailMsg, cfg.customerName, 'APPROVED');
            await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: true });
            return res.json({ success: true, message: 'Invoice email resent successfully.' });
        } else if (cfg.status === 'PENDING_APPROVAL') {
            if (cfg.invoiceEmailSent === true) {
                return res.status(400).json({ error: 'Draft proposal email has already been successfully sent to this customer. Resend blocked to prevent duplicates.' });
            }
            await sendQuoteEmail(cfg.customerEmail, cfg, null, null, cfg.customerName, 'DRAFT');
            await dbHelper.updateDoc('user_configs', configId, { invoiceEmailSent: true });
            return res.json({ success: true, message: 'Draft proposal email resent successfully.' });
        } else {
            return res.status(400).json({ error: `Resending email is not supported for configuration status: ${cfg.status}` });
        }
    } catch (err) {
        console.error('[Admin] Resend email failed:', err);
        return res.status(500).json({ error: err.message || 'Resend email failed.' });
    }
});

/**
 * @route GET /api/admin/gift-power-submissions
 * @description Secure endpoint to retrieve all Gift Power leads.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.get('/api/admin/gift-power-submissions', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    try {
        const submissionDocs = await dbHelper.getCollection('gift_power_submissions');
        const submissions = submissionDocs.map(({ data }) => data);

        // Sort by submittedAt descending (newest first)
        submissions.sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
        return res.json({ submissions });
    } catch (err) {
        console.error('[Admin] Failed to load Gift Power database:', err);
        return res.status(500).json({ error: 'Failed to fetch Gift Power leads.' });
    }
});

/**
 * @route POST /api/admin/gift-power/update-status
 * @description Secure endpoint to update status of a Gift Power lead.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/gift-power/update-status', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id, status } = req.body;
    if (!id || !status) {
        return res.status(400).json({ error: 'Submission ID and status are required.' });
    }

    const allowedStatuses = ['prospect', 'nurturing', 'committed_to_pay', 'part_paid', 'closed_won', 'closed_lost', 'followup_scheduled'];
    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status value.' });
    }

    try {
        const snap = await dbHelper.getDoc('gift_power_submissions', id);
        if (!snap.exists) {
            return res.status(404).json({ error: 'Lead submission not found.' });
        }

        await dbHelper.updateDoc('gift_power_submissions', id, { status, updatedAt: new Date().toISOString() });
        console.log(`[Admin] Gift Power Lead ${id} status successfully updated to: ${status}`);

        return res.json({ success: true, message: 'Status updated successfully.' });
    } catch (err) {
        console.error('[Admin] Failed to update Gift Power status:', err);
        return res.status(500).json({ error: 'Failed to update Gift Power lead status.' });
    }
});

/**
 * @route POST /api/admin/gift-power/append-note
 * @description Secure endpoint to append admin comments/notes to a Gift Power lead.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/gift-power/append-note', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id, noteText } = req.body;
    if (!id || !noteText) {
        return res.status(400).json({ error: 'Submission ID and note text are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('gift_power_submissions', id);
        if (!snap.exists) return res.status(404).json({ error: 'Lead submission not found.' });

        const currentLead = snap.data();
        const timestamp = new Date().toLocaleDateString('en-US', { hour: '2-digit', minute: '2-digit' });
        const author = req.user.firstName || req.user.email.split('@')[0];
        const newComment = `[${timestamp} - ${author}]: ${noteText}`;

        let existingNotes = currentLead.adminNotes || '';
        const updatedNotes = existingNotes ? `${existingNotes}\n${newComment}` : newComment;

        await dbHelper.updateDoc('gift_power_submissions', id, {
            adminNotes: updatedNotes,
            updatedAt: new Date().toISOString()
        });

        return res.json({ success: true, adminNotes: updatedNotes });
    } catch (err) {
        console.error('[Admin] Failed to append Gift Power lead note:', err);
        return res.status(500).json({ error: 'Failed to save admin note.' });
    }
});

/**
 * @route POST /api/admin/gift-power/book-followup
 * @description Secure endpoint to schedule a follow-up virtual meeting for a Gift Power lead.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/gift-power/book-followup', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id, requestedTimeSlot } = req.body;
    if (!id || !requestedTimeSlot) {
        return res.status(400).json({ error: 'Submission ID and meeting slot are required.' });
    }

    try {
        const snap = await dbHelper.getDoc('gift_power_submissions', id);
        if (!snap.exists) return res.status(404).json({ error: 'Lead submission not found.' });

        const currentLead = snap.data();
        
        // Push followup meeting record
        const followups = currentLead.followupMeetings || [];
        followups.push({
            scheduledAt: new Date().toISOString(),
            requestedTimeSlot,
            scheduledBy: req.user.email
        });

        await dbHelper.updateDoc('gift_power_submissions', id, {
            followupMeetings: followups,
            status: 'followup_scheduled',
            updatedAt: new Date().toISOString()
        });

        // Also trigger Calendar Event creation & Email if active (reusing Google Calendar and Brevo templates)
        try {
            const calendarResult = await createSurveyEvent(currentLead.email, requestedTimeSlot);
            await sendBookingConfirmationEmail(currentLead.email, requestedTimeSlot);
            console.log(`[Admin] Successfully created calendar meeting for followup lead ${id} (Event: ${calendarResult.id})`);
        } catch (calErr) {
            console.error('[Admin] Google Calendar sync failed for followup booking:', calErr.message);
        }

        return res.json({ success: true, followupMeetings: followups, message: 'Follow-up meeting successfully scheduled.' });
    } catch (err) {
        console.error('[Admin] Failed to book Gift Power followup:', err);
        return res.status(500).json({ error: 'Failed to schedule follow-up meeting.' });
    }
});

/**
 * @route POST /api/admin/gift-power/close
 * @description Secure endpoint to close a Gift Power lead as unsuccessful.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/gift-power/close', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (role !== 'ADMIN' && role !== 'SURVEYOR' && role !== 'SALES') {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id, reason } = req.body;
    if (!id) {
        return res.status(400).json({ error: 'Submission ID is required.' });
    }

    try {
        const snap = await dbHelper.getDoc('gift_power_submissions', id);
        if (!snap.exists) return res.status(404).json({ error: 'Lead submission not found.' });

        const currentLead = snap.data();
        const timestamp = new Date().toLocaleDateString('en-US', { hour: '2-digit', minute: '2-digit' });
        const author = req.user.firstName || req.user.email.split('@')[0];
        const newComment = `[${timestamp} - ${author}]: CLOSED LEAD. Reason: ${reason || 'Meeting went nowhere.'}`;

        let existingNotes = currentLead.adminNotes || '';
        const updatedNotes = existingNotes ? `${existingNotes}\n${newComment}` : newComment;

        await dbHelper.updateDoc('gift_power_submissions', id, {
            status: 'closed',
            adminNotes: updatedNotes,
            updatedAt: new Date().toISOString()
        });

        return res.json({ success: true, message: 'Lead successfully closed.' });
    } catch (err) {
        console.error('[Admin] Failed to close Gift Power lead:', err);
        return res.status(500).json({ error: 'Failed to close lead.' });
    }
});

// ==========================================
// --- SOLAR CROWD-INVESTMENT PORTAL ROUTES ---
// ==========================================

/**
 * @route GET /api/investor/portals
 * @description Public endpoint to list active investment campaigns.
 * @access Public
 */
app.get('/api/investor/portals', async (req, res) => {
    try {
        const [campaigns, breakdowns] = await Promise.all([
            getInvestmentPortals(),
            getInvestmentBreakdowns()
        ]);
        
        // Securely strip emails from all breakdowns to preserve investor privacy
        const secureBreakdowns = breakdowns.map(b => {
            const bCopy = { ...b };
            delete bCopy.Email;
            delete bCopy.email;
            return bCopy;
        });

        return res.json({ success: true, campaigns, allBreakdowns: secureBreakdowns });
    } catch (err) {
        console.error('[Investor] Failed to fetch investment campaigns:', err);
        return res.status(500).json({ error: 'Failed to retrieve investment campaigns.' });
    }
});

/**
 * @route POST /api/investor/verify-register
 * @description Verifies OTP, generates dynamic SGINV_XXXX ID, appends registration row, logs the investor in with session cookie.
 * @access Public
 */
app.post('/api/investor/verify-register', async (req, res) => {
    const email = String(req.body.email || '').toLowerCase().trim();
    const code = String(req.body.code || '').trim();
    const fullName = String(req.body.fullName || '').trim();
    const pledgeAmount = parseFloat(req.body.pledgeAmount) || 0;
    const bankName = String(req.body.bankName || '').trim();
    const accountNumber = String(req.body.accountNumber || '').trim();

    if (!email || !code || !fullName || pledgeAmount <= 0 || !bankName || !accountNumber) {
        return res.status(400).json({ error: 'All fields (Email, Code, Full Name, Pledge, Bank, and Account Number) are required.' });
    }

    try {
        // 1. Verify OTP first using same database otps verification
        const snap = await dbHelper.getDoc('otps', email);
        const otpData = snap.exists ? snap.data() : null;

        if (!otpData) {
            return res.status(400).json({ error: 'Invalid OTP or code has expired. Please request a new code.' });
        }

        if (otpData.locked || otpData.failedAttempts >= 5) {
            return res.status(400).json({ error: 'This OTP has been locked. Please request a new code.' });
        }

        if (new Date() > new Date(otpData.expiresAt)) {
            return res.status(400).json({ error: 'This OTP has expired. Please request a new code.' });
        }

        if (otpData.code !== code) {
            const newAttempts = (otpData.failedAttempts || 0) + 1;
            const isLocked = newAttempts >= 5;
            await dbHelper.updateDoc('otps', email, { failedAttempts: newAttempts, locked: isLocked });
            if (isLocked) {
                return res.status(400).json({ error: 'OTP locked due to 5 consecutive failed attempts. Please request a new code.' });
            }
            return res.status(400).json({ error: `Incorrect verification code. ${5 - newAttempts} attempts remaining.` });
        }

        // Clean up OTP document on successful verification
        await dbHelper.deleteDoc('otps', email);

        // 2. Generate Collisions-Free Investor ID (e.g. SGINV_1002)
        const regs = await getRegistrations(true); // forceRefresh to make sure we're up to date
        const bkdwns = await getInvestmentBreakdowns();

        let maxId = 1000;
        const idRegex = /SGINV_(\d+)/i;
        const scanIds = (list) => {
            list.forEach(item => {
                const invIdVal = item.Inv_ID || item.inv_id || item['Inv_ID'] || '';
                const match = String(invIdVal).match(idRegex);
                if (match) {
                    const num = parseInt(match[1], 10);
                    if (num > maxId) maxId = num;
                }
            });
        };
        scanIds(regs);
        scanIds(bkdwns);

        const newInvId = `SGINV_${maxId + 1}`;

        // 3. Append to Registration sheet tab
        const regPayload = {
            Inv_ID: newInvId,
            Full_Name: fullName,
            Email: email,
            Pledge: pledgeAmount,
            Bank: bankName,
            Account_Number: accountNumber,
            Status: 'Pending Verification'
        };

        await addRegistration(regPayload);

        await logAdminEvent({
            type: "investor_new",
            refId: newInvId,
            summary: `New investor pledge of ₦${parseFloat(pledgeAmount).toLocaleString('en-NG')} registered by ${fullName} (ID: ${newInvId})`,
            severity: "info"
        });

        // 4. Provision customer user account in firestore if not exists
        let role = 'CUSTOMER';
        const staffLookup = await getAuthorizedUsers();
        if (staffLookup[email] && staffLookup[email].active) {
            role = staffLookup[email].role;
        }

        const userSnap = await dbHelper.getDoc('users', email);
        const firstName = fullName.split(' ')[0];
        const userPayload = {
            email,
            role,
            firstName,
            fullName,
            updatedAt: new Date().toISOString()
        };

        if (!userSnap.exists) {
            await dbHelper.setDoc('users', email, { ...userPayload, createdAt: new Date().toISOString() });
        } else {
            await dbHelper.updateDoc('users', email, userPayload);
        }

        // 5. Create secure session cookie to log user in instantly
        const sessionToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30); // 30 days

        await dbHelper.setDoc('sessions', sessionToken, {
            email,
            role,
            firstName,
            expiresAt: expiresAt.toISOString()
        });

        res.cookie('swipht_session', sessionToken, {
            httpOnly: true,
            secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
            sameSite: 'strict',
            expires: expiresAt
        });

        // 6. Send pledge confirmation email to investor via Brevo
        try {
            await sendInvestorPledgeEmail(email, {
                fullName,
                pledgeAmount,
                bankName,
                accountNumber,
                invId: newInvId
            });
        } catch (emailErr) {
            console.error('[Investor] Failed to send pledge confirmation email:', emailErr);
        }

        console.log(`[Investor] Pledge verified & registered for ${email} with ID ${newInvId}. Logged in successfully.`);
        return res.json({ success: true, email, role, firstName, invId: newInvId });

    } catch (err) {
        console.error('[Investor] Pledge verification and registration failed:', err);
        return res.status(500).json({ error: 'Failed to complete pledge registration.' });
    }
});

/**
 * @route GET /api/investor/me
 * @description Retrieves current user's investments, pledges, payouts, and matching campaigns.
 * @access Private
 */
app.get('/api/investor/me', requireAuth, async (req, res) => {
    try {
        const email = req.user.email;

        // Fetch data from sheets
        const [registrations, breakdowns, payouts, campaigns] = await Promise.all([
            getRegistrations(),
            getInvestmentBreakdowns(),
            getPayouts(),
            getInvestmentPortals()
        ]);

        // Filter registrations (pledges) matching email
        const userPledges = registrations.filter(r => String(r.Email || r.email || '').toLowerCase().trim() === email);

        // Filter breakdowns (active investments) matching email
        const userInvestments = breakdowns.filter(b => String(b.Email || b.email || '').toLowerCase().trim() === email);

        // Collect all related investor IDs
        const investorIds = new Set();
        userPledges.forEach(p => { if (p.Inv_ID) investorIds.add(String(p.Inv_ID).trim()); });
        userInvestments.forEach(i => { if (i.Inv_ID) investorIds.add(String(i.Inv_ID).trim()); });

        // Filter payouts matching user investor IDs
        const userPayouts = payouts.filter(p => p.Inv_ID && investorIds.has(String(p.Inv_ID).trim()));

        const isInvestor = userPledges.length > 0 || userInvestments.length > 0;

        // Securely strip emails from all breakdowns to preserve investor privacy
        const secureBreakdowns = breakdowns.map(b => {
            const bCopy = { ...b };
            delete bCopy.Email;
            delete bCopy.email;
            return bCopy;
        });

        return res.json({
            success: true,
            isInvestor,
            pledges: userPledges,
            investments: userInvestments,
            payouts: userPayouts,
            campaigns: campaigns,
            allBreakdowns: secureBreakdowns
        });
    } catch (err) {
        console.error('[Investor] Failed to fetch personal investor details:', err);
        return res.status(500).json({ error: 'Failed to retrieve investor details.' });
    }
});

/**
 * @route GET /api/admin/investors
 * @description Lists all registrations, investment breakdowns, portals, and payouts for admins.
 * @access Private (Admin only)
 */
app.get('/api/admin/investors', requireAuth, async (req, res) => {
    if (req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. Administrative role required.' });
    }

    try {
        const [registrations, breakdowns, payouts, campaigns] = await Promise.all([
            getRegistrations(true),
            getInvestmentBreakdowns(true),
            getPayouts(true),
            getInvestmentPortals(true)
        ]);

        return res.json({
            success: true,
            registrations,
            breakdowns,
            payouts,
            campaigns
        });
    } catch (err) {
        console.error('[Admin] Failed to load investor database lists:', err);
        return res.status(500).json({ error: 'Failed to retrieve administrative investor details.' });
    }
});

/**
 * @route POST /api/admin/investor/approve
 * @description Approves a registered pledge: updates Registration row to Approved.
 * @access Private (Admin only)
 */
app.post('/api/admin/investor/approve', requireAuth, async (req, res) => {
    if (req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. ADMIN permission required.' });
    }

    const { invId, email } = req.body;
    if (!invId && !email) {
        return res.status(400).json({ error: 'Investor ID or email is required.' });
    }

    try {
        const queryVal = invId || email;
        
        // Update Registration status to "Approved"
        await updateRegistrationStatus(queryVal, 'Approved');

        // Fetch registrations to extract detail for email trigger
        const regs = await getRegistrations();
        const record = regs.find(r => String(r.Inv_ID).toLowerCase().trim() === String(queryVal).toLowerCase().trim() || String(r.Email).toLowerCase().trim() === String(queryVal).toLowerCase().trim());
        
        if (record) {
            // Send Approval Email to user via Brevo
            try {
                await sendInvestorApprovalEmail(record.Email, {
                    fullName: record.Full_Name || record.Name || 'Investor',
                    invId: record.Inv_ID
                });
            } catch (emailErr) {
                console.error('[Admin] Failed to send approval notification email:', emailErr);
            }
        }

        console.log(`[Admin] Approved investor pledge for ID/Email: ${queryVal}`);
        return res.json({ success: true, message: 'Investor pledge successfully verified and approved.' });
    } catch (err) {
        console.error('[Admin] Failed to approve investor pledge:', err);
        return res.status(500).json({ error: err.message || 'Failed to approve investor pledge.' });
    }
});

/**
 * @route POST /api/admin/investor/payout
 * @description Issues a payouts: appends a row inside Payout sheet and emails notification.
 * @access Private (Admin only)
 */
app.post('/api/admin/investor/payout', requireAuth, async (req, res) => {
    if (req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. ADMIN permission required.' });
    }

    const { invId, fullName, email, amount } = req.body;
    const payoutAmount = parseFloat(amount);

    if (!invId || !fullName || !email || isNaN(payoutAmount) || payoutAmount <= 0) {
        return res.status(400).json({ error: 'Investor ID, full name, email, and a positive payout amount are required.' });
    }

    try {
        const dateStr = new Date().toISOString().split('T')[0];
        
        // Append row to Payout sheet tab
        await addPayout({
            Date: dateStr,
            Inv_ID: invId,
            Fullname: fullName,
            Amount: payoutAmount
        });

        // Email disbursement receipt to user
        try {
            await sendInvestorPayoutEmail(email, {
                fullName,
                amount: payoutAmount,
                invId
            });
        } catch (emailErr) {
            console.error('[Admin] Failed to send payout disbursement email:', emailErr);
        }

        console.log(`[Admin] Disbursed payout of ₦${payoutAmount.toLocaleString()} to ${invId} (${email})`);
        return res.json({ success: true, message: 'Payout logged successfully and confirmation email sent.' });
    } catch (err) {
        console.error('[Admin] Failed to record payout disbursement:', err);
        return res.status(500).json({ error: 'Failed to log payout disbursement.' });
    }
});

/**
 * @route POST /api/cron/rsvp-sync
 * @description Syncs Google Calendar attendee RSVPs for all active bookings awaiting RSVP.
 *              Marks accepted appointments as CONFIRMED.
 *              Sends daily persistent reminder emails (up to 3) to attendees who have not yet accepted.
 * @access Private (Protected via X-Cron-Secret shared header key)
 */
app.post('/api/cron/rsvp-sync', async (req, res) => {
    const cronSecret = req.headers['x-cron-secret'];
    const expectedSecret = process.env.CRON_SECRET;

    if (!cronSecret || cronSecret !== expectedSecret) {
        return res.status(401).json({ error: 'Unauthorized. Shared cron secret is missing or invalid.' });
    }

    try {
        const awaitingDocs = await dbHelper.getCollection('user_configs', [
            { field: 'status', operator: '==', value: 'AWAITING_RSVP' }
        ]);

        let checkedCount = 0;
        let confirmedCount = 0;
        let remindersSent = 0;
        const now = new Date();

        for (const doc of awaitingDocs) {
            const configId = doc.id;
            const cfg = doc.data;
            const appt = cfg.surveyAppointment;

            if (!appt || !appt.eventId) continue;
            checkedCount++;

            try {
                const event = await getCalendarEvent(appt.eventId);
                if (!event) continue;

                const customerEmail = (cfg.customerEmail || '').toLowerCase().trim();
                const attendee = (event.attendees || []).find(a => (a.email || '').toLowerCase().trim() === customerEmail);
                const rsvpStatus = attendee ? attendee.responseStatus : 'needsAction';
                const hangoutLink = event.hangoutLink || (event.conferenceData && event.conferenceData.entryPoints ? event.conferenceData.entryPoints.find(e => e.entryPointType === 'video')?.uri : null) || appt.hangoutLink || null;

                if (rsvpStatus === 'accepted') {
                    // Confirmed RSVP!
                    await dbHelper.updateDoc('user_configs', configId, {
                        status: 'CONFIRMED',
                        'surveyAppointment.status': 'CONFIRMED',
                        'surveyAppointment.rsvpStatus': 'accepted',
                        'surveyAppointment.hangoutLink': hangoutLink,
                        updatedAt: now.toISOString()
                    });
                    confirmedCount++;

                    await logAdminEvent({
                        type: "survey_rsvp_accepted",
                        refId: configId,
                        summary: `Customer ${customerEmail} confirmed RSVP ('accepted') for survey on ${appt.dateTimeWAT || appt.requestedDate || 'scheduled slot'}. Meet: ${hangoutLink || 'Google Meet'}.`,
                        severity: "info"
                    });
                    console.log(`[RsvpSync] Confirmed RSVP accepted for config ${configId} (${customerEmail})`);
                } else {
                    // Check if meeting date has already passed
                    const apptDate = new Date(appt.dateTimeWAT || appt.requestedTimeSlot || appt.requestedDate);
                    if (apptDate < now) {
                        // Past appointment, skip reminders
                        continue;
                    }

                    // Check reminder eligibility (Max 3 reminders, 24 hours apart)
                    const reminderCount = appt.reminderCount || 0;
                    if (reminderCount < 3) {
                        const lastSent = appt.lastReminderSentAt ? new Date(appt.lastReminderSentAt) : new Date(appt.bookedAt || cfg.createdAt || 0);
                        const msSinceLast = now.getTime() - lastSent.getTime();
                        const ONE_DAY_MS = 24 * 60 * 60 * 1000;

                        if (msSinceLast >= ONE_DAY_MS) {
                            try {
                                await sendRSVPReminderEmail(customerEmail, {
                                    startIsoString: appt.requestedTimeSlot || appt.dateTimeWAT,
                                    hangoutLink,
                                    calendarLink: appt.calendarLink,
                                    reminderNumber: reminderCount + 1
                                });
                                remindersSent++;

                                await dbHelper.updateDoc('user_configs', configId, {
                                    'surveyAppointment.lastReminderSentAt': now.toISOString(),
                                    'surveyAppointment.reminderCount': reminderCount + 1,
                                    'surveyAppointment.rsvpStatus': rsvpStatus,
                                    'surveyAppointment.hangoutLink': hangoutLink,
                                    updatedAt: now.toISOString()
                                });

                                console.log(`[RsvpSync] Dispatched RSVP reminder #${reminderCount + 1} to ${customerEmail} for config ${configId}`);
                            } catch (emailErr) {
                                console.error(`[RsvpSync] Failed to send reminder email to ${customerEmail}:`, emailErr);
                            }
                        }
                    }
                }
            } catch (eventErr) {
                console.error(`[RsvpSync] Error checking event ${appt.eventId} for config ${configId}:`, eventErr);
            }
        }

        // --- Sync Installation Kickoff RSVPs for Projects ---
        let projectRsvpChecked = 0;
        let projectRsvpConfirmed = 0;
        let projectRemindersSent = 0;

        try {
            const allProjects = await dbHelper.getCollection('projects');
            const awaitingProjects = allProjects.filter(p => p.data && p.data.calendarEventId && p.data.calendarRsvpStatus !== 'accepted' && p.data.calendarRsvpStatus !== 'declined');

            for (const pDoc of awaitingProjects) {
                const projId = pDoc.id;
                const proj = pDoc.data;
                if (!proj.calendarEventId) continue;
                projectRsvpChecked++;

                try {
                    const event = await getCalendarEvent(proj.calendarEventId);
                    if (!event) continue;

                    const customerEmail = (proj.customerEmail || '').toLowerCase().trim();
                    const attendee = (event.attendees || []).find(a => (a.email || '').toLowerCase().trim() === customerEmail);
                    const rsvpStatus = attendee ? attendee.responseStatus : 'needsAction';

                    if (rsvpStatus === 'accepted') {
                        await dbHelper.updateDoc('projects', projId, {
                            calendarRsvpStatus: 'accepted',
                            calendarEventLink: event.htmlLink || proj.calendarEventLink || null,
                            updatedAt: now.toISOString()
                        });
                        projectRsvpConfirmed++;

                        await logAdminEvent({
                            type: 'project_rsvp_accepted',
                            refId: projId,
                            summary: `Customer ${customerEmail} confirmed installation RSVP ('accepted') for project #${projId} (${proj.configName || 'Solar System'}).`,
                            severity: 'info'
                        });
                        console.log(`[RsvpSync] Confirmed installation RSVP accepted for project ${projId} (${customerEmail})`);
                    } else if (rsvpStatus === 'declined') {
                        await dbHelper.updateDoc('projects', projId, {
                            calendarRsvpStatus: 'declined',
                            updatedAt: now.toISOString()
                        });
                        await logAdminEvent({
                            type: 'project_rsvp_declined',
                            refId: projId,
                            summary: `Customer ${customerEmail} DECLINED installation calendar invite for project #${projId}. Staff follow-up needed.`,
                            severity: 'attention'
                        });
                    } else {
                        // Still needs action - check if planned start has already passed
                        const startDate = new Date(proj.plannedStartAt);
                        if (startDate < now) continue;

                        const reminderCount = proj.calendarReminderCount || 0;
                        if (reminderCount < 3) {
                            const lastSent = proj.lastCalendarReminderSentAt ? new Date(proj.lastCalendarReminderSentAt) : new Date(proj.calendarInviteSentAt || proj.createdAt || 0);
                            const msSinceLast = now.getTime() - lastSent.getTime();
                            const ONE_DAY_MS = 24 * 60 * 60 * 1000;

                            if (msSinceLast >= ONE_DAY_MS) {
                                try {
                                    await sendInstallationRSVPReminderEmail(customerEmail, {
                                        customerName: proj.customerName,
                                        configName: proj.configName,
                                        startIsoString: proj.plannedStartAt,
                                        reminderNumber: reminderCount + 1
                                    });
                                    projectRemindersSent++;

                                    await dbHelper.updateDoc('projects', projId, {
                                        lastCalendarReminderSentAt: now.toISOString(),
                                        calendarReminderCount: reminderCount + 1,
                                        calendarRsvpStatus: rsvpStatus,
                                        updatedAt: now.toISOString()
                                    });

                                    console.log(`[RsvpSync] Dispatched installation RSVP reminder #${reminderCount + 1} to ${customerEmail} for project ${projId}`);
                                } catch (emailErr) {
                                    console.error(`[RsvpSync] Failed to send installation reminder email to ${customerEmail}:`, emailErr);
                                }
                            }
                        }
                    }
                } catch (pErr) {
                    console.error(`[RsvpSync] Error checking calendar event for project ${projId}:`, pErr);
                }
            }
        } catch (projSyncErr) {
            console.error('[RsvpSync] Error querying projects awaiting calendar RSVP:', projSyncErr);
        }

        return res.json({
            success: true,
            message: 'RSVP sync completed.',
            surveys: {
                checkedCount,
                confirmedCount,
                remindersSent
            },
            projects: {
                projectRsvpChecked,
                projectRsvpConfirmed,
                projectRemindersSent
            }
        });
    } catch (err) {
        console.error('[RsvpSync] Error executing RSVP sync cron:', err);
        return res.status(500).json({ error: 'Internal server error while executing RSVP sync.' });
    }
});

/**
 * @route POST /api/cron/admin-hourly-digest
 * @description Generates and emails an hourly administrative digest of new activity and needs-attention events.
 * @access Private (Protected via X-Cron-Secret shared header key)
 */
app.post('/api/cron/admin-hourly-digest', async (req, res) => {
    const cronSecret = req.headers['x-cron-secret'];
    const expectedSecret = process.env.CRON_SECRET;

    if (!cronSecret || cronSecret !== expectedSecret) {
        return res.status(401).json({ error: 'Unauthorized. Shared cron secret is missing or invalid.' });
    }

    try {
        const eventDocs = await dbHelper.getCollection('admin_events', [
            { field: 'emailed', operator: '==', value: false }
        ]);
        const events = eventDocs.map(({ id, data }) => ({ id, ...data }));

        // Sort events chronologically ascending (ordered by createdAt)
        events.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        if (events.length === 0) {
            // Quiet log - no events to digest
            return res.json({ success: true, message: 'No new administrative events found. Digest skipped.' });
        }

        const recipientEmail = process.env.GIFT_POWER_NOTIFY_EMAIL || 'swiphtgreen@gmail.com';

        // Dispatch the single styled digest email
        await sendAdminDigestEmail(recipientEmail, events);
        console.log(`[Cron] Administrative hourly digest successfully emailed to ${recipientEmail} with ${events.length} events.`);

        // Batch update all included events to emailed: true
        for (const event of events) {
            await dbHelper.updateDoc('admin_events', event.id, { emailed: true });
        }

        return res.json({
            success: true,
            message: 'Hourly administrative digest completed and emailed successfully.',
            eventCount: events.length
        });

    } catch (err) {
        console.error('[Cron] Critical error running hourly administrative digest:', err);
        return res.status(500).json({ error: 'Internal server error while executing admin digest.' });
    }
});

/**
 * @route POST /api/cron/projects-overdue-check
 * @description Automatically checks for overdue SCHEDULED projects and flips them to PENDING.
 * @access Private (Protected via X-Cron-Secret header)
 */
app.post('/api/cron/projects-overdue-check', async (req, res) => {
    const cronSecret = req.headers['x-cron-secret'];
    const expectedSecret = process.env.CRON_SECRET;

    if (!expectedSecret || !cronSecret) {
        return res.status(401).json({ error: 'Unauthorized. Shared cron secret is missing or invalid.' });
    }

    const secretBuf = Buffer.from(String(cronSecret));
    const expectedBuf = Buffer.from(String(expectedSecret));

    if (secretBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(secretBuf, expectedBuf)) {
        return res.status(401).json({ error: 'Unauthorized. Shared cron secret is missing or invalid.' });
    }

    try {
        const result = await flipOverduePending(new Date());
        return res.json({
            success: true,
            message: `Overdue projects check completed. Flipped ${result.flippedCount} project(s) to PENDING.`,
            ...result
        });
    } catch (err) {
        console.error('[Cron] Critical error running overdue projects check:', err);
        return res.status(500).json({ error: 'Internal server error while executing overdue projects check.' });
    }
});

/**
 * @route GET /api/admin/projects
 * @description Retrieves all projects for the Admin Console, running an automatic overdue check first.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.get('/api/admin/projects', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (!['ADMIN', 'SURVEYOR', 'SALES'].includes(role)) {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    // Non-fatal hook: run overdue check, but do not fail the request if sweep encounters an error
    try {
        await flipOverduePending(new Date());
    } catch (sweepErr) {
        console.error('[Admin] Non-fatal error during pre-fetch overdue projects sweep:', sweepErr);
    }

    try {
        const projectDocs = await dbHelper.getCollection('projects');
        const projects = projectDocs.map(({ id, data }) => ({ id, ...data }));

        // Auto-sync any projects awaiting RSVP that have a calendar event
        for (const proj of projects) {
            const isUnconfirmed = proj.calendarRsvpStatus !== 'accepted' && proj.calendarRsvpStatus !== 'declined';
            if (proj.calendarEventId && isUnconfirmed) {
                try {
                    const event = await getCalendarEvent(proj.calendarEventId);
                    if (event && event.attendees) {
                        const email = (proj.customerEmail || '').toLowerCase().trim();
                        const att = event.attendees.find(a => (a.email || '').toLowerCase().trim() === email);
                        const rsvpStatus = att ? att.responseStatus : 'needsAction';
                        if (rsvpStatus && rsvpStatus !== proj.calendarRsvpStatus) {
                            proj.calendarRsvpStatus = rsvpStatus;
                            await dbHelper.updateDoc('projects', proj.id, {
                                calendarRsvpStatus: rsvpStatus,
                                calendarEventLink: event.htmlLink || proj.calendarEventLink || null,
                                updatedAt: new Date().toISOString()
                            });
                            if (rsvpStatus === 'accepted') {
                                await logAdminEvent({
                                    type: 'project_rsvp_accepted',
                                    refId: proj.id,
                                    summary: `Customer ${email} confirmed installation RSVP ('accepted') for project #${proj.id}.`,
                                    severity: 'info'
                                });
                            }
                        }
                    }
                } catch (calSyncErr) {
                    // Non-fatal calendar sync
                }
            }
        }

        // Sort descending by plannedStartAt or createdAt
        projects.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

        return res.json({ success: true, projects });
    } catch (err) {
        console.error('[Admin] Error fetching projects:', err);
        return res.status(500).json({ error: 'Failed to retrieve projects.' });
    }
});

/**
 * @route GET /api/projects/mine
 * @description Retrieves projects belonging to the authenticated customer, running an automatic overdue check first.
 * @access Private
 */
app.get('/api/projects/mine', requireAuth, async (req, res) => {
    // Non-fatal hook: run overdue check, but do not fail customer request if sweep encounters an error
    try {
        await flipOverduePending(new Date());
    } catch (sweepErr) {
        console.error('[Projects] Non-fatal error during customer pre-fetch overdue projects sweep:', sweepErr);
    }

    try {
        const projectDocs = await dbHelper.getCollection('projects', [
            { field: 'customerEmail', operator: '==', value: req.user.email }
        ]);
        const projects = projectDocs.map(({ id, data }) => ({ id, ...data }));

        projects.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

        return res.json({ success: true, projects });
    } catch (err) {
        console.error('[Projects] Error fetching customer projects:', err);
        return res.status(500).json({ error: 'Failed to retrieve your projects.' });
    }
});

/**
 * @route POST /api/admin/projects/:id/status
 * @description Updates the status and/or planned start date/time of a project.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/projects/:id/status', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (!['ADMIN', 'SURVEYOR', 'SALES'].includes(role)) {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id } = req.params;
    const { status, plannedStartAt, note } = req.body;

    const allowedStatuses = ['SCHEDULED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
    if (status && !allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid project status.' });
    }

    try {
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) {
            return res.status(404).json({ error: 'Project not found.' });
        }

        const project = projDoc.data();
        const updateData = { updatedAt: new Date().toISOString() };
        const isExitingPending = project.status === 'PENDING' && status && status !== 'PENDING';

        // Validation: Setting a project to SCHEDULED requires a plannedStartAt in the future
        if (status === 'SCHEDULED') {
            const targetDate = plannedStartAt || project.plannedStartAt;
            if (!targetDate) {
                return res.status(400).json({ error: 'Setting a project to SCHEDULED requires a planned date and time in the future.' });
            }

            const parsedTarget = new Date(targetDate);
            if (isNaN(parsedTarget.getTime()) || parsedTarget <= new Date()) {
                return res.status(400).json({ error: 'Setting a project to SCHEDULED requires a planned date and time strictly in the future.' });
            }

            updateData.plannedStartAt = parsedTarget.toISOString();
            updateData.status = 'SCHEDULED';
            updateData.pendingReason = null;
            updateData.autoPendingAt = null;
            updateData.statusEmailSent = false;
            updateData.adminEmailSent = false;
        } else if (status === 'IN_PROGRESS') {
            updateData.status = 'IN_PROGRESS';
            updateData.pendingReason = null;
            updateData.autoPendingAt = null;
            updateData.statusEmailSent = false;
            updateData.adminEmailSent = false;
            if (plannedStartAt) {
                updateData.plannedStartAt = new Date(plannedStartAt).toISOString();
            }
        } else if (status === 'COMPLETED') {
            updateData.status = 'COMPLETED';
            updateData.pendingReason = null;
            updateData.autoPendingAt = null;
            updateData.statusEmailSent = false;
            updateData.adminEmailSent = false;
            updateData.completedAt = new Date().toISOString();
            if (plannedStartAt) {
                updateData.plannedStartAt = new Date(plannedStartAt).toISOString();
            }
        } else if (status === 'PENDING') {
            updateData.status = 'PENDING';
            if (note) {
                updateData.pendingReason = note;
            }
            if (plannedStartAt) {
                updateData.plannedStartAt = new Date(plannedStartAt).toISOString();
            }
        } else if (status) {
            updateData.status = status;
            if (isExitingPending) {
                updateData.pendingReason = null;
                updateData.autoPendingAt = null;
                updateData.statusEmailSent = false;
                updateData.adminEmailSent = false;
            }
            if (plannedStartAt) {
                updateData.plannedStartAt = new Date(plannedStartAt).toISOString();
            }
        } else if (plannedStartAt) {
            updateData.plannedStartAt = new Date(plannedStartAt).toISOString();
        }

        // Append to status history if status changed
        if (status && status !== project.status) {
            const statusHistory = project.statusHistory || [];
            statusHistory.push({
                status,
                by: req.user.email,
                note: note || `Status updated to ${status}`,
                timestamp: new Date().toISOString()
            });
            updateData.statusHistory = statusHistory;
        }

        await dbHelper.updateDoc('projects', id, updateData);
        return res.json({ success: true, message: 'Project updated successfully.', project: { ...project, ...updateData } });

    } catch (err) {
        console.error('[Admin] Error updating project status:', err);
        return res.status(500).json({ error: 'Failed to update project.' });
    }
});

/**
 * @route POST /api/admin/projects/:id/calendar-invite
 * @description Generates a Google Calendar event for an installation kickoff and sends an invitation to the customer.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/projects/:id/calendar-invite', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (!['ADMIN', 'SURVEYOR', 'SALES'].includes(role)) {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id } = req.params;

    try {
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) {
            return res.status(404).json({ error: 'Project not found.' });
        }

        const project = projDoc.data();
        if (!project.plannedStartAt) {
            return res.status(400).json({ error: 'Cannot send calendar invitation without a planned start date and time. Please set a schedule first.' });
        }

        if (!project.customerEmail) {
            return res.status(400).json({ error: 'Project has no customer email address.' });
        }

        const calRes = await createInstallationKickoffEvent({
            email: project.customerEmail,
            customerName: project.customerName,
            configName: project.configName,
            startIso: project.plannedStartAt,
            customerPhone: project.customerPhone
        });

        if (!calRes || !calRes.id) {
            return res.status(500).json({
                error: 'Failed to create Google Calendar event. Please ensure Google Calendar is authorized.'
            });
        }

        const nowIso = new Date().toISOString();
        const updateData = {
            calendarEventId: calRes.id,
            calendarEventLink: calRes.htmlLink || null,
            calendarRsvpStatus: 'needsAction',
            calendarInviteSentAt: nowIso,
            calendarReminderCount: 0,
            updatedAt: nowIso
        };

        await dbHelper.updateDoc('projects', id, updateData);

        await logAdminEvent({
            type: 'project_calendar_invited',
            refId: id,
            summary: `Dispatched Google Calendar installation kickoff invitation to ${project.customerEmail} for project #${id}.`,
            severity: 'info'
        });

        return res.json({
            success: true,
            message: 'Installation kickoff event added to calendar and invitation sent to customer.',
            calendarEventId: calRes.id,
            calendarEventLink: calRes.htmlLink || null
        });

    } catch (err) {
        console.error('[Admin] Error dispatching calendar invite for project:', err);
        return res.status(500).json({ error: 'Internal server error while creating calendar invitation.' });
    }
});

/**
 * @route POST /api/admin/projects/:id/sync-rsvp
 * @description Force-syncs Google Calendar attendee response status for a single project.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.post('/api/admin/projects/:id/sync-rsvp', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (!['ADMIN', 'SURVEYOR', 'SALES'].includes(role)) {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id } = req.params;

    try {
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) {
            return res.status(404).json({ error: 'Project not found.' });
        }

        const project = projDoc.data();
        if (!project.calendarEventId) {
            return res.status(400).json({ error: 'This project has not been added to Google Calendar yet.' });
        }

        const event = await getCalendarEvent(project.calendarEventId);
        if (!event) {
            return res.status(404).json({ error: 'Calendar event could not be retrieved from Google Calendar.' });
        }

        const email = (project.customerEmail || '').toLowerCase().trim();
        const attendee = (event.attendees || []).find(a => (a.email || '').toLowerCase().trim() === email);
        const rsvpStatus = attendee ? attendee.responseStatus : 'needsAction';

        const updateData = {
            calendarRsvpStatus: rsvpStatus,
            calendarEventLink: event.htmlLink || project.calendarEventLink || null,
            updatedAt: new Date().toISOString()
        };

        await dbHelper.updateDoc('projects', id, updateData);

        if (rsvpStatus === 'accepted' && project.calendarRsvpStatus !== 'accepted') {
            await logAdminEvent({
                type: 'project_rsvp_accepted',
                refId: id,
                summary: `Customer ${email} confirmed installation RSVP ('accepted') for project #${id}.`,
                severity: 'info'
            });
        }

        return res.json({
            success: true,
            message: `Calendar RSVP status synced: ${rsvpStatus}`,
            calendarRsvpStatus: rsvpStatus,
            calendarEventLink: updateData.calendarEventLink
        });

    } catch (err) {
        console.error('[Admin] Error syncing calendar RSVP for project:', err);
        return res.status(500).json({ error: 'Failed to sync calendar RSVP status.' });
    }
});

/**
 * @route GET /api/admin/projects/:id/receipt-pdf
 * @description Generates and streams the exact official PDF receipt for a scheduled project.
 * @access Private (Staff Roles: ADMIN, SURVEYOR, SALES)
 */
app.get('/api/admin/projects/:id/receipt-pdf', requireAuth, async (req, res) => {
    const role = req.user.role;
    if (!['ADMIN', 'SURVEYOR', 'SALES'].includes(role)) {
        return res.status(403).json({ error: 'Access denied. Staff permissions are required.' });
    }

    const { id } = req.params;

    try {
        const projDoc = await dbHelper.getDoc('projects', id);
        if (!projDoc.exists) {
            return res.status(404).json({ error: 'Project not found.' });
        }

        const project = projDoc.data();
        if (!project.configId) {
            return res.status(400).json({ error: 'Project has no linked proposal configuration.' });
        }

        const configDoc = await dbHelper.getDoc('user_configs', project.configId);
        if (!configDoc.exists) {
            return res.status(404).json({ error: 'Linked configuration record not found.' });
        }

        const config = configDoc.data();
        if (!config.receiptDetails) {
            return res.status(404).json({ error: 'No official receipt details found for this project.' });
        }

        const customerName = config.customerName || project.customerName || 'Valued Customer';
        const customerEmail = config.customerEmail || project.customerEmail || '';

        const pdfBuffer = await generateReceiptPdf(config, customerName, customerEmail);

        const filename = `SwiphtGreen_Receipt_${config.configId || project.configId}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', pdfBuffer.length);

        return res.send(pdfBuffer);

    } catch (err) {
        console.error('[Admin] Failed to generate and stream receipt PDF:', err);
        return res.status(500).json({ error: 'Failed to generate receipt PDF.' });
    }
});

// --- Error Handling ---
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).send('Something broke!');
});

// --- Server ---
async function startServer() {
    console.log(`[Startup] DB mode=${isDevMock ? 'mock' : 'firestore'} projectId=${projectId} K_SERVICE=${isCloudRun ? 'set' : 'not set'}`);
    if (!isCloudRun && !isDevMock) {
        console.warn(`*** WARNING: This local process is connected to real Firestore in project ${projectId}. Writes will affect production data if this is the configured project. ***`);
    }
    if (isCloudRun) {
        try {
            await dbHelper.checkConnection();
        } catch (error) {
            console.error('[Startup] Firestore connectivity check failed; refusing to serve traffic:', error);
            process.exit(1);
        }
    }

    app.listen(port, () => {
        console.log(`Server listening on port ${port}`);
    });
}

startServer().catch(error => {
    console.error('[Startup] Server initialization failed:', error);
    process.exit(1);
});

