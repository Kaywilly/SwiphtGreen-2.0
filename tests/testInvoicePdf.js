const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { sendQuoteEmail } = require('../services/emailService');

async function testPdfInvoice() {
    console.log('--- Starting PDF Invoice Generation Test ---');
    
    const dummyDetails = {
        configId: 'cfg_test_12345',
        specs: {
            panelCount: 10,
            panelWattage: 530,
            inverterCount: 2,
            inverterModel: '5KVA',
            battery5kwhCount: 1,
            battery15kwhCount: 1
        },
        systemMetrics: {
            pv_kWp: 5.3,
            daily_generation_kWh: 19.5
        },
        pricing: {
            hardwareTotalNgn: 4500000,
            serviceChargeNgn: 765000,
            totalCapExNgn: 5265000,
            usdRate: 1500
        }
    };

    try {
        console.log('Invoking sendQuoteEmail with custom email body and customer name...');
        const result = await sendQuoteEmail(
            'olakunlewilliams@gmail.com',
            dummyDetails,
            null,
            'Hi Olaunle,\n\nHere is your custom invoice test.',
            'Olaunle'
        );

        console.log('Result of sendQuoteEmail:', result);
        assert.ok(result.success, 'Result should be successful');
        console.log('✓ Test Passed: Invoice email and PDF generator executed and simulated perfectly!');
        process.exit(0);
    } catch (err) {
        console.error('✗ Test Failed:', err);
        process.exit(1);
    }
}

testPdfInvoice();
