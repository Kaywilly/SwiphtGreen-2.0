/**
 * @file sheetsService.js
 * @description Google Sheets service module for SwiphtGreen 2.0.
 * Authenticates using GCS credentials and fetches hardware pricing and economic variables.
 * Implements a 5-minute memory cache to prevent rate-limiting.
 */

const { google } = require('googleapis');
const fs = require('fs');

// High-fidelity fallback catalog in case Google Sheets API fails, is offline, or times out
const BACKUP_SHEET_DATA = {
    pricing: {
        'JINKO_530W': { Spec_Key: 'JINKO_530W', component_name: 'Jinko Solar Tiger Pro 530W', Unit_Cost_Naira: '135000', Warranty_Years: '12', Brand: 'Jinko Solar', Quantity: '150', Description: 'Jinko Solar Tiger Pro 530W Panel' },
        'CANADIAN_550W': { Spec_Key: 'CANADIAN_550W', component_name: 'Canadian Solar 550W', Unit_Cost_Naira: '145000', Warranty_Years: '12', Brand: 'Canadian Solar', Quantity: '80', Description: 'Canadian Solar Hiku6 550W Panel' },
        'GROWATT_530W': { Spec_Key: 'GROWATT_530W', component_name: 'Growatt 530W Premium Panel', Unit_Cost_Naira: '140000', Warranty_Years: '10', Brand: 'Growatt', Quantity: '100', Description: 'Growatt 530W Premium Panel' },
        '5KVA': { Spec_Key: '5KVA', component_name: 'Growatt 5KVA Hybrid Inverter', Unit_Cost_Naira: '750000', Warranty_Years: '5', Brand: 'Growatt', Quantity: '25', Description: 'Growatt SPF 5000ES 5KVA Inverter' },
        '10KVA': { Spec_Key: '10KVA', component_name: 'Growatt 10KVA Dual Phase Inverter', Unit_Cost_Naira: '1450000', Warranty_Years: '5', Brand: 'Growatt', Quantity: '10', Description: 'Growatt SPF 10000T 10KVA Inverter' },
        '15KVA': { Spec_Key: '15KVA', component_name: 'Growatt 15KVA Commercial Inverter', Unit_Cost_Naira: '2200000', Warranty_Years: '5', Brand: 'Growatt', Quantity: '5', Description: 'Growatt 15KVA Hybrid Inverter' },
        '6KVA': { Spec_Key: '6KVA', component_name: 'Canadian Solar 6KVA Smart Inverter', Unit_Cost_Naira: '850000', Warranty_Years: '5', Brand: 'Canadian Solar', Quantity: '12', Description: 'Canadian Solar 6KVA Inverter' },
        '12KVA': { Spec_Key: '12KVA', component_name: 'Canadian Solar 12KVA Hybrid Inverter', Unit_Cost_Naira: '1650000', Warranty_Years: '5', Brand: 'Canadian Solar', Quantity: '8', Description: 'Canadian Solar 12KVA Inverter' },
        '5KWH': { Spec_Key: '5KWH', component_name: 'SwiphtGreen Lithium 5kWh Module', Unit_Cost_Naira: '1100000', Warranty_Years: '10', Brand: 'SwiphtGreen', Quantity: '40', Description: 'Lithium Iron Phosphate 5kWh Battery' },
        '15KWH': { Spec_Key: '15KWH', component_name: 'SwiphtGreen Lithium 15kWh Module', Unit_Cost_Naira: '2900000', Warranty_Years: '10', Brand: 'SwiphtGreen', Quantity: '15', Description: 'Lithium Iron Phosphate 15kWh Battery' }
    },
    variables: {
        'BASELINE_PANEL_KEY': 'JINKO_530W',
        'BASELINE_PANEL_WATTAGE': '530',
        'PEAK_SUN_HOURS': '4.5',
        'SYSTEM_EFFICIENCY': '0.82',
        'UTILITY_KWH_RATE': '100',
        'GRID_HOURS_DEFAULT': '6',
        'GENERATOR_RATE_PETROL_PER_KWH': '421'
    },
    deals: [
        {
            deal_id: 'starter-5kva',
            deal_name: 'Starter Home Independence (5kVA)',
            panel_count: 8,
            panel_wattage: 530,
            inverter_size: '5KVA',
            battery_5kwh_count: 1,
            battery_15kwh_count: 0,
            deal_price_ngn: 4850000,
            details: 'Includes 8x 530W Tier-1 Panels, 5kVA Hybrid Inverter, 5kWh Lithium Storage, installation rack accessories, and surge protection. Ideal for 2-3 bedroom homes.',
            badge_text: 'Popular Choice',
            active: true
        },
        {
            deal_id: 'executive-10kva',
            deal_name: 'Executive Comfort (10kVA)',
            panel_count: 16,
            panel_wattage: 530,
            inverter_size: '10KVA',
            battery_5kwh_count: 0,
            battery_15kwh_count: 1,
            deal_price_ngn: 9800000,
            details: 'Includes 16x 530W Tier-1 Panels, 10kVA Dual Phase Inverter, 15kWh High-Capacity Storage, AC priority contactor, and full installation. Powers 1.5HP Inverter AC effortlessly.',
            badge_text: 'Best Value',
            active: true
        },
        {
            deal_id: 'commercial-15kva',
            deal_name: 'Commercial Max (15kVA)',
            panel_count: 24,
            panel_wattage: 550,
            inverter_size: '15KVA',
            battery_5kwh_count: 0,
            battery_15kwh_count: 2,
            deal_price_ngn: 16500000,
            details: 'Includes 24x 550W Premium Panels, 15kVA Commercial Inverter, 30kWh Industrial Lithium Storage, heavy-duty distribution switchgear, and full engineering installation.',
            badge_text: 'Maximum Power',
            active: true
        }
    ],
    AC_Classes: {
        '1HP': { Peak_Watts: 900, Steady_State_Watts: 540 },
        '1.5HP': { Peak_Watts: 1030, Steady_State_Watts: 618 },
        '2HP': { Peak_Watts: 1600, Steady_State_Watts: 960 },
        '3HP': { Peak_Watts: 2400, Steady_State_Watts: 1440 }
    },
    Appliance_Loads: {
        lights: 100,
        fridge: 150,
        freezer: 200,
        fans: 300,
        entertainment: 200,
        kitchen_electronics: 800,
        washing_machine: 500,
        water_pump: 750
    }
};

