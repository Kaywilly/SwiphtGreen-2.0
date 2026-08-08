const assert = require('assert');
const path = require('path');
const fs = require('fs');

// Create tests directory if it doesn't exist
const testsDir = __dirname;
if (!fs.existsSync(testsDir)) {
    fs.mkdirSync(testsDir, { recursive: true });
}

// We will mock GCS_KEY_PATH and GOOGLE_SPREADSHEET_ID
process.env.GCS_KEY_PATH = path.join(testsDir, 'mock-key.json');
process.env.GOOGLE_SPREADSHEET_ID = 'mock-spreadsheet-id';

// Create a dummy mock-key.json file so fs.existsSync passes
fs.writeFileSync(process.env.GCS_KEY_PATH, '{}');

// Mock data values
const mockValues = {
    pricing: [
        ['Spec_Key', 'component_name', 'unit_price_ngn'],
        ['key_1', 'Inverter 5kW', '500000'],
        ['key_2', 'Solar Panel 500W', '120000']
    ],
    variables: [
        ['Key', 'Value'],
        ['tax_rate', '0.075'],
        ['subsidy', '200000']
    ],
    authorized_users: [
        ['Email', 'First Name', 'Last_Name', 'Role', 'Active'],
        ['teststaff@swiphtgreen.com', 'Olaunle', 'Williams', 'Admin', 'TRUE'],
        ['another@swiphtgreen.com', 'Jane', 'Doe', 'Customer', 'FALSE']
    ]
};

// Let's create a mock structure for googleapis
const mockSheets = {
    spreadsheets: {
        values: {
            get: async ({ range }) => {
                if (range.startsWith('Hardware_Pricing')) {
                    return { data: { values: mockValues.pricing } };
                } else if (range.startsWith('Economic_Variables')) {
                    return { data: { values: mockValues.variables } };
                } else if (range.startsWith('Authorized_Users')) {
                    return { data: { values: mockValues.authorized_users } };
                }
                throw new Error('Unexpected range: ' + range);
            }
        }
    }
};

const mockGoogleapis = {
    google: {
        auth: {
            GoogleAuth: class {
                constructor(config) {
                    this.config = config;
                }
            }
        },
        sheets: () => mockSheets
    }
};

// Intercept require('googleapis') using Node.js module cache wrapper
require.cache[require.resolve('googleapis')] = {
    id: require.resolve('googleapis'),
    filename: require.resolve('googleapis'),
    loaded: true,
    exports: mockGoogleapis
};

// Now import the service!
const sheetsService = require('../services/sheetsService');

async function runTests() {
    console.log('--- Starting SheetsService Unit Tests ---');

    try {
        // Test 1: Retrieve sheets data (should fetch fresh data)
        console.log('Test 1: Retrieving data (first fetch)...');
        const data1 = await sheetsService.getSheetsData();
        
        assert.ok(data1.pricing, 'Pricing should be populated');
        assert.ok(data1.variables, 'Variables should be populated');
        
        assert.strictEqual(data1.pricing['key_1'].component_name, 'Inverter 5kW');
        assert.strictEqual(data1.pricing['key_1'].unit_price_ngn, '500000');
        assert.strictEqual(data1.pricing['key_2'].component_name, 'Solar Panel 500W');
        
        assert.strictEqual(data1.variables['tax_rate'], '0.075');
        assert.strictEqual(data1.variables['subsidy'], '200000');
        console.log('✓ Test 1 Passed: Fetch and format successful.');

        // Test 2: Verify Caching
        console.log('Test 2: Verifying cache on subsequent fetch...');
        // Change mock values to see if they are ignored (cache used)
        mockValues.pricing[1][1] = 'Inverter 5kW - CHANGED';
        
        const data2 = await sheetsService.getSheetsData();
        assert.strictEqual(data2.pricing['key_1'].component_name, 'Inverter 5kW', 'Should return cached value');
        console.log('✓ Test 2 Passed: Cache returned successfully.');

        // Test 3: Force Refresh
        console.log('Test 3: Verifying forceRefresh bypasses cache...');
        const data3 = await sheetsService.getSheetsData(true);
        assert.strictEqual(data3.pricing['key_1'].component_name, 'Inverter 5kW - CHANGED', 'Should return fresh value on forceRefresh');
        console.log('✓ Test 3 Passed: Cache bypassed successfully on forceRefresh.');

        // Test 4: Clear Cache
        console.log('Test 4: Verifying clearCache...');
        mockValues.pricing[1][1] = 'Inverter 5kW - FRESH';
        sheetsService.clearCache();
        const data4 = await sheetsService.getSheetsData();
        assert.strictEqual(data4.pricing['key_1'].component_name, 'Inverter 5kW - FRESH', 'Should fetch fresh value after clearCache');
        console.log('✓ Test 4 Passed: clearCache cleared the cache successfully.');

        // Test 5: Fetching authorized users (live mock)
        console.log('Test 5: Retrieving authorized users...');
        const users = await sheetsService.getAuthorizedUsers();
        assert.ok(users['teststaff@swiphtgreen.com'], 'Authorized user should exist');
        assert.strictEqual(users['teststaff@swiphtgreen.com'].firstName, 'Olaunle');
        assert.strictEqual(users['teststaff@swiphtgreen.com'].role, 'ADMIN');
        assert.strictEqual(users['teststaff@swiphtgreen.com'].active, true);
        console.log('✓ Test 5 Passed: Authorized users parsed and fetched correctly from sheet with space/underscore headers.');

        // Test 6: Fallback admin lookup on error
        console.log('Test 6: Retrieving fallback authorized users on error...');
        // Force an error in mock values to simulate api failure
        const originalGet = mockSheets.spreadsheets.values.get;
        mockSheets.spreadsheets.values.get = async () => {
            throw new Error('API Timeout Simulator');
        };
        sheetsService.clearCache();
        
        const fallbackUsers = await sheetsService.getAuthorizedUsers();
        assert.ok(fallbackUsers['olakunlewilliams@gmail.com'], 'Failsafe admin should exist');
        assert.strictEqual(fallbackUsers['olakunlewilliams@gmail.com'].firstName, 'Olaunle');
        assert.strictEqual(fallbackUsers['olakunlewilliams@gmail.com'].role, 'ADMIN');
        assert.strictEqual(fallbackUsers['olakunlewilliams@gmail.com'].active, true);
        
        // Restore original mock get function
        mockSheets.spreadsheets.values.get = originalGet;
        console.log('✓ Test 6 Passed: Failsafe admin retrieved successfully on Google Sheets API error.');

        console.log('\n--- All Unit Tests Passed Successfully! ---');
    } catch (err) {
        console.error('✗ Test failed:', err);
        process.exit(1);
    } finally {
        // Cleanup mock file
        if (fs.existsSync(process.env.GCS_KEY_PATH)) {
            fs.unlinkSync(process.env.GCS_KEY_PATH);
        }
    }
}

runTests();
