/**
 * @file solarSizingEngine.js
 * @description Solar sizing and hardware recommendation engine for SwiphtGreen 2.0.
 * Computes hardware requirements, backup capacity, and financial payback periods
 * dynamically using Google Sheets configurations.
 */

const { getSpreadsheetData } = require('../services/sheetsService');

/**
 * Calculates the solar system sizing, required hardware, performance metrics,
 * and financial payback based on the number of requested panels.
 * 
 * @param {number} numPanels - The total number of 530W panels.
 * @returns {Promise<object>} JSON structure containing the complete sizing package.
 * @throws {Error} If sheet data is unavailable or missing required variables.
 */
async function calculateSystemPackage(numPanels, panelWattage) {
    if (!numPanels || numPanels < 4) {
        throw new Error('Invalid panel count: Must provide at least 4 solar panels.');
    }
    if (!panelWattage || panelWattage <= 0) {
        throw new Error('Invalid panel wattage: Must provide a positive wattage.');
    }

    // 1. Fetch dynamic data from Sheets
    const sheetsData = await getSpreadsheetData();
    const { pricing, variables } = sheetsData;

    if (!pricing || !variables) {
        throw new Error('Sizing engine failed: Missing pricing or economic variables from Google Sheets.');
    }

    // Parse Variables
    const utilityKwhRate = parseFloat(variables['UTILITY_KWH_RATE'] || 0);
    const peakSunHours = parseFloat(variables['PEAK_SUN_HOURS'] || 4.5);
    const systemEfficiency = parseFloat(variables['SYSTEM_EFFICIENCY'] || 0.82);
    const gridHoursDefault = parseFloat(variables['GRID_HOURS_DEFAULT'] || 6);
    const generatorRatePetrol = parseFloat(variables['GENERATOR_RATE_PETROL_PER_KWH'] || 421);

    if (!utilityKwhRate || !peakSunHours || !systemEfficiency) {
        throw new Error('Sizing engine failed: One or more critical variables (UTILITY_KWH_RATE, PEAK_SUN_HOURS, SYSTEM_EFFICIENCY) are missing or invalid in Sheets.');
    }

    if (isNaN(gridHoursDefault) || isNaN(generatorRatePetrol)) {
        throw new Error('Sizing engine failed: One or more critical variables (GRID_HOURS_DEFAULT, GENERATOR_RATE_PETROL_PER_KWH) are invalid in Sheets.');
    }

    // Safe price lookup helper
    const getPrice = (specKey) => {
        const item = pricing[specKey];
        if (!item) {
            throw new Error(`Sizing engine failed: Missing pricing item for key "${specKey}".`);
        }
        const rawPrice = item.Unit_Cost_Naira || item.unit_price_ngn;
        if (!rawPrice) {
            throw new Error(`Sizing engine failed: Missing pricing value (Unit_Cost_Naira / unit_price_ngn) for key "${specKey}".`);
        }
        return parseFloat(rawPrice);
    };

    // 2. Implement Sizing Rules
    // Solar Array Capacity
    const panelWattageKW = panelWattage / 1000;
    const pv_kWp = numPanels * panelWattageKW;
    
    // Daily Generation
    const daily_kWh = pv_kWp * peakSunHours * systemEfficiency;

    // 3. Hardware Matching Rules
    // Inverter Selection
    let inverterKey = '5KVA';
    let inverterCount = 1;

    if (pv_kWp <= 5.0) {
        inverterKey = '5KVA';
        inverterCount = 1;
    } else if (pv_kWp <= 6.0) {
        inverterKey = '6KVA';
        inverterCount = 1;
    } else if (pv_kWp <= 12.0) {
        inverterKey = '6KVA';
        inverterCount = 2;
    } else if (pv_kWp <= 18.0) {
        inverterKey = '6KVA';
        inverterCount = 3;
    } else {
        // Exceeds 3x6kVA (18kWp), jump to 12KVA units. Stack up to 5x12kVA for ~100 panels (53kWp)
        inverterKey = '12KVA';
        inverterCount = Math.ceil(pv_kWp / 12.0);
        if (inverterCount > 5) {
            console.warn(`[Sizing Engine] Exceeded standard 5x12KVA stacking limit with ${pv_kWp} kWp.`);
        }
    }

    // Battery Selection
    // Scale using the Balanced Charging-Surplus Model:
    // We target storing 55% of the daily solar generation for night use, 
    // ensuring we don't buy battery capacity that the solar array cannot charge.
    const targetBatteryCapacity = daily_kWh * 0.55;
    
    let battery5Count = 0;
    let battery15Count = 0;

    // Prefer 15 kWh modules as soon as viable (>= 12 kWh target), fallback to 5 kWh
    if (targetBatteryCapacity < 12.0) {
        // Use 5kWh modules: round to nearest module, minimum of 1
        battery5Count = Math.max(1, Math.round(targetBatteryCapacity / 5.0));
        
        // Safety guard: if multiple modules are recommended but the total capacity exceeds
        // the daily generation, scale back by 1 module to maintain full chargeability.
        if (battery5Count > 1 && (battery5Count * 5.0) > daily_kWh) {
            battery5Count--;
        }
    } else {
        // Use 15kWh modules: round to nearest module, minimum of 1
        battery15Count = Math.max(1, Math.round(targetBatteryCapacity / 15.0));
        
        // Safety guard: if multiple modules are recommended but the total capacity exceeds
        // the daily generation, scale back by 1 module to maintain full chargeability.
        if (battery15Count > 1 && (battery15Count * 15.0) > daily_kWh) {
            battery15Count--;
        }
    }

    // 4. Financial Cost & Payback Calculations
    // Calculate a dynamic price-per-watt based on the baseline panel price from the sheet (configured dynamically in variables tab).
    const baselineKey = variables['BASELINE_PANEL_KEY'] || 'JINKO_530W';
    const baselineWattage = parseFloat(variables['BASELINE_PANEL_WATTAGE'] || 530);

    const basePanelPrice = getPrice(baselineKey);
    const pricePerWatt = basePanelPrice / baselineWattage;

    const costPanels = numPanels * panelWattage * pricePerWatt;
    const costInverters = inverterCount * getPrice(inverterKey);
    const costBatteries = (battery5Count * getPrice('5KWH')) + (battery15Count * getPrice('15KWH'));
    
    const hardwareTotalNgn = costPanels + costInverters + costBatteries;
    const serviceChargeNgn = Math.round(hardwareTotalNgn * 0.20);
    const totalCapExNgn = hardwareTotalNgn + serviceChargeNgn;

    // Payback Period
    const effectiveRate = (gridHoursDefault / 24) * utilityKwhRate + ((24 - gridHoursDefault) / 24) * generatorRatePetrol;
    const annualSavings = daily_kWh * 365 * effectiveRate;
    const paybackYears = annualSavings > 0 ? (totalCapExNgn / annualSavings) : 0;

    // 5. Backup Performance
    const totalBatteryKwh = (battery5Count * 5) + (battery15Count * 15);
    const usableKwh = totalBatteryKwh * 0.80 * 0.90;
    
    // Suggested average load for a minimum 13-hour backup under normal conditions
    const rawSuggestedLoad = (usableKwh / 13) * 0.92;
    const suggestedLoadKw = Math.round(rawSuggestedLoad * 100) / 100;

    // 90% Reliable Continuous Night Load (Watts) that guarantees 13 hours runtime 9 out of 10 times.
    // We apply an additional conservative buffer factor of 0.85 to account for ambient weather variability and discharge degradation.
    const reliableNightLoadWatts = Math.round(((usableKwh * 1000) / 13) * 0.85);

    // Package Tier Naming
    const tierSize = pv_kWp < 5 ? 'Compact' : (pv_kWp < 15 ? 'Standard' : 'Enterprise');
    const packageName = `SwiphtGreen ${pv_kWp.toFixed(2)}kWp ${tierSize} Package`;

    // 6. JSON Structure Response
    return {
        packageName,
        systemMetrics: {
            pv_kWp: parseFloat(pv_kWp.toFixed(2)),
            daily_generation_kWh: parseFloat(daily_kWh.toFixed(2))
        },
        hardwareCounts: {
            panels: {
                model: 'JINKO_530W',
                count: numPanels
            },
            inverter: {
                model: inverterKey,
                count: inverterCount
            },
            battery: {
                count_5kwh: battery5Count,
                count_15kwh: battery15Count,
                total_capacity_kWh: totalBatteryKwh
            }
        },
        backupPerformance: {
            total_storage_kWh: totalBatteryKwh,
            usable_storage_kWh: parseFloat(usableKwh.toFixed(2)),
            suggested_continuous_load_kW: suggestedLoadKw,
            reliable_night_load_watts: reliableNightLoadWatts,
            target_runtime_hours: 13
        },
        financials: {
            hardware_total_ngn: hardwareTotalNgn,
            service_charge_ngn: serviceChargeNgn,
            total_capex_ngn: totalCapExNgn,
            utility_rate_ngn: utilityKwhRate,
            effective_rate_ngn: parseFloat(effectiveRate.toFixed(2)),
            annual_savings_ngn: parseFloat(annualSavings.toFixed(2)),
            estimated_payback_years: parseFloat(paybackYears.toFixed(2))
        }
    };
}