// Cache object to store formatted sheet data
let cache = {
    pricing: null,
    variables: null,
    timestamp: null
};

// Cache object for authorized users
let authorizedUsersCache = {
    users: null,
    timestamp: null
};

// Cache TTL: 5 minutes in milliseconds
const CACHE_TTL = 5 * 60 * 1000;

// Google Sheets client singleton
let sheetsClient = null;

/**
 * Initializes and returns the authenticated Google Sheets API client singleton.
 * @returns {object} Google Sheets API client instance.
 * @throws {Error} If credentials or configurations are missing.
 */
function getSheetsClient() {
    if (sheetsClient) {
        return sheetsClient;
    }

    const keyPath = process.env.GCS_KEY_PATH;
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    if (!spreadsheetId) {
        throw new Error('Google Sheets service configuration error: process.env.GOOGLE_SPREADSHEET_ID is not defined.');
    }

    try {
        let auth;
        if (keyPath && fs.existsSync(keyPath)) {
            auth = new google.auth.GoogleAuth({
                keyFile: keyPath,
                scopes: ['https://www.googleapis.com/auth/spreadsheets'],
            });
        } else {
            console.log('[SheetsService] Authenticating using Google Cloud Application Default Credentials (ADC)...');
            auth = new google.auth.GoogleAuth({
                scopes: ['https://www.googleapis.com/auth/spreadsheets'],
            });
        }

        // Set explicit 8-second timeout to prevent API requests from hanging indefinitely
        sheetsClient = google.sheets({ version: 'v4', auth, timeout: 8000 });
        return sheetsClient;
    } catch (error) {
        console.error('[SheetsService] Failed to initialize Google Sheets client:', error);
        throw error;
    }
}

/**
 * Formats raw 'Hardware_Pricing' rows into a structured dictionary indexed by 'Spec_Key'.
 * Expects the first row to be headers, one of which must be 'Spec_Key'.
 * @param {Array<Array>} rows - Raw rows from the spreadsheet tab.
 * @returns {object} Lookup dictionary where keys are 'Spec_Key' values.
 * @throws {Error} If 'Spec_Key' column is missing in the header.
 */
