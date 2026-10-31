document.addEventListener('DOMContentLoaded', () => {
    const panelSlider = document.getElementById('panel-slider');
    const panelCount = document.getElementById('panel-count');
    const panelWattageInput = document.getElementById('panel-wattage');
    const annualGeneration = document.getElementById('annual-generation');
    const financialSavings = document.getElementById('financial-savings');
    const paybackPeriod = document.getElementById('payback-period');
    const liveTelemetry = document.getElementById('live-telemetry');
    const weatherIcon = document.getElementById('weather-icon');
    const locationDisplay = document.getElementById('location-display');

    let weatherCondition = 'Sunny'; // Default to Sunny
    let uvIndex = 7; // Default UV index
    let efficiencyFactor = 0.9; // Default efficiency
    let apiPollTimer;

    let appConfig = {
        UTILITY_KWH_RATE: 100,
        PEAK_SUN_HOURS: 4.5,
        SYSTEM_EFFICIENCY: 0.82,
        GRID_HOURS_DEFAULT: 6,
        GENERATOR_RATE_PETROL_PER_KWH: 421,
        CAPEX_MULTIPLIER_PER_WATT: 400
    };

    const calculateAnnualPowerYield = (panels, panelWattage) => {
        const panelWattageKW = panelWattage / 1000;
        const peakSunHours = appConfig.PEAK_SUN_HOURS;
        const daysInYear = 365;
        const efficiency = appConfig.SYSTEM_EFFICIENCY;
        return panels * panelWattageKW * peakSunHours * daysInYear * efficiency;
    };

    const calculateFinancialSavings = (annualYield) => {
        const effectiveRate = (appConfig.GRID_HOURS_DEFAULT / 24) * appConfig.UTILITY_KWH_RATE 
                            + ((24 - appConfig.GRID_HOURS_DEFAULT) / 24) * appConfig.GENERATOR_RATE_PETROL_PER_KWH;
        return annualYield * effectiveRate;
    };

    const calculatePaybackPeriod = (totalSystemPrice, annualYield) => {
        const annualSavings = calculateFinancialSavings(annualYield);
        return annualSavings > 0 ? (totalSystemPrice / annualSavings) : 0;
    };

    const updateUsdEstimates = (savingsNgn, systemPriceNgn, customRate) => {
        const rate = customRate || appConfig.USD_TO_NGN_RATE;
        const savingsUsdEl = document.getElementById('financial-savings-usd');
        const priceUsdEl = document.getElementById('system-price-usd');
        const disclaimerEl = document.getElementById('usd-disclaimer');

        if (rate && !isNaN(rate) && rate > 0) {
            const savingsUsd = savingsNgn / rate;
            const priceUsd = systemPriceNgn / rate;

            if (savingsUsdEl) {
                const formattedSavings = savingsUsd >= 1000 
                    ? Math.round(savingsUsd).toLocaleString('en-US') 
                    : savingsUsd.toFixed(2);
                savingsUsdEl.textContent = ` (≈ $${formattedSavings})`;
                savingsUsdEl.style.display = 'inline';
            }
            if (priceUsdEl) {
                const formattedPrice = priceUsd >= 1000 
                    ? Math.round(priceUsd).toLocaleString('en-US') 
                    : priceUsd.toFixed(2);
                priceUsdEl.textContent = ` (≈ $${formattedPrice})`;
                priceUsdEl.style.display = 'inline';
            }
            if (disclaimerEl) {
                disclaimerEl.style.display = 'block';
            }
        } else {
            if (savingsUsdEl) savingsUsdEl.style.display = 'none';
            if (priceUsdEl) priceUsdEl.style.display = 'none';
            if (disclaimerEl) disclaimerEl.style.display = 'none';
        }
    };

    const updateSliderBackground = () => {
        const min = parseFloat(panelSlider.min) || 1;
        const max = parseFloat(panelSlider.max) || 100;
        const val = parseFloat(panelSlider.value);
        const percentage = ((val - min) * 100) / (max - min);
        panelSlider.style.background = `linear-gradient(to right, #049f82 ${percentage}%, #ddfdf7 ${percentage}%)`;

        // Dynamically calculate horizontal position of the slider thumb using CSS calc()
        // This is 100% layout-independent and works perfectly even before the page is fully painted.
        panelCount.style.left = `calc(${percentage}% + (12px - ${percentage} * 0.24px))`;
    };

    window.addEventListener('resize', updateSliderBackground);

    let debounceTimer;
    const fetchSizingData = (panels, wattage) => {
        clearTimeout(debounceTimer);
        
        // Show loader overlay immediately on any input change
        const loader = document.getElementById('savings-loader');
        if (loader) {
            loader.style.display = 'flex';
        }

        debounceTimer = setTimeout(async () => {
            try {
                // Fetch dynamic calculations from our new backend API endpoint
                const response = await fetch(`/api/sizing?panels=${panels}&wattage=${wattage}`);
                if (!response.ok) throw new Error('API request failed');
                
                const data = await response.json();
                
                // Hide error message if previous fetch failed
                const errorEl = document.getElementById('savings-error');
                if (errorEl) {
                    errorEl.style.display = 'none';
                }

                // Update with precise backend sizing metrics
                const annualYield = data.systemMetrics.daily_generation_kWh * 365;
                annualGeneration.textContent = annualYield.toLocaleString('en-NG', { minimumFractionDigits: 2 });
                
                // Use backend annual savings from blended rate model
                const savings = data.financials.annual_savings_ngn || (annualYield * (data.financials.effective_rate_ngn || data.financials.utility_rate_ngn));
                financialSavings.textContent = savings.toLocaleString('en-NG', { minimumFractionDigits: 2 });
                
                const totalSystemPrice = data.financials.total_capex_ngn;
                const systemPriceEl = document.getElementById('system-price');
                if (systemPriceEl) {
                    systemPriceEl.textContent = totalSystemPrice.toLocaleString('en-NG');
                }
                
                const payback = data.financials.estimated_payback_years;
                paybackPeriod.textContent = payback.toFixed(2);

                // Update USD Estimates for Phase B using backend's usd_to_ngn_rate if available, falling back to cached config rate
                const backendUsdRate = data.financials.usd_to_ngn_rate || appConfig.USD_TO_NGN_RATE;
                updateUsdEstimates(savings, totalSystemPrice, backendUsdRate);

                // Update recommended hardware system
                const hardwareList = document.getElementById('hardware-list');
                const hardwareRec = document.getElementById('hardware-recommendation');
                
                if (hardwareList && hardwareRec) {
                    hardwareList.innerHTML = '';
                    
                    // Add Panels
                    const panelItem = document.createElement('li');
                    panelItem.innerHTML = `<i class="fas fa-solar-panel" style="color: #049f82; margin-right: 0.5rem; width: 20px;"></i><strong>${data.hardwareCounts.panels.count} x</strong> Jinko 530W Premium Mono Solar Panels`;
                    hardwareList.appendChild(panelItem);
                    
                    // Add Inverter
                    const inverterItem = document.createElement('li');
                    inverterItem.innerHTML = `<i class="fas fa-bolt" style="color: #049f82; margin-right: 0.5rem; width: 20px;"></i><strong>${data.hardwareCounts.inverter.count} x</strong> ${data.hardwareCounts.inverter.model} Hybrid Smart Inverter`;
                    hardwareList.appendChild(inverterItem);
                    
                    // Add Batteries
                    const batteryCount5 = data.hardwareCounts.battery.count_5kwh;
                    const batteryCount15 = data.hardwareCounts.battery.count_15kwh;
                    const totalStorage = data.hardwareCounts.battery.total_capacity_kWh;
                    
                    if (batteryCount15 > 0) {
                        const batteryItem = document.createElement('li');
                        batteryItem.innerHTML = `<i class="fas fa-battery-three-quarters" style="color: #049f82; margin-right: 0.5rem; width: 20px;"></i><strong>${batteryCount15} x</strong> 15kWh Premium Lithium Battery Module (${totalStorage} kWh total)`;
                        hardwareList.appendChild(batteryItem);
                    } else if (batteryCount5 > 0) {
                        const batteryItem = document.createElement('li');
                        batteryItem.innerHTML = `<i class="fas fa-battery-three-quarters" style="color: #049f82; margin-right: 0.5rem; width: 20px;"></i><strong>${batteryCount5} x</strong> 5kWh Lithium Battery Module (${totalStorage} kWh total)`;
                        hardwareList.appendChild(batteryItem);
                    }
                    
                    // Update night-time load guarantee
                    const reliableLoadEl = document.getElementById('reliable-night-load');
                    if (reliableLoadEl && data.backupPerformance && data.backupPerformance.reliable_night_load_watts !== undefined) {
                        reliableLoadEl.textContent = data.backupPerformance.reliable_night_load_watts.toLocaleString('en-NG');
                    }
                    
                    hardwareRec.style.display = 'block';
                }

                // Update appliance capability profile
                const applianceBox = document.getElementById('appliance-profile-box');
                const applianceText = document.getElementById('appliance-profile-text');
                
                if (applianceBox && applianceText && data.powerProfile && data.variables) {
                    const profile = data.powerProfile;
                    const sundownRaw = data.variables[profile.sundownTemplateKey] || '';
                    const sunupRaw = data.variables[profile.sunupTemplateKey] || '';

                    // Helper to perform template token replacements
                    const makeReplacements = (str) => {
                        return str
                            .replace(/\{\{reliableNightLoadWatts\}\}/g, data.backupPerformance.reliable_night_load_watts || 0)
                            .replace(/\{\{pvKwp\}\}/g, data.systemMetrics.pv_kWp || 0)
                            .replace(/\{\{batteryKwh\}\}/g, data.backupPerformance.total_storage_kWh || 0)
                            .replace(/\{\{acStatus\}\}/g, profile.acStatus || '')
                            .replace(/\{\{acWindowText\}\}/g, profile.acWindowText || '');
                    };

                    let sundownHtml = makeReplacements(sundownRaw);
                    let sunupHtml = makeReplacements(sunupRaw);

                    let warningHtml = '';
                    if (profile.batteryFlag === 'undersized') {
                        const rawWarning = data.variables['WARNING_UNDERSIZED_BATTERY_TEMPLATE'] || '';
                        if (rawWarning) {
                            warningHtml = `<div class="warning-box" style="margin-top: 1rem; padding: 0.75rem; border-left: 4px solid #f59e0b; background-color: #fef3c7; color: #78350f; border-radius: 4px;">${makeReplacements(rawWarning)}</div>`;
                        }
                    } else if (profile.batteryFlag === 'oversized') {
                        const rawBonus = data.variables['BONUS_OVERSIZED_BATTERY_TEMPLATE'] || '';
                        if (rawBonus) {
                            warningHtml = `<div class="bonus-box" style="margin-top: 1rem; padding: 0.75rem; border-left: 4px solid #10b981; background-color: #ecfdf5; color: #065f46; border-radius: 4px;">${makeReplacements(rawBonus)}</div>`;
                        }
                    }

                    // Combine them
                    const combinedHtml = `${sundownHtml}<br><br>${sunupHtml}${warningHtml ? `<br>${warningHtml}` : ''}`;

                    // Convert newlines to <br> for HTML rendering defensively
                    applianceText.innerHTML = combinedHtml.replace(/\r\n/g, '<br>').replace(/\n/g, '<br>').replace(/\r/g, '<br>');
                    applianceBox.style.display = 'block';
                }
                
            } catch (err) {
                console.error('Error fetching live sizing data:', err);
                const errorEl = document.getElementById('savings-error');
                if (errorEl) {
                    errorEl.style.display = 'block';
                }
            } finally {
                // Ensure loader overlay is hidden after completion
                if (loader) {
                    loader.style.display = 'none';
                }
            }
        }, 150);
    };

    const updateCalculator = () => {
        const panels = parseInt(panelSlider.value);
        const panelWattage = parseInt(panelWattageInput.value);
        panelCount.textContent = panels;

        // 1. Instantly compute local estimation for buttery-smooth client dragging feedback
        const annualYield = calculateAnnualPowerYield(panels, panelWattage);
        annualGeneration.textContent = annualYield.toLocaleString('en-NG', { minimumFractionDigits: 2 });

        const savings = calculateFinancialSavings(annualYield);
        financialSavings.textContent = savings.toLocaleString('en-NG', { minimumFractionDigits: 2 });

        const totalSystemPrice = panels * (panelWattage * appConfig.CAPEX_MULTIPLIER_PER_WATT); // Dynamic local estimation
        const systemPriceEl = document.getElementById('system-price');
        if (systemPriceEl) {
            systemPriceEl.textContent = totalSystemPrice.toLocaleString('en-NG');
        }
        
        const payback = calculatePaybackPeriod(totalSystemPrice, annualYield);
        paybackPeriod.textContent = payback.toFixed(2);
        
        // Update USD Estimates for Phase A
        updateUsdEstimates(savings, totalSystemPrice);
        
        updateSliderBackground();

        // Check if current panel count is close to an active promotional deal
        checkDealProximity(panels);

        // 2. Debounce fetch to backend to replace local estimations with 100% accurate, live Sheets data
        fetchSizingData(panels, panelWattage);
    };

    // --- Promotional Deals Proximity Announcement Feature ---
    let availableDeals = [];

    const loadDealsForBanner = async () => {
        try {
            const res = await fetch('/api/deals');
            if (res.ok) {
                const data = await res.json();
                availableDeals = data.deals || [];
                checkDealProximity(parseInt(panelSlider.value, 10));
            }
        } catch (e) {
            console.warn('[App] Could not load deals for proximity banner:', e.message);
        }
    };

    const checkDealProximity = (currentPanels) => {
        const bannerEl = document.getElementById('calculator-deal-banner');
        const titleEl = document.getElementById('calc-deal-title');
        const descEl = document.getElementById('calc-deal-desc');
        const linkEl = document.getElementById('calc-deal-link');
        if (!bannerEl || availableDeals.length === 0) return;

        // Find if any deal is within +/- 2 panels of currentPanels
        const closeDeal = availableDeals.find(d => Math.abs(d.panel_count - currentPanels) <= 2);

        if (closeDeal) {
            const diff = closeDeal.panel_count - currentPanels;
            let proximityText = '';
            if (diff === 0) {
                proximityText = `Your ${currentPanels}-panel selection directly matches our <strong>${closeDeal.deal_name}</strong>!`;
            } else if (diff > 0) {
                proximityText = `Looking for ${currentPanels} panels? Add ${diff} more to claim our <strong>${closeDeal.deal_name}</strong>!`;
            } else {
                proximityText = `Our <strong>${closeDeal.deal_name}</strong> offers a discounted ${closeDeal.panel_count}-panel bundle!`;
            }

            titleEl.innerHTML = `🎉 Promotional Deal Available: Save ${closeDeal.discount_percent}% (₦${closeDeal.discount_ngn.toLocaleString('en-NG')} off)`;
            descEl.innerHTML = `${proximityText} Bundled with ${closeDeal.inverter_size} Inverter & ${closeDeal.total_battery_kwh}kWh Lithium Battery.`;
            linkEl.href = `configure.html?deal=${encodeURIComponent(closeDeal.deal_id)}`;
            linkEl.innerHTML = `Get Deal for ₦${closeDeal.deal_price_ngn.toLocaleString('en-NG')} <i class="fas fa-arrow-right" style="margin-left: 0.35rem;"></i>`;
            bannerEl.style.display = 'block';
        } else {
            bannerEl.style.display = 'none';
        }
    };

    const getEfficiencyFactor = (weather, uv) => {
        if (weather === 'Cloudy') {
            if (uv >= 6) return 0.65;
            if (uv <= 3) return 0.35;
            // Interpolate for UV 4 and 5
            return 0.35 + (uv - 3) * 0.15;
        } else if (weather === 'Sunny') {
            // Scale from 0.80 to 0.95 based on UV index from 0 to 11
            return 0.80 + (uv / 11) * 0.15;
        } else { // Rainy
            return 0.1; // Baseline for rain
        }
    };

    const getWeather = async (latitude, longitude) => {
        weatherIcon.className = 'fas fa-spinner fa-spin mr-2';
        try {
            const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=uv_index&current_weather=true`);
                if (!response.ok) throw new Error(`Weather API responded with status ${response.status}`);
                const data = await response.json();
                const weatherCode = data.current_weather?.weathercode ?? null;
                uvIndex = data.current?.uv_index ?? uvIndex; // Keep last known value if missing

            if (weatherCode === null) throw new Error('Weather code missing from API response');

            const now = new Date();
            const currentHour = now.getHours() + now.getMinutes() / 60;
            const isNight = currentHour < 6 || currentHour > 18.5;

            if ([0, 1, 2, 3].includes(weatherCode)) {
                weatherCondition = 'Sunny';
                weatherIcon.className = isNight 
                    ? 'fas fa-moon text-indigo-300 mr-2' 
                    : 'fas fa-sun text-amber-500 mr-2';
            } else if ([45, 48].includes(weatherCode)) {
                weatherCondition = 'Cloudy';
                weatherIcon.className = isNight 
                    ? 'fas fa-cloud-moon text-slate-400 mr-2' 
                    : 'fas fa-cloud text-gray-400 mr-2';
            } else {
                weatherCondition = 'Rainy';
                weatherIcon.className = isNight 
                    ? 'fas fa-cloud-showers-heavy text-indigo-400 mr-2' 
                    : 'fas fa-cloud-showers-heavy text-blue-400 mr-2';
            }

            efficiencyFactor = getEfficiencyFactor(weatherCondition, uvIndex);
            simulateTelemetry(); // Update telemetry immediately after fetching weather

        } catch (error) {
            console.error('Error fetching weather:', error);
            weatherIcon.className = 'fas fa-exclamation-circle text-red-500 mr-2'; // Error icon
        }
    };

    const getLocation = () => {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    const { latitude, longitude } = position.coords;
                    locationDisplay.textContent = `Lat: ${latitude.toFixed(2)}, Lon: ${longitude.toFixed(2)}`;
                    getWeather(latitude, longitude);
                },
                () => {
                    locationDisplay.textContent = 'Lagos, Nigeria';
                    getWeather(6.5244, 3.3792); // Default to Lagos
                }
            );
        } else {
            locationDisplay.textContent = 'Lagos, Nigeria';
            getWeather(6.5244, 3.3792); // Default to Lagos
        }
    };

    const simulateTelemetry = () => {
        const now = new Date();
        const currentHour = now.getHours() + now.getMinutes() / 60;
        let currentPowerKw = 0;

        const sunrise = 6;
        const sunset = 18.5; // 6:30 PM
        const telemetryDots = document.querySelectorAll('.telemetry-pulser-row .dot');
        const nightMessage = document.getElementById('telemetry-night-message');

        if (currentHour >= sunrise && currentHour <= sunset) {
            const totalCapacityKW = (parseInt(panelSlider.value) * parseInt(panelWattageInput.value)) / 1000;
            const daylightHours = sunset - sunrise;
            const timeSinceSunrise = currentHour - sunrise;
            const timeMultiplier = Math.sin((timeSinceSunrise / daylightHours) * Math.PI);
            
            currentPowerKw = totalCapacityKW * timeMultiplier * efficiencyFactor;
            const fluctuation = (Math.random() - 0.5) * 0.05 * currentPowerKw; // 5% fluctuation
            currentPowerKw += fluctuation;

            if (currentPowerKw < 0) {
                currentPowerKw = 0;
            }

            telemetryDots.forEach(dot => {
                dot.classList.add('animate-pulse');
                dot.classList.remove('inactive');
            });
            
            if (nightMessage) {
                nightMessage.textContent = '';
            }
        } else {
            telemetryDots.forEach(dot => {
                dot.classList.remove('animate-pulse');
                dot.classList.add('inactive');
            });
            
            if (nightMessage) {
                nightMessage.textContent = 'night-time, comeback daytime to see data';
            }
        }

        liveTelemetry.textContent = currentPowerKw.toFixed(2);
    };

    const throttledGetLocation = () => {
        clearTimeout(apiPollTimer);
        apiPollTimer = setTimeout(getLocation, 30000);
    };

    panelSlider.addEventListener('input', () => {
        updateCalculator();
        throttledGetLocation();
    });
    panelWattageInput.addEventListener('input', () => {
        updateCalculator();
        throttledGetLocation();
    });

    // --- Redesigned Slider Badge Drag Forwarding ---
    let isDraggingBadge = false;

    const handleBadgeDrag = (clientX) => {
        const rect = panelSlider.getBoundingClientRect();
        const min = parseFloat(panelSlider.min) || 1;
        const max = parseFloat(panelSlider.max) || 100;
        
        // The thumb slides within (rect.width - 24) range, offset by 12px from each side.
        const thumbWidth = 24;
        const trackLeft = rect.left + thumbWidth / 2;
        const trackWidth = rect.width - thumbWidth;
        
        // Calculate where clientX falls relative to the track
        let percentage = (clientX - trackLeft) / trackWidth;
        percentage = Math.max(0, Math.min(1, percentage)); // Clamp between 0 and 1
        
        const newValue = Math.round(min + percentage * (max - min));
        if (parseFloat(panelSlider.value) !== newValue) {
            panelSlider.value = newValue;
            updateCalculator();
        }
    };

    panelCount.addEventListener('mousedown', (e) => {
        isDraggingBadge = true;
        handleBadgeDrag(e.clientX);
        e.preventDefault(); // Prevent text selection
    });

    panelCount.addEventListener('touchstart', (e) => {
        isDraggingBadge = true;
        if (e.touches.length > 0) {
            handleBadgeDrag(e.touches[0].clientX);
        }
        e.preventDefault(); // Prevent scrolling while dragging
    }, { passive: false });

    document.addEventListener('mousemove', (e) => {
        if (isDraggingBadge) {
            handleBadgeDrag(e.clientX);
        }
    });

    document.addEventListener('touchmove', (e) => {
        if (isDraggingBadge && e.touches.length > 0) {
            handleBadgeDrag(e.touches[0].clientX);
        }
    }, { passive: false });

    const stopBadgeDrag = () => {
        if (isDraggingBadge) {
            isDraggingBadge = false;
            throttledGetLocation();
        }
    };

    document.addEventListener('mouseup', stopBadgeDrag);
    document.addEventListener('touchend', stopBadgeDrag);

    const loadConfig = async () => {
        try {
            const response = await fetch('/api/config');
            if (response.ok) {
                appConfig = await response.json();
                updateCalculator();
            }
        } catch (error) {
            console.error('Failed to load dynamic config:', error);
        }
    };

    // Initial calculation and setup
    updateCalculator();
    loadConfig();
    loadDealsForBanner();
    getLocation();
    setInterval(simulateTelemetry, 3500); // Keep the simulation running smoothly
    setInterval(getLocation, 300000); // Refresh weather every 5 minutes

    // Smooth scrolling
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            e.preventDefault();
            const target = document.querySelector(this.getAttribute('href'));
            if (target) {
                target.scrollIntoView({
                    behavior: 'smooth'
                });
            }
        });
    });

    // Configure your system redirection
    const configureBtn = document.getElementById('configure-btn');
    if (configureBtn) {
        configureBtn.addEventListener('click', () => {
            const panels = panelSlider.value;
            const wattage = panelWattageInput.value;
            window.location.href = `/configure.html?panels=${panels}&wattage=${wattage}`;
        });
    }
});
