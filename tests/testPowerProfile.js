const assert = require('assert');
const { getPowerProfile } = require('../utils/solarSizingEngine');

console.log('--- Starting Power Profile Sizing Engine Tests ---');

// Mock loads and classes matching standard BACKUP_SHEET_DATA
const applianceLoads = {
    lights: 100,
    fridge: 150,
    freezer: 200,
    fans: 300,
    entertainment: 200,
    kitchen_electronics: 800,
    washing_machine: 500,
    water_pump: 750
};

const acClasses = {
    '1HP': { Peak_Watts: 900, Steady_State_Watts: 540 },
    '1.5HP': { Peak_Watts: 1030, Steady_State_Watts: 618 },
    '2HP': { Peak_Watts: 1600, Steady_State_Watts: 960 },
    '3HP': { Peak_Watts: 2400, Steady_State_Watts: 1440 }
};

// Test 1: Small System (2 panels @ 500W -> 1kWp) / 2kWh Storage
// reliableNightLoadWatts for 2kWh = (2 * 0.8 * 0.9 / 13) * 1000 * 0.85 = 94W
console.log('\nTest 1: Small 1kWp Array / 2kWh Battery Bank (Reliable Night Load ≈ 94W)');
const profile1 = getPowerProfile(
    1.0,                  // pv_kWp (Band 1)
    94,                   // reliableNightLoadWatts
    5.0,                  // inverter_kVA (5KVA)
    applianceLoads,
    acClasses,
    2.0                   // battery_kWh
);

console.log('Power Profile Output 1:', JSON.stringify(profile1, null, 2));

assert.strictEqual(profile1.band, 1, 'Should be band 1');
assert.strictEqual(profile1.batteryFlag, 'optimal', 'Should be optimal battery size');
assert.strictEqual(profile1.maxACSupportable, null, 'Should not support any AC');
assert.strictEqual(profile1.acStatus, 'Not yet at this configuration — [battery or solar upgrade required]');
assert.strictEqual(profile1.acWindowText, '');
console.log('✓ Test 1 Passed: Small system correctly limits AC support and sets Band 1.');


// Test 2: Huge System (100 panels @ 500W -> 50kWp) / 60kWh Storage
// reliableNightLoadWatts = 4500W
console.log('\nTest 2: Large 50kWp Array / 60kWh Battery Bank (Reliable Night Load = 4500W)');
const profile2 = getPowerProfile(
    50.0,                 // pv_kWp (Band 5)
    4500,                 // reliableNightLoadWatts
    30.0,                 // inverter_kVA (30KVA)
    applianceLoads,
    acClasses,
    60.0                  // battery_kWh
);

console.log('Power Profile Output 2:', JSON.stringify(profile2, null, 2));

assert.strictEqual(profile2.band, 5, 'Should be band 5');
assert.strictEqual(profile2.maxACSupportable, '3HP', 'Should support up to 3HP AC');
assert.strictEqual(profile2.acStatus, 'YES — comfortably, with substantial reserve to spare.');
assert.strictEqual(profile2.acWindowText, '(AC can run freely)');
console.log('✓ Test 2 Passed: Huge system fully supports 3HP AC with high headroom.');

// Test 3: Large System with Undersized Battery
console.log('\nTest 3: Sizing Flag - Undersized Battery Check');
const profile3 = getPowerProfile(
    10.0,                 // pv_kWp
    200,                  // reliableNightLoadWatts
    10.0,                 // inverter_kVA
    applianceLoads,
    acClasses,
    5.0                   // battery_kWh (Under 80% of 10 * 4.5 * 0.82 * 0.55 = 20.295 kWh -> 80% is 16.2kWh)
);
assert.strictEqual(profile3.batteryFlag, 'undersized', 'Should detect undersized battery bank');
console.log('✓ Test 3 Passed: Undersized battery flag correctly triggered.');

// Test 4: Small System with Oversized Battery
console.log('\nTest 4: Sizing Flag - Oversized Battery Check');
const profile4 = getPowerProfile(
    2.0,                  // pv_kWp
    1000,                 // reliableNightLoadWatts
    5.0,                  // inverter_kVA
    applianceLoads,
    acClasses,
    15.0                  // battery_kWh (Over 120% of 2 * 4.5 * 0.82 * 0.55 = 4.059 kWh -> 120% is 4.87kWh)
);
assert.strictEqual(profile4.batteryFlag, 'oversized', 'Should detect oversized battery bank');
console.log('✓ Test 4 Passed: Oversized battery flag correctly triggered.');

// Test 5: Dual-Baseline Caveats Check
console.log('\nTest 5: Dual-Baseline Caveats Check (10kWh battery with 1HP AC)');
const profile5 = getPowerProfile(
    5.0,                  // pv_kWp
    1000,                 // reliableNightLoadWatts
    5.0,                  // inverter_kVA
    applianceLoads,
    acClasses,
    10.0                  // battery_kWh
);
assert.strictEqual(profile5.acAdvisory['1HP'].status, 'caveats', '1HP AC should be in caveats mode under 10kWh battery');
assert.strictEqual(profile5.acAdvisory['1HP'].maxHours, 9, '1HP AC should run for up to 9 hours under 10kWh battery');
assert.strictEqual(profile5.acAdvisory['3HP'].status, 'caveats', '3HP AC should be in caveats mode under 10kWh battery');
assert.strictEqual(profile5.acAdvisory['3HP'].maxHours, 3, '3HP AC should run for up to 3 hours under 10kWh battery');
console.log('✓ Test 5 Passed: Dual-baseline caveats and insufficient states validated perfectly.');

console.log('\n--- All Power Profile Unit Tests Passed Successfully! ---');