function formatPricing(rows) {
    if (!rows || rows.length < 2) {
        console.warn('[SheetsService] Hardware_Pricing sheet is empty or contains insufficient rows.');
        return {};
    }

    const headers = rows[0];
    const specKeyIndex = headers.indexOf('Spec_Key');

    if (specKeyIndex === -1) {
        throw new Error("Invalid spreadsheet schema: 'Spec_Key' column was not found in 'Hardware_Pricing' tab headers.");
    }

    const pricingDict = {};

    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;

        const rowObject = {};
        headers.forEach((header, colIndex) => {
            // Populate row keys, using empty string for missing row cells
            rowObject[header] = row[colIndex] !== undefined ? row[colIndex] : '';
        });

        const key = row[specKeyIndex];
        if (key) {
            pricingDict[key] = rowObject;
        } else {
            console.warn(`[SheetsService] Row ${i + 1} in 'Hardware_Pricing' has an empty 'Spec_Key' and will be ignored.`);
        }
    }

    return pricingDict;
}

/**
 * Formats raw 'Economic_Variables' rows into a clean key-value lookup dictionary.
 * Supports layouts with standard header rows like 'Key' / 'Value' by skipping them.
 * @param {Array<Array>} rows - Raw rows from the spreadsheet tab.
 * @returns {object} Clean key-value dictionary of variables.
 */
function formatVariables(rows) {
    if (!rows || rows.length === 0) {
        console.warn('[SheetsService] Economic_Variables sheet is empty.');
        return {};
    }

    const variablesDict = {};
    let startIndex = 0;

    // Detect if first row is a header row to skip it (e.g., cell 0 is 'key', 'variable', etc.)
    const firstColVal = String(rows[0][0] || '').toLowerCase().trim();
    const secondColVal = String(rows[0][1] || '').toLowerCase().trim();
    const headerKeywords = ['key', 'variable', 'parameter', 'name', 'setting', 'spec_key'];

    if (headerKeywords.includes(firstColVal) || secondColVal === 'value') {
        startIndex = 1;
    }

    for (let i = startIndex; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 2) continue;

        const key = String(row[0]).trim();
        const value = row[1];

        if (key) {
            variablesDict[key] = value !== undefined ? value : '';
        }
    }

    return variablesDict;
}

/**
 * Core business function to retrieve, format, and cache sheet data.
 * @param {boolean} forceRefresh - If true, bypasses the memory cache and fetches fresh data.
 * @returns {Promise<object>} Object containing both pricing and variables dictionaries.
 */
async function fetchAndCacheData(forceRefresh = false) {
    const now = Date.now();

    if (!forceRefresh && cache.pricing && cache.variables && cache.timestamp && (now - cache.timestamp < CACHE_TTL)) {
        return {
            pricing: cache.pricing,
            variables: cache.variables,
            fromCache: true
        };
    }

    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

        console.log('[SheetsService] Fetching fresh data from Google Sheets...');
        const [pricingResponse, variablesResponse] = await Promise.all([
            sheets.spreadsheets.values.get({
                spreadsheetId,
                range: 'Hardware_Pricing!A:Z',
            }),
            sheets.spreadsheets.values.get({
                spreadsheetId,
                range: 'Economic_Variables!A:Z',
            })
        ]);

        const pricingRows = pricingResponse.data.values || [];
        const variablesRows = variablesResponse.data.values || [];

        const formattedPricing = formatPricing(pricingRows);
        const formattedVariables = formatVariables(variablesRows);

        // Update local memory cache
        cache.pricing = formattedPricing;
        cache.variables = formattedVariables;
        cache.timestamp = now;

        return {
            pricing: formattedPricing,
            variables: formattedVariables,
            fromCache: false
        };
    } catch (error) {
        console.error('[SheetsService] Failed to retrieve data from Google Sheets:', error);

        // Graceful fallback to stale cache if available
        if (cache.pricing && cache.variables) {
            console.warn('[SheetsService] Returning stale cached data due to API failure.');
            return {
                pricing: cache.pricing,
                variables: cache.variables,
                fromCache: true,
                stale: true,
                error: error.message
            };
        }

        // Comprehensive backup local catalog fallback to prevent blocking the entire application
        console.warn('[SheetsService] No cache available. Returning comprehensive backup static sheet data.');
        return {
            pricing: BACKUP_SHEET_DATA.pricing,
            variables: BACKUP_SHEET_DATA.variables,
            fromCache: false,
            fallback: true
        };
    }
}

/**
 * Fetches the Hardware Pricing dictionary.
 * @param {boolean} forceRefresh - If true, bypasses the cache.
 * @returns {Promise<object>} pricing dictionary.
 */
