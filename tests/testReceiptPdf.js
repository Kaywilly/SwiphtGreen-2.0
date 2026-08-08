const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { sendReceiptEmail } = require('../services/emailService');

// We can bypass or intercept standard sendEmail to check PDF buffer generation directly
const { generateReceiptPdf } = require('../services/emailService');

async function testPdfReceipt() {
    console.log('--- Starting PDF Receipt Generation & Email Flow Test ---');
    
    const dummyDetails = {
        configId: 'cfg_test_receipt_67890',
        customerEmail: 'customer_test@example.com',
        customerName: 'Adebayo Johnson',
        specs: {
            panelCount: 12,
            panelWattage: 530,
            inverterCount: 1,
            inverterModel: '6KVA',
            battery5kwhCount: 0,
            battery15kwhCount: 1
        },
        systemMetrics: {
            pv_kWp: 6.36,
            daily_generation_kWh: 23.4
        },
        pricing: {
            hardwareTotalNgn: 5400000,
            serviceChargeNgn: 918000,
            totalCapExNgn: 6318000,
            usdRate: 1500
        },
        receiptDetails: {
            paymentDate: '2026-07-30',
            amountPaid: 6318000,
            commencementDate: '2026-08-06'
        }
    };

    try {
        console.log('1. Testing raw generateReceiptPdf buffer creation...');
        const buffer = await generateReceiptPdf(
            dummyDetails,
            dummyDetails.customerName,
            dummyDetails.customerEmail
        );
        
        assert.ok(buffer instanceof Buffer, 'Buffer should be created successfully');
        assert.ok(buffer.length > 0, 'Buffer should have positive non-zero length');
        console.log(`✓ Raw PDF Receipt generated successfully! Buffer size: ${buffer.length} bytes.`);

        // Save locally to examine visual presentation
        const localPath = path.resolve(__dirname, 'test-receipt.pdf');
        fs.writeFileSync(localPath, buffer);
        console.log(`✓ Local test receipt PDF written to: ${localPath}`);

        // 2. Testing sendReceiptEmail invocation
        console.log('2. Testing sendReceiptEmail flow integration...');
        const result = await sendReceiptEmail(
            dummyDetails.customerEmail,
            dummyDetails,
            dummyDetails.customerName
        );

        console.log('Result of sendReceiptEmail:', result);
        assert.ok(result, 'Email service return value should be truthy');
        console.log('✓ Test Passed: Receipt PDF generator and email pipeline executed flawlessly!');
        process.exit(0);
    } catch (err) {
        console.error('✗ Test Failed:', err);
        process.exit(1);
    }
}

testPdfReceipt();
