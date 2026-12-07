/**
 * @file testDealSharingAndDeepLink.js
 * @description Automated verification test suite for Deals deep-linking,
 * social sharing features, and WhatsApp/Telegram preview image integrity.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('--- Starting Deal Sharing & Deep-Link Verification Suite ---');

const publicDir = path.join(__dirname, '..', 'public');
const dealsHtmlPath = path.join(publicDir, 'deals.html');
const dealsJsPath = path.join(publicDir, 'deals.js');
const imagePath = path.join(publicDir, 'SolarDealsImage.jpg');

// 1. WhatsApp & Telegram Image Constraint Verification
console.log('\n[Check 1] Validating preview image existence and size constraints...');
assert(fs.existsSync(imagePath), 'SolarDealsImage.jpg must exist in public directory');
const stats = fs.statSync(imagePath);
const maxWhatsappBytes = 300 * 1024; // WhatsApp silently drops previews > 300KB
assert(
    stats.size <= maxWhatsappBytes,
    `SolarDealsImage.jpg must be <= 300KB for WhatsApp unfurling (found: ${(stats.size / 1024).toFixed(1)}KB)`
);
console.log(`✓ Check 1 Passed: SolarDealsImage.jpg size is ${(stats.size / 1024).toFixed(1)}KB (safe under 300KB WhatsApp threshold).`);

// 2. OpenGraph & Twitter Social Tags Verification
console.log('\n[Check 2] Validating OpenGraph & Twitter preview meta tags in deals.html...');
const dealsHtml = fs.readFileSync(dealsHtmlPath, 'utf8');

assert(
    dealsHtml.includes('<meta property="og:image" content="https://swiphtgreen.com/SolarDealsImage.jpg" />'),
    'deals.html must have og:image set to https://swiphtgreen.com/SolarDealsImage.jpg'
);
assert(
    dealsHtml.includes('<meta name="twitter:image" content="https://swiphtgreen.com/SolarDealsImage.jpg" />'),
    'deals.html must have twitter:image set to https://swiphtgreen.com/SolarDealsImage.jpg'
);
assert(
    dealsHtml.includes('<meta property="og:image:width" content="1792" />'),
    'deals.html must specify og:image:width'
);
assert(
    dealsHtml.includes('<meta property="og:image:height" content="1008" />'),
    'deals.html must specify og:image:height'
);
console.log('✓ Check 2 Passed: OpenGraph & Twitter tags correctly configured for rich unfurling.');

// 3. UI & Feedback Component Verification
console.log('\n[Check 3] Validating spotlight styling and toast notification markup...');
assert(dealsHtml.includes('.deal-card.deal-card-spotlight'), 'deals.html must include .deal-card-spotlight animation');
assert(dealsHtml.includes('.btn-share-deal'), 'deals.html must style .btn-share-deal');
assert(dealsHtml.includes('id="deals-toast"'), 'deals.html must include deals-toast feedback element');
console.log('✓ Check 3 Passed: Spotlight animations and feedback toast elements verified.');

// 4. JavaScript Deep-Linking & Social Share Engine Verification
console.log('\n[Check 4] Validating deep-linking & social sharing logic in deals.js...');
const dealsJs = fs.readFileSync(dealsJsPath, 'utf8');

assert(dealsJs.includes('btn-share-deal'), 'deals.js must render .btn-share-deal action button');
assert(dealsJs.includes('navigator.share'), 'deals.js must support Web Share API for mobile applications');
assert(dealsJs.includes('clipboard.writeText'), 'deals.js must support clipboard copy fallback');
assert(dealsJs.includes('deal-card-spotlight'), 'deals.js must apply deal-card-spotlight class');
assert(dealsJs.includes("urlParams.get('deal')"), 'deals.js must parse ?deal= parameter for ad targeting');
assert(dealsJs.includes('scrollIntoView'), 'deals.js must smoothly center spotlighted deal into view');
console.log('✓ Check 4 Passed: JavaScript deep-linking and social sharing engine verified.');

console.log('\n======================================================');
console.log('🎉 ALL DEAL SHARING & DEEP-LINK CHECKS PASSED (4/4)!');
console.log('======================================================\n');