async function getHardwarePricing(forceRefresh = false) {
    const data = await fetchAndCacheData(forceRefresh);
    return data.pricing;
}

/**
 * Fetches the Economic Variables dictionary.
 * @param {boolean} forceRefresh - If true, bypasses the cache.
 * @returns {Promise<object>} variables dictionary.
 */
async function getEconomicVariables(forceRefresh = false) {
    const data = await fetchAndCacheData(forceRefresh);
    return data.variables;
}

/**
 * Returns both pricing and variables in a single call.
 * @param {boolean} forceRefresh - If true, bypasses the cache.
 * @returns {Promise<object>} Object with pricing and variables.
 */
async function getSheetsData(forceRefresh = false) {
    const data = await fetchAndCacheData(forceRefresh);
    return {
        pricing: data.pricing,
        variables: data.variables
    };
}

/**
 * Clears the memory cache, forcing the next call to fetch fresh data.
 */
function clearCache() {
    cache.pricing = null;
    cache.variables = null;
    cache.timestamp = null;
    authorizedUsersCache.users = null;
    authorizedUsersCache.timestamp = null;
    dealsCache.data = null;
    dealsCache.timestamp = null;
    console.log('[SheetsService] Google Sheets cache cleared.');
}

/**
 * Formats raw 'Authorized_Users' rows into a dictionary indexed by lowercase Email.
 * @param {Array<Array>} rows - Raw rows from the spreadsheet.
 * @returns {object} Lookup dictionary of authorized users.
 */
function formatAuthorizedUsers(rows) {
    if (!rows || rows.length < 2) {
        console.warn('[SheetsService] Authorized_Users sheet is empty or contains insufficient rows.');
        return {};
    }

    const headers = rows[0].map(h => String(h).trim().toLowerCase());
    const emailIdx = headers.indexOf('email');
    const firstNameIdx = headers.findIndex(h => h === 'first_name' || h === 'first name');
    const lastNameIdx = headers.findIndex(h => h === 'last_name' || h === 'last name');
    const roleIdx = headers.indexOf('role');
    const activeIdx = headers.indexOf('active');

    if (emailIdx === -1) {
        console.error("[SheetsService] 'Email' column is missing in Authorized_Users tab headers.");
        return {};
    }

    const usersDict = {};

    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;

        const email = String(row[emailIdx] || '').toLowerCase().trim();
        if (!email) continue;

        usersDict[email] = {
            email,
            firstName: firstNameIdx !== -1 && firstNameIdx < row.length && row[firstNameIdx] !== undefined ? String(row[firstNameIdx]).trim() : '',
            lastName: lastNameIdx !== -1 && lastNameIdx < row.length && row[lastNameIdx] !== undefined ? String(row[lastNameIdx]).trim() : '',
            role: roleIdx !== -1 && roleIdx < row.length && row[roleIdx] !== undefined ? String(row[roleIdx]).trim().toUpperCase() : 'CUSTOMER',
            active: activeIdx !== -1 && activeIdx < row.length && row[activeIdx] !== undefined ? String(row[activeIdx]).trim().toUpperCase() === 'TRUE' : false
        };
    }

    return usersDict;
}

/**
 * Retrieves and formats the list of authorized staff members.
 * Implements a 5-minute memory cache.
 * @param {boolean} forceRefresh - If true, bypasses the cache.
 * @returns {Promise<object>} Map of user objects indexed by email.
 */
async function getAuthorizedUsers(forceRefresh = false) {
    const now = Date.now();

    if (!forceRefresh && authorizedUsersCache.users && authorizedUsersCache.timestamp && (now - authorizedUsersCache.timestamp < CACHE_TTL)) {
        return authorizedUsersCache.users;
    }

    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

        console.log('[SheetsService] Fetching Authorized_Users from Google Sheets...');
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Authorized_Users!A:Z',
        });

        const rows = response.data.values || [];
        const formattedUsers = formatAuthorizedUsers(rows);

        authorizedUsersCache.users = formattedUsers;
        authorizedUsersCache.timestamp = now;

        return formattedUsers;
    } catch (error) {
        console.error('[SheetsService] Failed to retrieve Authorized_Users from Google Sheets:', error);
        if (authorizedUsersCache.users) {
            console.warn('[SheetsService] Returning stale cached authorized users due to API failure.');
            return authorizedUsersCache.users;
        }
        // Local admin fallback for testing and failsafe operations
        console.warn('[SheetsService] Returning local failsafe administrator account lookup.');
        return {
            'olakunlewilliams@gmail.com': {
                email: 'olakunlewilliams@gmail.com',
                firstName: 'Olaunle',
                lastName: 'Williams',
                role: 'ADMIN',
                active: true
            }
        };
    }
}

