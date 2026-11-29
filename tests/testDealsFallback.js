const assert = require('assert');
const { formatDeals } = require('../services/sheetsService');

assert.deepStrictEqual(formatDeals([]), []);
assert.deepStrictEqual(formatDeals([['Deal Name'], ['']]), []);
console.log('Deals fallback tests passed.');
