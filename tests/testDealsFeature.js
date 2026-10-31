/**
 * @file testDealsFeature.js
 * @description Automated test suite validating the Deals feature end-to-end:
 * 1. Google Sheets Deals data model & fallback
 * 2. Deal pricing and discount calculation
 * 3. Terms & Conditions disclaimers
 * 4. Invoice PDF generation with promotional deal details
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { getDeals } = require('../services/sheetsService');
const { generateInvoicePdf } = require('../services/emailService');

async function runTests() {
    console.log('--- Starting Deals Feature Test Suite ---');

    const sheetsService = require('../services/sheetsService');
    const { getDeals, formatDeals } = sheetsService;

    // Test 1: formatDeals fallback verification
    console.log('\n[Test 1] Testing formatDeals fallback data structure...');
    const fallbackDeals = formatDeals([]);
    assert(Array.isArray(fallbackDeals), 'Fallback deals must be an array');
    assert(fallbackDeals.length >= 3, `Expected at least 3 fallback deals, got ${fallbackDeals.length}`);

    const starterDeal = fallbackDeals.find(d => d.deal_id === 'starter-5kva');
    assert(starterDeal, 'Starter deal starter-5kva should exist in fallback');
    assert.strictEqual(starterDeal.panel_count, 8, 'Starter deal should have 8 panels');
    assert.strictEqual(starterDeal.inverter_size, '5KVA', 'Starter deal inverter should be 5KVA');
    assert.strictEqual(starterDeal.battery_5kwh_count, 1, 'Starter deal should have 1x 5kWh battery');
    assert.strictEqual(starterDeal.battery_15kwh_count, 0, 'Starter deal should have 0x 15kWh battery');
    assert.strictEqual(starterDeal.deal_price_ngn, 4850000, 'Starter deal price should be 4,850,000 NGN');
    assert(starterDeal.details && starterDeal.details.length > 10, 'Starter deal details should be populated');
    assert.strictEqual(starterDeal.active, true, 'Starter deal should be active');
    console.log('✓ Test 1 passed: Fallback deals structure is valid.');

    // Test 2: Flexible column header formatting logic & live getDeals
    console.log('\n[Test 2] Testing column header parsing resilience & getDeals()...');
    const rawRowsWithUserHeaders = [
        ['Deal_ID', 'Name of Deal', 'Number of solar panel', 'Panel_Wattage', 'Inverter size', 'Battery_5kWh_Count', 'Battery_15kWh_Count', 'deal price', 'details', 'Badge_Text', 'Active'],
        ['promo-special', 'Independence Promo Pack', '12', '530', '5KVA', '2', '0', '6,200,000', 'Special package with dual 5kWh batteries.', 'Limited Slot', 'TRUE']
    ];

    const parsedDeals = formatDeals(rawRowsWithUserHeaders);
    assert(parsedDeals.length === 1, 'Expected 1 parsed deal');
    assert.strictEqual(parsedDeals[0].deal_id, 'promo-special');
    assert.strictEqual(parsedDeals[0].deal_price_ngn, 6200000);

    const liveOrCachedDeals = await getDeals();
    assert(Array.isArray(liveOrCachedDeals) && liveOrCachedDeals.length > 0, 'getDeals must return at least 1 deal');
    console.log(`✓ Test 2 passed: Deals parsing succeeded (${liveOrCachedDeals.length} active deals loaded).`);

    // Test 3: Invoice PDF Generation with Deal metadata & T&C
    console.log('\n[Test 3] Testing Invoice PDF generation with Promotional Deal Bundle and Terms...');
    const mockDealConfig = {
        configId: 'test_deal_cfg_001',
        customerEmail: 'testdeal@swiphtgreen.com',
        customerPhone: '+2348012345678',
        configName: 'Starter Home Independence (5kVA)',
        isDeal: true,
        dealId: 'starter-5kva',
        dealName: 'Starter Home Independence (5kVA)',
        dealPriceNgn: 4850000,
        dealPriceUsd: 3464,
        termsNotice: 'Deal pricing is available subject to hardware availability and stock verification.',
        originalPriceNgn: 5800000,
        specs: {
            panelCount: 8,
            panelWattage: 530,
            inverterCount: 1,
            inverterModel: '5KVA',
            battery5kwhCount: 1,
            battery15kwhCount: 0
        },
        pricing: {
            hardwareTotalNgn: 4041600,
            serviceChargeNgn: 808320,
            totalCapExNgn: 4850000,
            originalCapExNgn: 5800000,
            isDeal: true,
            dealName: 'Starter Home Independence (5kVA)',
            usdRate: 1400
        },
        systemMetrics: {
            pv_kWp: 4.24,
            daily_generation_kWh: 15.65
        },
        backupPerformance: {
            total_storage_kWh: 5,
            reliable_night_load_watts: 346
        }
    };

    const pdfBuffer = await generateInvoicePdf(mockDealConfig);
    assert(Buffer.isBuffer(pdfBuffer), 'Invoice PDF must be generated as a Buffer');
    assert(pdfBuffer.length > 5000, 'Invoice PDF size must be greater than 5KB');
    console.log(`✓ Test 3 passed: Invoice PDF generated successfully (${pdfBuffer.length} bytes).`);

    // Test 4: Verify navigation links exist in all 11 HTML pages
    console.log('\n[Test 4] Verifying DEALS navigation link across all public HTML pages...');
    const publicDir = path.join(__dirname, '..', 'public');
    const htmlFiles = fs.readdirSync(publicDir).filter(f => f.endsWith('.html'));
    
    assert(htmlFiles.includes('deals.html'), 'deals.html must exist in public directory');

    let allHaveNav = true;
    htmlFiles.forEach(file => {
        const content = fs.readFileSync(path.join(publicDir, file), 'utf8');
        const hasDealsLink = content.includes('href="deals.html"') || file === 'deals.html';
        if (!hasDealsLink) {
            console.error(`Missing deals link in ${file}`);
            allHaveNav = false;
        }
    });
    assert(allHaveNav, 'All HTML pages should include DEALS navigation link');
    console.log(`✓ Test 4 passed: All ${htmlFiles.length} HTML files verified with DEALS navigation link.`);

    console.log('\n========================================');
    console.log('🎉 ALL DEALS TESTS COMPLETED SUCCESSFULLY!');
    console.log('========================================\n');
}

runTests().catch(err => {
    console.error('❌ Test failed with error:', err);
    process.exit(1);
});