let acClassesCache = { data: null, timestamp: null };
let applianceLoadsCache = { data: null, timestamp: null };
let dealsCache = { data: null, timestamp: null };

function formatACClasses(rows) {
    if (!rows || rows.length < 2) return BACKUP_SHEET_DATA.AC_Classes;
    const headers = rows[0].map(h => String(h).trim().toLowerCase());
    const classIdx = headers.indexOf('class');
    const peakIdx = headers.findIndex(h => h.includes('peak'));
    const steadyIdx = headers.findIndex(h => h.includes('steady'));

    if (classIdx === -1 || peakIdx === -1 || steadyIdx === -1) {
        return BACKUP_SHEET_DATA.AC_Classes;
    }

    const classesDict = {};
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const className = String(row[classIdx] || '').trim();
        if (!className) continue;
        classesDict[className] = {
            Peak_Watts: parseFloat(row[peakIdx]) || 0,
            Steady_State_Watts: parseFloat(row[steadyIdx]) || 0
        };
    }
    return classesDict;
}

function formatApplianceLoads(rows) {
    if (!rows || rows.length < 2) return BACKUP_SHEET_DATA.Appliance_Loads;
    const loadsDict = {};
    let startIndex = 0;
    const firstColVal = String(rows[0][0] || '').toLowerCase().trim();
    if (firstColVal === 'appliance' || firstColVal === 'key') {
        startIndex = 1;
    }
    for (let i = startIndex; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 2) continue;
        const key = String(row[0]).trim();
        const value = parseFloat(row[1]);
        if (key && !isNaN(value)) {
            loadsDict[key] = value;
        }
    }
    return Object.keys(loadsDict).length > 0 ? loadsDict : BACKUP_SHEET_DATA.Appliance_Loads;
}

async function getACClasses(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && acClassesCache.data && (now - acClassesCache.timestamp < CACHE_TTL)) {
        return acClassesCache.data;
    }
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        console.log('[SheetsService] Fetching AC_Classes from Google Sheets...');
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'AC_Classes!A:Z',
        });
        const rows = response.data.values || [];
        const formatted = formatACClasses(rows);
        acClassesCache.data = formatted;
        acClassesCache.timestamp = now;
        return formatted;
    } catch (error) {
        console.error('[SheetsService] Failed to retrieve AC_Classes from Google Sheets:', error);
        if (acClassesCache.data) {
            console.warn('[SheetsService] Returning stale cached AC_Classes due to API failure.');
            return acClassesCache.data;
        }
        console.warn('[SheetsService] Returning comprehensive backup static AC_Classes.');
        return BACKUP_SHEET_DATA.AC_Classes;
    }
}

async function getApplianceLoads(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && applianceLoadsCache.data && (now - applianceLoadsCache.timestamp < CACHE_TTL)) {
        return applianceLoadsCache.data;
    }
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        console.log('[SheetsService] Fetching Appliance_Loads from Google Sheets...');
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Appliance_Loads!A:Z',
        });
        const rows = response.data.values || [];
        const formatted = formatApplianceLoads(rows);
        applianceLoadsCache.data = formatted;
        applianceLoadsCache.timestamp = now;
        return formatted;
    } catch (error) {
        console.error('[SheetsService] Failed to retrieve Appliance_Loads from Google Sheets:', error);
        if (applianceLoadsCache.data) {
            console.warn('[SheetsService] Returning stale cached Appliance_Loads due to API failure.');
            return applianceLoadsCache.data;
        }
        console.warn('[SheetsService] Returning comprehensive backup static Appliance_Loads.');
        return BACKUP_SHEET_DATA.Appliance_Loads;
    }
}

/**
 * Formats raw 'Deals' sheet rows into JSON array.
 * Supports flexible column naming conventions.
 */
