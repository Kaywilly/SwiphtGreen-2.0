const assert = require('assert');

// Intercept require('../services/sheetsService')
const mockSheetsData = {
    pricing: {
        'JINKO_530W': { unit_price_ngn: '150000' },
        '5KVA': { unit_price_ngn: '500000' },
        '6KVA': { unit_price_ngn: '600000' },
        '12KVA': { unit_price_ngn: '1200000' },
        '5KWH': { unit_price_ngn: '1000000' },
        '15KWH': { unit_price_ngn: '2800000' }
    },
    variables: {
        'UTILITY_KWH_RATE': '200',
        'PEAK_SUN_HOURS': '4.5',
        'SYSTEM_EFFICIENCY': '0.82',
        'GRID_HOURS_DEFAULT': '6',
        'GENERATOR_RATE_PETROL_PER_KWH': '421'
    }
};

require.cache[require.resolve('../services/sheetsService')] = {
    id: require.resolve('../services/sheetsService'),
    filename: require.resolve('../services/sheetsService'),
    loaded: true,
    exports: {
        getSpreadsheetData: async () => mockSheetsData
    }
};

const { calculateSystemPackage } = require('../utils/solarSizingEngine');

async function runTests() {
    console.log('--- Starting Solar Sizing Engine Tests ---');

    try {
        const WATTAGE_500W = 500;

        // Test Case 1: Small Array (6 panels @ 500W)
        console.log('Test 1: Small System (6 Panels @ 500W)');
        const pkg1 = await calculateSystemPackage(6, WATTAGE_500W);
        assert.strictEqual(pkg1.hardwareCounts.inverter.model, '5KVA');
        assert.strictEqual(pkg1.hardwareCounts.battery.count_5kwh, 1);
        assert.strictEqual(pkg1.systemMetrics.pv_kWp, 3.00);
        console.log('✓ Test 1 Passed: Small system hardware matched correctly.');

        // Test Case 2: Medium Array (20 panels @ 500W)
        console.log('Test 2: Medium System (20 Panels @ 500W)');
        const pkg2 = await calculateSystemPackage(20, WATTAGE_500W);
        assert.strictEqual(pkg2.hardwareCounts.inverter.model, '6KVA');
        assert.strictEqual(pkg2.hardwareCounts.inverter.count, 2);
        assert.strictEqual(pkg2.hardwareCounts.battery.count_15kwh, 1);
        console.log('✓ Test 2 Passed: Medium system hardware matched correctly.');

        // Test Case 3: Large Array (50 panels @ 500W)
        console.log('Test 3: Large System (50 Panels @ 500W)');
        const pkg3 = await calculateSystemPackage(50, WATTAGE_500W);
        assert.strictEqual(pkg3.hardwareCounts.inverter.model, '12KVA');
        assert.strictEqual(pkg3.hardwareCounts.inverter.count, 3);
        assert.strictEqual(pkg3.hardwareCounts.battery.count_15kwh, 3);
        
        // Check CapEx calculations for 50 panels @ 500W
        // Price/Watt = 150000 / 530 = 283.018
        // Panels: 50 * 500 * 283.018 = 7,075,471.7
        // Inverter: 3 * 1,200,000 = 3,600,000
        // Battery: 3 * 2,800,000 = 8,400,000
        // Hardware Total: 19,075,471.7
        // Service Charge (20%): 3,815,094
        // Total: 22,890,566
        assert.strictEqual(Math.round(pkg3.financials.total_capex_ngn), 22890566);
        assert.strictEqual(pkg3.financials.estimated_payback_years, 1.86);
        console.log('✓ Test 3 Passed: Large system & financial CapEx matched correctly.');

        // Test Case 4: Panel Minimum Enforcement (Under 4 Panels)
        console.log('Test 4: Panel Count Below Minimum Requirement (< 4)');
        try {
            await calculateSystemPackage(3, WATTAGE_500W);
            assert.fail('Should have thrown an error for 3 panels.');
        } catch (err) {
            assert.strictEqual(err.message, 'Invalid panel count: Must provide at least 4 solar panels.');
            console.log('✓ Test 4 Passed: Less than 4 panels rejected as expected.');
        }

        // Test Case 5: Dynamic Baseline Configuration (No Hardcoding Verification)
        console.log('Test 5: Dynamic Baseline Panel Key and Wattage Configuration');
        // Inject dummy baseline panel pricing and configure dynamic baseline key
        mockSheetsData.pricing['JINKO_DUMMY'] = { unit_price_ngn: '100000' };
        mockSheetsData.variables['BASELINE_PANEL_KEY'] = 'JINKO_DUMMY';
        mockSheetsData.variables['BASELINE_PANEL_WATTAGE'] = '500';

        const pkg5 = await calculateSystemPackage(6, 500);
        // Price per watt should be 100000 / 500 = 200 NGN/Watt
        // Panels total cost = 6 * 500 * 200 = 600,000 NGN
        const expectedPanelsCost = 6 * 500 * 200;
        assert.strictEqual(pkg5.financials.hardware_total_ngn - 500000 - 1000000, expectedPanelsCost, 'Panels cost should dynamically scale using JINKO_DUMMY price-per-watt');
        console.log('✓ Test 5 Passed: Dynamic baseline config loaded and scaled perfectly.');

        // Clean up mock variables so subsequent runs or cached imports are clean
        delete mockSheetsData.pricing['JINKO_DUMMY'];
        delete mockSheetsData.variables['BASELINE_PANEL_KEY'];
        delete mockSheetsData.variables['BASELINE_PANEL_WATTAGE'];

        console.log('--- All Unit Tests Passed Successfully! ---');
    } catch (err) {
        console.error('✗ Test failed:', err);
        process.exit(1);
    }
}

runTests();
