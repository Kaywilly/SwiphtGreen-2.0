/**
 * @file currencyService.js
 * @description Dynamic NGN-to-USD currency exchange rate service for SwiphtGreen 2.0.
 * Caches the rate for 24 hours to avoid rate-limiting and ensure page speed.
 */

const axios = require('axios');

// Cache object
let cache = {
    usdToNgnRate: null,
    timestamp: null
};

// 24 hours TTL in milliseconds
const CACHE_TTL = 24 * 60 * 60 * 1000;

const CURRENCY_API_URL = 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json';

/**
 * Fetches the current NGN per 1 USD rate.
 * Uses a 24-hour in-memory cache and falls back gracefully.
 * @returns {Promise<number|null>} The exchange rate (number of NGN per 1 USD), or null if failed.
 */
async function getUsdToNgnRate() {
    const now = Date.now();

    if (cache.usdToNgnRate && cache.timestamp && (now - cache.timestamp < CACHE_TTL)) {
        return cache.usdToNgnRate;
    }

    try {
        console.log('[CurrencyService] Fetching fresh exchange rate from CDN API...');
        const response = await axios.get(CURRENCY_API_URL, { timeout: 5000 });
        
        if (response.data && response.data.usd && typeof response.data.usd.ngn === 'number') {
            cache.usdToNgnRate = response.data.usd.ngn;
            cache.timestamp = now;
            console.log(`[CurrencyService] Cached exchange rate: 1 USD = ${cache.usdToNgnRate} NGN`);
            return cache.usdToNgnRate;
        } else {
            throw new Error('Invalid JSON schema returned by currency API');
        }
    } catch (error) {
        console.error('[CurrencyService] Failed to fetch currency rate:', error.message);
        // Fall back to previous cached value if available, or return null to fail gracefully
        if (cache.usdToNgnRate) {
            console.log('[CurrencyService] Falling back to stale cached exchange rate.');
            return cache.usdToNgnRate;
        }
        return null;
    }
}

module.exports = {
    getUsdToNgnRate
};