function formatDeals(rows) {
    if (!rows || rows.length < 2) return BACKUP_SHEET_DATA.deals;
    const rawHeaders = rows[0].map(h => String(h || '').trim());
    const cleanHeaders = rawHeaders.map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    
    // Find column index helper
    const findIndex = (patterns) => {
        return cleanHeaders.findIndex(h => patterns.some(p => h.includes(p)));
    };

    const idIdx = findIndex(['dealid', 'id']);
    const nameIdx = findIndex(['nameofdeal', 'dealname', 'name', 'title']);
    const panelCountIdx = findIndex(['numberofsolarpanel', 'panelcount', 'solarpanel', 'panels', 'panelqty']);
    const panelWattageIdx = findIndex(['panelwattage', 'wattage', 'watts']);
    const inverterSizeIdx = findIndex(['invertersize', 'inverter', 'kva']);
    const bat5Idx = findIndex(['battery5kwhcount', 'battery5kwh', 'bat5kwh', 'bat5', '5kwh']);
    const bat15Idx = findIndex(['battery15kwhcount', 'battery15kwh', 'bat15kwh', 'bat15', '15kwh']);
    const priceIdx = findIndex(['dealpricengn', 'dealprice', 'price', 'naira', 'cost']);
    const detailsIdx = findIndex(['details', 'detail', 'description', 'notes']);
    const badgeIdx = findIndex(['badgetext', 'badge', 'tag', 'ribbon']);
    const activeIdx = findIndex(['active', 'status', 'enabled']);

    const deals = [];
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;

        const rawName = nameIdx !== -1 && row[nameIdx] !== undefined ? String(row[nameIdx]).trim() : '';
        if (!rawName) continue;

        const dealId = idIdx !== -1 && row[idIdx] ? String(row[idIdx]).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-') : `deal-${i}`;
        const panelCount = panelCountIdx !== -1 && row[panelCountIdx] !== undefined ? parseInt(String(row[panelCountIdx]).replace(/[^0-9]/g, ''), 10) || 0 : 0;
        const panelWattage = panelWattageIdx !== -1 && row[panelWattageIdx] ? parseInt(String(row[panelWattageIdx]).replace(/[^0-9]/g, ''), 10) || 530 : 530;
        const inverterSize = inverterSizeIdx !== -1 && row[inverterSizeIdx] ? String(row[inverterSizeIdx]).trim().toUpperCase() : '5KVA';
        const battery5kwhCount = bat5Idx !== -1 && row[bat5Idx] !== undefined ? parseInt(String(row[bat5Idx]).replace(/[^0-9]/g, ''), 10) || 0 : 0;
        const battery15kwhCount = bat15Idx !== -1 && row[bat15Idx] !== undefined ? parseInt(String(row[bat15Idx]).replace(/[^0-9]/g, ''), 10) || 0 : 0;
        const dealPriceNgn = priceIdx !== -1 && row[priceIdx] !== undefined ? parseFloat(String(row[priceIdx]).replace(/[^0-9.]/g, '')) || 0 : 0;
        const details = detailsIdx !== -1 && row[detailsIdx] !== undefined ? String(row[detailsIdx]).trim() : '';
        const badgeText = badgeIdx !== -1 && row[badgeIdx] !== undefined ? String(row[badgeIdx]).trim() : '';
        const activeRaw = activeIdx !== -1 && row[activeIdx] !== undefined ? String(row[activeIdx]).trim().toUpperCase() : 'TRUE';
        const active = activeRaw === '' || activeRaw === 'TRUE' || activeRaw === '1' || activeRaw === 'YES';

        if (active && panelCount > 0 && dealPriceNgn > 0) {
            deals.push({
                deal_id: dealId,
                deal_name: rawName,
                panel_count: panelCount,
                panel_wattage: panelWattage,
                inverter_size: inverterSize,
                battery_5kwh_count: battery5kwhCount,
                battery_15kwh_count: battery15kwhCount,
                deal_price_ngn: dealPriceNgn,
                details: details,
                badge_text: badgeText,
                active: true
            });
        }
    }
    return deals.length > 0 ? deals : BACKUP_SHEET_DATA.deals;
}

/**
 * Retrieves promotional deals from the Deals sheet tab with caching and fallback.
 * @param {boolean} forceRefresh - If true, bypasses the cache.
 * @returns {Promise<Array<object>>} List of active deal bundles.
 */
async function getDeals(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && dealsCache.data && (now - dealsCache.timestamp < CACHE_TTL)) {
        return dealsCache.data;
    }
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        console.log('[SheetsService] Fetching Deals from Google Sheets...');
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Deals!A:Z',
        });
        const rows = response.data.values || [];
        const formatted = formatDeals(rows);
        dealsCache.data = formatted;
        dealsCache.timestamp = now;
        return formatted;
    } catch (error) {
        console.error('[SheetsService] Failed to retrieve Deals from Google Sheets:', error.message);
        if (dealsCache.data) {
            console.warn('[SheetsService] Returning stale cached Deals due to API failure.');
            return dealsCache.data;
        }
        console.warn('[SheetsService] Returning comprehensive backup static Deals.');
        return BACKUP_SHEET_DATA.deals;
    }
}

