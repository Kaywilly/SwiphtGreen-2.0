const assert = require('assert');
const { calculateInvoiceSummary } = require('../services/emailService');

const dealHardware = 10465981.132075472;
const dealInstallation = 2093196;
const dealPrice = 10889000;
const additionalItems = [{ name: 'Extra mounting kit', cost: 100000 }];

const dealSummary = calculateInvoiceSummary({
    hardwareTotalNgn: dealHardware,
    serviceChargeNgn: dealInstallation,
    totalCapExNgn: dealPrice + 100000
}, additionalItems);

assert.strictEqual(dealSummary.standardSubtotalNgn, dealHardware + dealInstallation);
assert.strictEqual(dealSummary.surchargesTotalNgn, 100000);
assert.strictEqual(dealSummary.discountNgn, dealHardware + dealInstallation - dealPrice);
assert.strictEqual(dealSummary.finalObligationNgn, dealPrice + 100000);

const manualDiscountSummary = calculateInvoiceSummary({
    hardwareTotalNgn: 100000,
    serviceChargeNgn: 20000,
    totalCapExNgn: 100000
});

assert.strictEqual(manualDiscountSummary.discountNgn, 20000);
assert.strictEqual(manualDiscountSummary.finalObligationNgn, 100000);

console.log('Invoice pricing summary tests passed.');