function getPowerProfile(pv_kWp, reliableNightLoadWatts, inverter_kVA, applianceLoads, acClasses, battery_kWh) {
    // Determine capability band (1-5) from pv_kWp
    let band = 1;
    if (pv_kWp < 5) band = 1;
    else if (pv_kWp < 6) band = 2;
    else if (pv_kWp < 12) band = 3;
    else if (pv_kWp < 24) band = 4;
    else band = 5;

    // Essential appliance loads
    const defaultApplianceLoads = { lights: 100, fridge: 150, freezer: 200, fans: 300, entertainment: 200 };
    const loads = applianceLoads || defaultApplianceLoads;
    const lights = loads.lights !== undefined ? loads.lights : defaultApplianceLoads.lights;
    const fridge = loads.fridge !== undefined ? loads.fridge : defaultApplianceLoads.fridge;
    const freezer = loads.freezer !== undefined ? loads.freezer : defaultApplianceLoads.freezer;
    const fans = loads.fans !== undefined ? loads.fans : defaultApplianceLoads.fans;
    const entertainment = loads.entertainment !== undefined ? loads.entertainment : defaultApplianceLoads.entertainment;

    const nightBaselineW = lights + fridge + freezer + fans + entertainment;
    const acHeadroomW = reliableNightLoadWatts - nightBaselineW;

    // Calculate physical energy capacities
    const inverter_continuous_capacity = inverter_kVA * 1000;
    const usableBatteryWh = battery_kWh * 1000 * 0.72;
    const comfortBaselineW = 950;
    const leanBaselineW = 150; // Bare essentials for lean caveats night (LED lights + fridge)
    const peakSolarWatts = (pv_kWp * 1000) * 0.82;
    const excessSolarWatts = peakSolarWatts - comfortBaselineW;

    const defaultACClasses = {
        '1HP': { Peak_Watts: 900, Steady_State_Watts: 540 },
        '1.5HP': { Peak_Watts: 1030, Steady_State_Watts: 618 },
        '2HP': { Peak_Watts: 1600, Steady_State_Watts: 960 },
        '3HP': { Peak_Watts: 2400, Steady_State_Watts: 1440 }
    };
    const classes = acClasses || defaultACClasses;

    // Iterate through acClasses to find the largest supportable AC
    const keys = ['1HP', '1.5HP', '2HP', '3HP'];
    let maxACSupportable = null;
    let sunUpHours = 0;
    let sunDownHours = 0;

    keys.forEach(key => {
        const ac = classes[key];
        if (ac) {
            if (ac.Peak_Watts <= inverter_continuous_capacity) {
                const possibleSunUp = excessSolarWatts >= ac.Steady_State_Watts ? 5 : 0;
                
                // State A: Comfortable Full Night (Comfort baseline + AC continuously for 13 hours)
                const isComfortable = usableBatteryWh >= (comfortBaselineW + ac.Steady_State_Watts) * 13;
                
                // State B: Managed Load Caveats (Lean 150W baseline for 13 hours)
                const residualWh = usableBatteryWh - (leanBaselineW * 13);
                const maxHours = Math.min(13, Math.floor(residualWh / ac.Steady_State_Watts));
                const isCaveats = maxHours >= 3;

                if (isComfortable) {
                    maxACSupportable = key;
                    sunUpHours = possibleSunUp;
                    sunDownHours = 13;
                } else if (isCaveats) {
                    maxACSupportable = key;
                    sunUpHours = possibleSunUp;
                    sunDownHours = maxHours;
                } else if (possibleSunUp > 0) {
                    // Daytime only caveats
                    maxACSupportable = key;
                    sunUpHours = possibleSunUp;
                    sunDownHours = 0;
                }
            }
        }
    });

    // Build comprehensive acAdvisory dict for each model
    const acAdvisory = {};
    keys.forEach(key => {
        const ac = classes[key] || defaultACClasses[key];
        if (!ac) return;
        const steadyStateW = ac.Steady_State_Watts;
        const peakWatts = ac.Peak_Watts;
        
        const exceedsInverter = peakWatts > inverter_continuous_capacity;
        const isComfortable = !exceedsInverter && (usableBatteryWh >= (comfortBaselineW + steadyStateW) * 13);
        
        // Dynamic allowable runtime calculation for caveats state
        const residualWh = usableBatteryWh - (leanBaselineW * 13);
        const maxHours = Math.min(13, Math.floor(residualWh / steadyStateW));
        const isCaveats = !exceedsInverter && !isComfortable && (maxHours >= 3);
        
        let status = '';
        let statusLabel = '';
        let advice = '';
        
        if (isComfortable) {
            status = 'comfortable';
            statusLabel = 'Yes — Comfortable';
            advice = "Runs freely overnight. Your storage capacity has substantial reserve to power your AC and all comfortable household essentials simultaneously.";
        } else if (isCaveats) {
            status = 'caveats';
            statusLabel = 'Yes, with Caveats';
            advice = `You can run this AC for up to ${maxHours} hours (e.g., midnight to ${maxHours}:00 AM) if you manage your household loads, turning off non-essentials (like TV, extra fans) to keep your baseline under 150W for the rest of the night to guarantee your 13-hour total backup.`;
        } else {
            status = 'insufficient';
            statusLabel = 'No — Sizing Insufficient';
            if (exceedsInverter) {
                advice = `The starting surge of this AC (${peakWatts}W) exceeds your continuous inverter capacity (${inverter_continuous_capacity}W). An inverter upgrade is required to handle this model.`;
            } else {
                advice = "Running this AC overnight would deplete your battery prematurely, cutting off your essential morning power. We highly recommend upgrading your battery storage or solar array capacity.";
            }
        }
        
        acAdvisory[key] = {
            class: key,
            peakWatts,
            steadyStateW,
            status,
            statusLabel,
            advice,
            maxHours: isComfortable ? 13 : (isCaveats ? maxHours : 0),
            exceedsInverter
        };
    });

    // Format acStatus and acWindowText based on the largest supportable AC
    let acStatus = "";
    let acWindowText = "";

    if (sunUpHours > 0 || sunDownHours > 0) {
        if (sunUpHours > 0 && sunDownHours === 0) {
            acStatus = "NO, if intended for 24 hours, but YES on a sunny day for about " + sunUpHours + " hours during sunUP Period and very limited nighttime use with strict load management.";
            acWindowText = "(AC Recommended Window: Daytime peak sun only)";
        } else if (sunUpHours > 0 && sunDownHours > 0 && sunDownHours <= 4) {
            acStatus = "NO, if intended for 24 hours, but YES on a sunny day for up to " + sunUpHours + " hours during sunUP and about another " + sunDownHours + " hours during sunDown period.";
            acWindowText = "(AC Recommended Window: Daytime + " + sunDownHours + "hrs Evening)";
        } else if (sunDownHours > 4) {
            acStatus = "YES — comfortably, with substantial reserve to spare.";
            acWindowText = "(AC can run freely)";
        }
    } else {
        acStatus = "Not yet at this configuration — [battery or solar upgrade required]";
        acWindowText = "";
    }

    // Battery flags
    // targetBatteryKwh = pv_kWp * 4.5 * 0.82 * 0.55
    const targetBatteryKwh = pv_kWp * 4.5 * 0.82 * 0.55;
    let batteryFlag = "optimal";
    if (battery_kWh < (targetBatteryKwh * 0.8)) {
        batteryFlag = "undersized";
    } else if (battery_kWh > (targetBatteryKwh * 1.2)) {
        batteryFlag = "oversized";
    }

    const sundownTemplateKey = "SUNDOWN_TEMPLATE_BAND_" + band;
    const sunupTemplateKey = "SUNUP_TEMPLATE_BAND_" + band;

    return {
        band,
        acHeadroomW,
        maxACSupportable,
        acWindow: acWindowText,
        batteryFlag,
        sundownTemplateKey,
        sunupTemplateKey,
        acStatus,
        acWindowText,
        acAdvisory
    };
}

module.exports = {
    calculateSystemPackage,
    getPowerProfile
};