/**
 * Formats rows from Registration tab into JSON.
 */
function formatRegistrations(rows) {
    if (!rows || rows.length < 2) return [];
    const headers = rows[0].map(h => String(h).trim());
    const registrations = [];
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const obj = {};
        headers.forEach((header, colIdx) => {
            obj[header] = row[colIdx] !== undefined ? String(row[colIdx]).trim() : '';
        });
        registrations.push(obj);
    }
    return registrations;
}

/**
 * Formats rows from Investment_Portal tab into JSON.
 */
function formatInvestmentPortals(rows) {
    if (!rows || rows.length < 2) return [];
    const headers = rows[0].map(h => String(h).trim());
    const portals = [];
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const obj = {};
        headers.forEach((header, colIdx) => {
            obj[header] = row[colIdx] !== undefined ? String(row[colIdx]).trim() : '';
        });
        portals.push(obj);
    }
    return portals;
}

/**
 * Formats rows from Investment_Brkdwn tab into JSON.
 */
function formatInvestmentBreakdowns(rows) {
    if (!rows || rows.length < 2) return [];
    const headers = rows[0].map(h => String(h).trim());
    const breakDowns = [];
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const obj = {};
        headers.forEach((header, colIdx) => {
            obj[header] = row[colIdx] !== undefined ? String(row[colIdx]).trim() : '';
        });
        breakDowns.push(obj);
    }
    return breakDowns;
}

/**
 * Formats rows from Payout tab into JSON.
 */
function formatPayouts(rows) {
    if (!rows || rows.length < 2) return [];
    const headers = rows[0].map(h => String(h).trim());
    const payouts = [];
    for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const obj = {};
        headers.forEach((header, colIdx) => {
            obj[header] = row[colIdx] !== undefined ? String(row[colIdx]).trim() : '';
        });
        payouts.push(obj);
    }
    return payouts;
}

// Global cached variables for investor related data with standard TTL (similar to CACHE_TTL)
let investorCache = {
    registrations: null,
    portals: null,
    breakdowns: null,
    payouts: null,
    timestamp: null
};

async function fetchInvestorData(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && investorCache.timestamp && (now - investorCache.timestamp < CACHE_TTL)) {
        return investorCache;
    }
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        console.log('[SheetsService] Fetching investor tabs from Google Sheets...');
        
        // Fetch all 4 sheets in parallel, handle failures gracefully
        const [regRes, portRes, bkdwnRes, payRes] = await Promise.all([
            sheets.spreadsheets.values.get({ spreadsheetId, range: 'Registration!A:Z' }).catch(() => ({ data: {} })),
            sheets.spreadsheets.values.get({ spreadsheetId, range: 'Investment_Portal!A:Z' }).catch(() => ({ data: {} })),
            sheets.spreadsheets.values.get({ spreadsheetId, range: 'Investment_Brkdwn!A:Z' }).catch(() => ({ data: {} })),
            sheets.spreadsheets.values.get({ spreadsheetId, range: 'Payout!A:Z' }).catch(() => ({ data: {} }))
        ]);

        investorCache.registrations = formatRegistrations(regRes.data.values);
        investorCache.portals = formatInvestmentPortals(portRes.data.values);
        investorCache.breakdowns = formatInvestmentBreakdowns(bkdwnRes.data.values);
        investorCache.payouts = formatPayouts(payRes.data.values);
        investorCache.timestamp = now;

        return investorCache;
    } catch (error) {
        console.error('[SheetsService] Failed to fetch investor data from Google Sheets:', error);
        // Return empty or cached values on error
        return {
            registrations: investorCache.registrations || [],
            portals: investorCache.portals || [],
            breakdowns: investorCache.breakdowns || [],
            payouts: investorCache.payouts || [],
            timestamp: investorCache.timestamp
        };
    }
}

async function getRegistrations(forceRefresh = false) {
    const data = await fetchInvestorData(forceRefresh);
    return data.registrations;
}

async function getInvestmentPortals(forceRefresh = false) {
    const data = await fetchInvestorData(forceRefresh);
    return data.portals;
}

async function getInvestmentBreakdowns(forceRefresh = false) {
    const data = await fetchInvestorData(forceRefresh);
    return data.breakdowns;
}

async function getPayouts(forceRefresh = false) {
    const data = await fetchInvestorData(forceRefresh);
    return data.payouts;
}

/**
 * Appends a row to the Registration sheet.
 */
async function addRegistration(registrationData) {
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        
        const timestamp = new Date().toISOString();
        const values = [[
            timestamp,
            registrationData.Inv_ID,
            registrationData.Full_Name,
            registrationData.Email,
            registrationData.Pledge,
            registrationData.Bank,
            registrationData.Account_Number,
            registrationData.Status || 'Pending Verification'
        ]];

        await sheets.spreadsheets.values.append({
            spreadsheetId,
            range: 'Registration!A:H',
            valueInputOption: 'USER_ENTERED',
            requestBody: { values }
        });
        
        // Invalidate cache
        investorCache.timestamp = null;
        console.log('[SheetsService] Added new registration row to sheet for:', registrationData.Email);
        return true;
    } catch (err) {
        console.error('[SheetsService] Failed to add registration row:', err);
        throw err;
    }
}

/**
 * Appends a row to the Payout sheet.
 */
async function addPayout(payoutData) {
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        
        const dateStr = payoutData.Date || new Date().toISOString().split('T')[0];
        const values = [[
            dateStr,
            payoutData.Inv_ID,
            payoutData.Fullname,
            payoutData.Amount
        ]];

        await sheets.spreadsheets.values.append({
            spreadsheetId,
            range: 'Payout!A:D',
            valueInputOption: 'USER_ENTERED',
            requestBody: { values }
        });
        
        // Invalidate cache
        investorCache.timestamp = null;
        console.log('[SheetsService] Added new payout row to sheet for:', payoutData.Inv_ID);
        return true;
    } catch (err) {
        console.error('[SheetsService] Failed to add payout row:', err);
        throw err;
    }
}

/**
 * Updates a registration's status in the Registration sheet.
 */
async function updateRegistrationStatus(emailOrId, status) {
    try {
        const sheets = getSheetsClient();
        const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
        
        // Fetch raw registration rows to locate correct row index
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Registration!A:Z'
        });
        const rows = response.data.values || [];
        if (rows.length < 2) throw new Error('No registration data found.');

        const headers = rows[0].map(h => String(h).trim().toLowerCase());
        const emailIdx = headers.indexOf('email');
        const invIdIdx = headers.indexOf('inv_id');
        const statusIdx = headers.indexOf('status');

        if (emailIdx === -1 || invIdIdx === -1 || statusIdx === -1) {
            throw new Error('Registration sheet does not contain expected columns (Email, Inv_ID, Status).');
        }

        let rowIndex = -1;
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const emailVal = String(row[emailIdx] || '').toLowerCase().trim();
            const invIdVal = String(row[invIdIdx] || '').toLowerCase().trim();
            const queryVal = String(emailOrId).toLowerCase().trim();
            
            if (emailVal === queryVal || invIdVal === queryVal) {
                rowIndex = i + 1; // 1-based index and account for spreadsheet index
                break;
            }
        }

        if (rowIndex === -1) {
            throw new Error(`Registration record matching "${emailOrId}" was not found.`);
        }

        // Write status to target cell
        const colLetter = String.fromCharCode(65 + statusIdx);
        const cellRange = `Registration!${colLetter}${rowIndex}`;

        await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: cellRange,
            valueInputOption: 'USER_ENTERED',
            requestBody: {
                values: [[status]]
            }
        });

        // Invalidate cache
        investorCache.timestamp = null;
        console.log(`[SheetsService] Successfully updated Registration row ${rowIndex} status to:`, status);
        return true;
    } catch (err) {
        console.error('[SheetsService] Failed to update registration status:', err);
        throw err;
    }
}

module.exports = {
    getHardwarePricing,
    getEconomicVariables,
    getSheetsData,
    getSpreadsheetData: getSheetsData, // Alias for solarSizingEngine utility
    getAuthorizedUsers,
    getACClasses,
    getApplianceLoads,
    clearCache,
    getRegistrations,
    getInvestmentPortals,
    getInvestmentBreakdowns,
    getPayouts,
    addRegistration,
    addPayout,
    updateRegistrationStatus,
    getDeals,
    formatDeals
};
