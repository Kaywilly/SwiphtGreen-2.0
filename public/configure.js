document.addEventListener('DOMContentLoaded', () => {
    // Current Design Specs State
    let state = {
        panelCount: 8,
        panelWattage: 530,
        inverterModel: '5KVA',
        inverterCount: 1,
        battery5kwhCount: 0,
        battery15kwhCount: 1,
        calculatedResult: null,
        currentUser: null,
        loadedCustomerConfigs: [],
        loadedInvestorData: null,
        loadedAdminInvestors: null,
        loadedGiftPowerSubmissions: [],
        loadedProjects: []
    };

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"'`]/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
        '`': '&#96;'
    })[character]);

    const findByDataId = (container, selector, id) => Array.from(container.querySelectorAll(selector))
        .find(element => element.getAttribute('data-id') === String(id));

    // Inventory Pricing Data from Google Sheets
    let pricingData = {};
    let invoiceEditorWasDeal = false;
    let invoiceEditorDeal = null;
    let invoiceEditorOriginalSpecs = null;
    let invoicePricingRequestVersion = 0;

    // Active Investment Breakdowns cached for modal rendering
    let activeAllBreakdowns = [];

    // Shared Admin Fetch Wrapper with 401 Session Expiry interception
    const adminFetch = async (url, options = {}) => {
        try {
            const response = await fetch(url, options);
            if (response.status === 401) {
                // Remove existing session warning modal if any
                const existing = document.getElementById('session-expired-modal');
                if (existing) existing.remove();

                // Create a beautiful modal overlay
                const modal = document.createElement('div');
                modal.id = 'session-expired-modal';
                modal.className = 'modal-overlay';
                modal.style.position = 'fixed';
                modal.style.top = '0';
                modal.style.left = '0';
                modal.style.right = '0';
                modal.style.bottom = '0';
                modal.style.backgroundColor = 'rgba(0,0,0,0.6)';
                modal.style.display = 'flex';
                modal.style.alignItems = 'center';
                modal.style.justifyContent = 'center';
                modal.style.zIndex = '9999';

                modal.innerHTML = `
                    <div class="modal-content" style="background:#fff; padding:2.5rem 2rem; border-radius:12px; max-width:400px; width:90%; text-align:center; box-shadow: 0 10px 25px rgba(0,0,0,0.1); font-family: 'Plus Jakarta Sans', sans-serif;">
                        <div style="font-size:3rem; color:#dc2626; margin-bottom:1rem;"><i class="fas fa-exclamation-circle"></i></div>
                        <h3 style="font-family:'Fredoka',sans-serif; font-size:1.4rem; color:#131313; margin-top:0; margin-bottom:0.5rem;">Session Expired</h3>
                        <p style="font-size:0.9rem; color:#474848; line-height:1.5; margin-bottom:1.5rem;">Your session has expired. Please log in again to continue managing administrative portals.</p>
                        <button class="btn btn-primary" id="btn-session-expired-redirect" style="width:100%; height:46px; border:none; border-radius:6px; cursor:pointer; font-weight:600; display:flex; align-items:center; justify-content:center; margin-top:0;">Log In Again</button>
                    </div>
                `;
                document.body.appendChild(modal);
                document.body.style.overflow = 'hidden';

                const redirectBtn = modal.querySelector('#btn-session-expired-redirect');
                redirectBtn.addEventListener('click', async (e) => {
                    e.preventDefault();
                    modal.remove();
                    document.body.style.overflow = '';
                    if (typeof handleLogout === 'function') {
                        await handleLogout();
                    } else {
                        window.location.reload();
                    }
                });

                throw new Error("Session expired. Please log in again.");
            }
            return response;
        } catch (err) {
            console.error(`[adminFetch] Error fetching ${url}:`, err);
            throw err;
        }
    };

    // DOM Elements
    const elPanelsCount = document.getElementById('panels-count');
    const elPanelsDec = document.getElementById('panels-dec');
    const elPanelsInc = document.getElementById('panels-inc');
    const elPanelWattageSelect = document.getElementById('panel-wattage-select');
    const elSolarArrayKWpBadge = document.getElementById('solar-array-kWp');
    const elPanelsStockWarning = document.getElementById('panels-stock-warning');

    const elInverterCount = document.getElementById('inverter-count');
    const elInverterDec = document.getElementById('inverter-dec');
    const elInverterInc = document.getElementById('inverter-inc');
    const elInverterKvaSelect = document.getElementById('inverter-kva-select');
    const elInverterLockBanner = document.getElementById('inverter-lock-banner');
    const elInvertersStockWarning = document.getElementById('inverters-stock-warning');

    const elBat5Count = document.getElementById('bat5-count');
    const elBat5Dec = document.getElementById('bat5-dec');
    const elBat5Inc = document.getElementById('bat5-inc');
    const elBat5StockBadge = document.getElementById('bat5-stock-badge');
    const elBat5StockWarning = document.getElementById('bat5-stock-warning');

    const elBat15Count = document.getElementById('bat15-count');
    const elBat15Dec = document.getElementById('bat15-dec');
    const elBat15Inc = document.getElementById('bat15-inc');
    const elBat15StockBadge = document.getElementById('bat15-stock-badge');
    const elBat15StockWarning = document.getElementById('bat15-stock-warning');
    const elTotalStorageVal = document.getElementById('total-storage-val');

    // Summary Sticky DOM Elements
    const elSummaryPv = document.getElementById('summary-pv');
    const elSummaryPanels = document.getElementById('summary-panels');
    const elSummaryInverter = document.getElementById('summary-inverter');
    const elSummaryBattery = document.getElementById('summary-battery');
    const elSummaryGeneration = document.getElementById('summary-generation');
    const elSummaryNightload = document.getElementById('summary-nightload');
    const elSummaryHwPrice = document.getElementById('summary-hwprice');
    const elSummaryServicePrice = document.getElementById('summary-serviceprice');
    const elSummaryTotal = document.getElementById('summary-total');
    const elSummaryTotalUsd = document.getElementById('summary-total-usd');

    // AC Sizing & Power Advisor DOM Elements
    const elAcAdvisorContainer = document.getElementById('ac-advisor-container');
    const elAcSurveyorCta = document.getElementById('ac-surveyor-cta');

    // Share Suite Links
    const elShareWhatsapp = document.getElementById('share-whatsapp');
    const elShareTelegram = document.getElementById('share-telegram');
    const elShareTwitter = document.getElementById('share-twitter');
    const elShareFacebook = document.getElementById('share-facebook');

    // Auth & Verify DOM Elements
    const elAuthSection = document.getElementById('auth-section');
    const elAuthAlert = document.getElementById('auth-alert');
    const elAuthEmailView = document.getElementById('auth-email-view');
    const elAuthEmailInput = document.getElementById('auth-email-input');
    const elBtnRequestOtp = document.getElementById('btn-request-otp');

    const elAuthOtpView = document.getElementById('auth-otp-view');
    const elSentEmailPlaceholder = document.getElementById('sent-email-placeholder');
    const elOtpFields = document.querySelectorAll('.otp-field');
    const elBtnVerifyOtp = document.getElementById('btn-verify-otp');
    const elResendOtpLink = document.getElementById('resend-otp-link');

    const elAuthSuccessView = document.getElementById('auth-success-view');
    const elLoggedEmailPlaceholder = document.getElementById('logged-email-placeholder');

    // Booking DOM Elements
    const elBookingSection = document.getElementById('booking-section');
    const elBookingAlert = document.getElementById('booking-alert');
    const elBookingFormView = document.getElementById('booking-form-view');
    const elBookingDate = document.getElementById('booking-date');
    const elSlotsContainerWrapper = document.getElementById('slots-container-wrapper');
    const elAvailableSlotsGrid = document.getElementById('available-slots-grid');
    const elBtnConfirmBooking = document.getElementById('btn-confirm-booking');

    const elBookingSuccessView = document.getElementById('booking-success-view');
    const elCalendarLinkBtn = document.getElementById('calendar-link-btn');

    let selectedBookingSlot = null;

    // --- Step Lock Feedback System Helpers ---
    const isStaff = () => {
        return state.currentUser && ['ADMIN', 'SURVEYOR', 'SALES'].includes(state.currentUser.role);
    };

    const unlockAuthStep = () => {
        if (isStaff()) return;
        if (elAuthSection && elAuthSection.classList.contains('locked')) {
            elAuthSection.classList.remove('locked');
            elAuthSection.classList.add('unlocked');
            console.log('[StepLock] Step 4 Unlocked!');
        }
    };

    const unlockBookingStep = () => {
        if (isStaff()) return;
        if (elBookingSection && elBookingSection.classList.contains('locked')) {
            elBookingSection.classList.remove('locked');
            elBookingSection.classList.add('unlocked');
            console.log('[StepLock] Step 5 Unlocked!');
            setTimeout(() => {
                elBookingSection.scrollIntoView({ behavior: 'smooth' });
            }, 300);
        }
    };

    // --- Ingest URL Parameters & Init ---
    const parseUrlParams = () => {
        const urlParams = new URLSearchParams(window.location.search);
        const panels = parseInt(urlParams.get('panels'), 10);
        const wattage = parseInt(urlParams.get('wattage'), 10);
        const email = urlParams.get('email');

        if (!isNaN(panels) && panels >= 4) {
            state.panelCount = panels;
        }
        if (!isNaN(wattage)) {
            // Store wattage directly - we will resolve it to the closest catalog match dynamically
            state.panelWattage = wattage;
        }
        if (email && email.includes('@')) {
            elAuthEmailInput.value = email;
        }
    };

    // --- Promotional Deals Helpers & State ---
    window.activeDeal = null;

    const updateDealStep4Labels = (isDeal, deal = null) => {
        const elStep4Text = document.getElementById('step4-heading-text');
        const elBtnSave = document.getElementById('btn-save-current-config');
        const elName = document.getElementById('save-config-name');
        const elNotes = document.getElementById('save-config-notes');

        if (isDeal && deal) {
            if (elStep4Text) elStep4Text.textContent = '4. Save Deal & Verify Email';
            if (elBtnRequestOtp) elBtnRequestOtp.textContent = 'Email Me My Deal & Save Setup';
            if (elBtnSave) elBtnSave.textContent = 'Save Deal Setup';
            if (elName && !elName.value) elName.value = deal.deal_name;
            if (elNotes && !elNotes.value) elNotes.value = deal.details || 'Promotional Deal Bundle. Available subject to hardware availability.';
        } else {
            if (elStep4Text) elStep4Text.textContent = '4. Save Quote & Verify Email';
            if (elBtnRequestOtp) elBtnRequestOtp.textContent = 'Email Me My Quote & Save Setup';
            if (elBtnSave) elBtnSave.textContent = 'Save Solar Setup';
        }
    };

    const triggerCustomizationAlert = () => {
        if (!window.activeDeal) return;
        const dealName = window.activeDeal.deal_name;
        window.activeDeal = null;
        updateDealStep4Labels(false);

        const elAlert = document.getElementById('deal-customization-alert');
        const elAlertMsg = document.getElementById('deal-customization-alert-msg');
        if (elAlert && elAlertMsg) {
            elAlertMsg.innerHTML = `<strong>Note:</strong> Customizing hardware components removes the promotional bundle discount for "<strong>${escapeHtml(dealName)}</strong>". Your setup has reverted to standard custom pricing.`;
            elAlert.style.display = 'block';
            elAlert.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            setTimeout(() => {
                if (elAlert) elAlert.style.display = 'none';
            }, 8000);
        }
    };

    const checkAndApplyDealParam = async () => {
        const urlParams = new URLSearchParams(window.location.search);
        const dealParam = urlParams.get('deal');
        if (!dealParam) return;

        try {
            const res = await fetch('/api/deals');
            if (!res.ok) return;
            const data = await res.json();
            const deals = data.deals || [];
            const cleanTarget = dealParam.trim().toLowerCase();
            const matchingDeal = deals.find(d => 
                d.deal_id.toLowerCase() === cleanTarget || 
                d.deal_name.toLowerCase().includes(cleanTarget)
            );

            if (matchingDeal) {
                console.log('[Deals] Applying promotional deal bundle:', matchingDeal);
                window.activeDeal = matchingDeal;

                state.panelCount = matchingDeal.panel_count;
                state.panelWattage = matchingDeal.panel_wattage || 530;
                state.inverterCount = 1;
                state.inverterModel = matchingDeal.inverter_size || '5KVA';
                state.battery5kwhCount = matchingDeal.battery_5kwh_count || 0;
                state.battery15kwhCount = matchingDeal.battery_15kwh_count || 0;

                // Sync counter UI numbers
                if (elPanelsCount) elPanelsCount.textContent = state.panelCount;
                if (elInverterCount) elInverterCount.textContent = state.inverterCount;
                if (elBat5Count) elBat5Count.textContent = state.battery5kwhCount;
                if (elBat15Count) elBat15Count.textContent = state.battery15kwhCount;

                // Sync select dropdowns
                if (elPanelWattageSelect) {
                    const opt = Array.from(elPanelWattageSelect.options).find(o => parseInt(o.value, 10) === state.panelWattage);
                    if (opt) elPanelWattageSelect.value = state.panelWattage;
                }
                if (elInverterKvaSelect) {
                    const opt = Array.from(elInverterKvaSelect.options).find(o => o.value.toUpperCase() === state.inverterModel.toUpperCase());
                    if (opt) elInverterKvaSelect.value = opt.value;
                }

                updateDealStep4Labels(true, matchingDeal);
            }
        } catch (err) {
            console.error('[Deals] Error applying deal parameter:', err);
        }
    };

    // Safe stock lookup helper
    const getStockQty = (key) => {
        let item = pricingData[key];
        if (!item) {
            // Try substring lookup
            const upperKey = key.toUpperCase();
            const foundKey = Object.keys(pricingData).find(k => k.toUpperCase().includes(upperKey));
            if (foundKey) item = pricingData[foundKey];
        }
        if (!item) return 9999; // Fallback to practically unlimited
        
        const qtyRaw = item.Quantity !== undefined ? item.Quantity : item.quantity;
        if (qtyRaw === undefined || qtyRaw === '') return 9999;
        
        const qty = parseInt(qtyRaw, 10);
        return isNaN(qty) ? 9999 : qty;
    };

    // Render stock indicators inside select dropdowns and battery badges ENTIRELY dynamically
    const renderStockIndicators = () => {
        // Log catalog pricing dictionary for debugging purposes
        console.log('[Catalog Catalog] Raw pricing data dictionary received:', pricingData);

        // 1. DYNAMIC PANEL DROPDOWN POPULATION (BUILT ENTIRELY FROM SHEET DATA)
        const panelOptions = [];
        Object.keys(pricingData).forEach(key => {
            const item = pricingData[key];
            // Identify panels: contains 'W', starts with 'JINKO' or contains 'W' but not 'KWH'/'KVA'
            if (key.includes('W') && !key.includes('KWH') && !key.includes('KVA')) {
                const match = key.match(/(\d+)\s*W/i);
                if (match) {
                    const wattage = parseInt(match[1], 10);
                    panelOptions.push({
                        val: wattage,
                        label: item.Description || item.description || item.component_name || `Jinko ${wattage}W Premium Solar Panel`,
                        key: key
                    });
                }
            }
        });

        // Sort panel options ascending by panel wattage
        panelOptions.sort((a, b) => a.val - b.val);

        // Clear select element and populate
        elPanelWattageSelect.innerHTML = '';
        panelOptions.forEach(p => {
            const qty = getStockQty(p.key);
            const opt = document.createElement('option');
            opt.value = p.val;

            if (qty === 0) {
                opt.textContent = `${p.label} [Out of Stock]`;
                opt.disabled = true;
            } else if (qty <= 10) {
                opt.textContent = `${p.label} [Limited Stock]`;
            } else {
                opt.textContent = p.label;
            }
            elPanelWattageSelect.appendChild(opt);
        });

        // Safety match: if url parameter wattage doesn't exist in the catalog, default to the first available non-disabled option
        const availablePanelVals = panelOptions.map(p => p.val);
        if (!availablePanelVals.includes(state.panelWattage)) {
            const firstAvailable = panelOptions.find(p => getStockQty(p.key) > 0);
            state.panelWattage = firstAvailable ? firstAvailable.val : (panelOptions[0] ? panelOptions[0].val : 530);
        }
        elPanelWattageSelect.value = state.panelWattage;

        // 2. DYNAMIC INVERTER DROPDOWN POPULATION (BUILT ENTIRELY FROM SHEET DATA)
        const inverterOptions = [];
        Object.keys(pricingData).forEach(key => {
            const item = pricingData[key];
            if (key.includes('KVA')) {
                const match = key.match(/(\d+)\s*KVA/i);
                const kvaSize = match ? parseInt(match[1], 10) : 0;
                inverterOptions.push({
                    val: key, // e.g. '5KVA'
                    kva: kvaSize,
                    label: item.Description || item.description || item.component_name || `${key} Hybrid Smart Inverter`,
                    key: key
                });
            }
        });

        // Sort inverters by KVA size ascending
        inverterOptions.sort((a, b) => a.kva - b.kva);

        // Clear inverter select and populate
        elInverterKvaSelect.innerHTML = '';
        inverterOptions.forEach(inv => {
            const qty = getStockQty(inv.val);
            const opt = document.createElement('option');
            opt.value = inv.val;

            if (qty === 0) {
                opt.textContent = `${inv.label} [Out of Stock]`;
                opt.disabled = true;
            } else if (qty <= 10) {
                opt.textContent = `${inv.label} [Limited Stock]`;
            } else {
                opt.textContent = inv.label;
            }
            elInverterKvaSelect.appendChild(opt);
        });
        elInverterKvaSelect.value = state.inverterModel;

        // 2b. DYNAMIC ADMIN INVOICE EDITOR INVERTER DROPDOWN POPULATION (FROM SAME SHEET DATA)
        const elEditInverterModel = document.getElementById('edit-inverter-model');
        if (elEditInverterModel) {
            elEditInverterModel.innerHTML = '';
            inverterOptions.forEach(inv => {
                const qty = getStockQty(inv.val);
                const opt = document.createElement('option');
                opt.value = inv.val;

                if (qty === 0) {
                    opt.textContent = `${inv.label} [Out of Stock]`;
                    opt.disabled = true;
                } else if (qty <= 10) {
                    opt.textContent = `${inv.label} [Limited Stock]`;
                } else {
                    opt.textContent = inv.label;
                }
                elEditInverterModel.appendChild(opt);
            });
        }

        // 2c. DYNAMIC CREATE CUSTOM PROPOSAL INVERTER DROPDOWN POPULATION (FROM SAME SHEET DATA)
        const elPropInverterModel = document.getElementById('prop-inverter-model');
        if (elPropInverterModel) {
            elPropInverterModel.innerHTML = '';
            inverterOptions.forEach(inv => {
                const qty = getStockQty(inv.val);
                const opt = document.createElement('option');
                opt.value = inv.val;

                if (qty === 0) {
                    opt.textContent = `${inv.label} [Out of Stock]`;
                    opt.disabled = true;
                } else if (qty <= 10) {
                    opt.textContent = `${inv.label} [Limited Stock]`;
                } else {
                    opt.textContent = inv.label;
                }
                elPropInverterModel.appendChild(opt);
            });
        }

        // 3. DYNAMIC BATTERY STATUS BADGES POPULATION (Step 3)
        const renderBadge = (element, key) => {
            const qty = getStockQty(key);
            if (qty === 0) {
                element.className = 'stock-badge-out';
                element.textContent = 'Out of Stock';
            } else if (qty <= 10) {
                element.className = 'stock-badge-limited';
                element.textContent = 'Limited Stock';
            } else {
                element.className = '';
                element.textContent = '';
            }
        };

        renderBadge(elBat5StockBadge, '5KWH');
        renderBadge(elBat15StockBadge, '15KWH');
    };

    // Enforce Inverter Locking Rules
    const enforceInverterLimits = () => {
        const pv_kWp = (state.panelCount * state.panelWattage) / 1000;
        
        // Define minimum requirements
        let minInverterModel = '5KVA';
        let minInverterCount = 1;

        if (pv_kWp <= 5.0) {
            minInverterModel = '5KVA';
            minInverterCount = 1;
        } else if (pv_kWp <= 6.0) {
            minInverterModel = '6KVA';
            minInverterCount = 1;
        } else if (pv_kWp <= 12.0) {
            minInverterModel = '6KVA';
            minInverterCount = 2;
        } else if (pv_kWp <= 18.0) {
            minInverterModel = '6KVA';
            minInverterCount = 3;
        } else {
            minInverterModel = '12KVA';
            minInverterCount = Math.ceil(pv_kWp / 12.0);
        }

        // Apply Inverter Rules: Auto-escalate if current selection is below requirement
        const getInverterPower = (model, count) => {
            const size = parseInt(model, 10);
            return size * count;
        };

        const currentPower = getInverterPower(state.inverterModel, state.inverterCount);
        const reqPower = getInverterPower(minInverterModel, minInverterCount);

        if (currentPower < reqPower) {
            state.inverterModel = minInverterModel;
            state.inverterCount = minInverterCount;
        }

        // Disable options or values below safety guidelines
        elInverterKvaSelect.value = state.inverterModel;
        elInverterCount.textContent = state.inverterCount;

        // Display lockout warnings
        elInverterLockBanner.innerHTML = `
            <i class="fas fa-lock"></i>
            <span>Inverter capacity is auto-locked to a minimum of <strong>${minInverterCount} x ${minInverterModel}</strong> (${reqPower}KVA) to safely support your <strong>${pv_kWp.toFixed(2)} kWp</strong> solar array.</span>
        `;
    };

    // Calculate Custom pricing via Backend
    const recalculateCustom = async () => {
        // Enforce inverter safety rules first
        enforceInverterLimits();

        // Update step UI values
        elPanelsCount.textContent = state.panelCount;
        elPanelWattageSelect.value = state.panelWattage;
        const pv_kWp = (state.panelCount * state.panelWattage) / 1000;
        elSolarArrayKWpBadge.textContent = `${pv_kWp.toFixed(2)} kWp System`;

        elBat5Count.textContent = state.battery5kwhCount;
        elBat15Count.textContent = state.battery15kwhCount;
        elTotalStorageVal.textContent = `${(state.battery5kwhCount * 5) + (state.battery15kwhCount * 15)} kWh`;

        try {
            const response = await fetch('/api/calculate-custom', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ specs: state })
            });

            if (!response.ok) throw new Error('Failed to recalculate configurations.');

            const data = await response.json();
            state.calculatedResult = data;

            // Render Summary Sidebar Card
            elSummaryPv.textContent = `${data.systemMetrics.pv_kWp.toFixed(2)} kWp`;
            elSummaryPanels.textContent = `${data.specs.panelCount} x ${data.specs.panelWattage}W`;
            elSummaryInverter.textContent = `${data.specs.inverterCount} x ${data.specs.inverterModel}`;
            elSummaryBattery.textContent = `${data.backupPerformance.total_storage_kWh} kWh`;
            elSummaryGeneration.textContent = `${data.systemMetrics.daily_generation_kWh.toFixed(2)} kWh`;
            elSummaryNightload.textContent = `${data.backupPerformance.reliable_night_load_watts.toLocaleString('en-NG')} Watts`;

            const elAcReliableLoadVal = document.getElementById('ac-reliable-load-val');
            if (elAcReliableLoadVal && data.backupPerformance) {
                elAcReliableLoadVal.textContent = `${Math.round(data.backupPerformance.reliable_night_load_watts).toLocaleString('en-NG')} Watts`;
            }

            elSummaryHwPrice.textContent = `₦${Math.round(data.pricing.hardwareTotalNgn).toLocaleString('en-NG')}`;
            elSummaryServicePrice.textContent = `₦${Math.round(data.pricing.serviceChargeNgn).toLocaleString('en-NG')}`;
            
            const totalNgn = Math.round(data.pricing.totalCapExNgn);
            const rate = data.pricing.usdRate;

            const elDealSummaryBanner = document.getElementById('deal-summary-banner');
            const elDealBannerTitle = document.getElementById('deal-banner-title');
            const elDealBannerDetails = document.getElementById('deal-banner-details');
            const elDealOriginalPrice = document.getElementById('deal-original-price');
            const elDealDiscountBadge = document.getElementById('deal-discount-badge');
            const elDealTermsNote = document.getElementById('deal-terms-note');

            if (window.activeDeal) {
                const deal = window.activeDeal;
                const standardNgn = totalNgn;
                const dealNgn = deal.deal_price_ngn;
                const discountNgn = Math.max(0, standardNgn - dealNgn);
                const discountPercent = standardNgn > 0 ? Math.round((discountNgn / standardNgn) * 100) : 0;
                const dealUsd = rate ? Math.round(dealNgn / rate) : Math.round(dealNgn / 1400);

                if (elDealSummaryBanner) {
                    elDealSummaryBanner.style.display = 'block';
                    if (elDealBannerTitle) elDealBannerTitle.textContent = `Deal Applied: ${deal.deal_name}`;
                    if (elDealBannerDetails) elDealBannerDetails.textContent = deal.details || 'Pre-packaged promotional solar bundle';
                }

                if (elDealOriginalPrice) {
                    elDealOriginalPrice.style.display = 'block';
                    elDealOriginalPrice.innerHTML = `Standard CapEx: <del>₦${standardNgn.toLocaleString('en-NG')}</del>`;
                }

                elSummaryTotal.textContent = `₦${dealNgn.toLocaleString('en-NG')}`;
                if (elSummaryTotalUsd) {
                    elSummaryTotalUsd.textContent = `(≈ $${dealUsd.toLocaleString('en-US')})`;
                }

                if (elDealDiscountBadge) {
                    elDealDiscountBadge.style.display = 'block';
                    elDealDiscountBadge.innerHTML = `<span class="metric-badge" style="background-color: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0;"><i class="fas fa-tags"></i> Save ${discountPercent}% (₦${discountNgn.toLocaleString('en-NG')} off)</span>`;
                }

                if (elDealTermsNote) {
                    elDealTermsNote.style.display = 'block';
                }
            } else {
                if (elDealSummaryBanner) elDealSummaryBanner.style.display = 'none';
                if (elDealOriginalPrice) elDealOriginalPrice.style.display = 'none';
                if (elDealDiscountBadge) elDealDiscountBadge.style.display = 'none';
                if (elDealTermsNote) elDealTermsNote.style.display = 'none';

                elSummaryTotal.textContent = `₦${totalNgn.toLocaleString('en-NG')}`;
                if (rate) {
                    const totalUsd = Math.round(totalNgn / rate);
                    elSummaryTotalUsd.textContent = `(≈ $${totalUsd.toLocaleString('en-US')})`;
                }
            }

            // Sync share links
            updateShareLinks(data);

            // Render AC Advisor Section
            if (elAcAdvisorContainer && data.powerProfile && data.powerProfile.acAdvisory) {
                elAcAdvisorContainer.innerHTML = '';
                let hasCaveats = false;
                let renderedAny = false;
                const acModels = ['1HP', '2HP', '3HP'];
                
                acModels.forEach(modelKey => {
                    const acInfo = data.powerProfile.acAdvisory[modelKey];
                    if (!acInfo) return;

                    // Skip insufficient models completely!
                    if (acInfo.status === 'insufficient') return;

                    renderedAny = true;
                    let badgeColor = '';
                    let badgeBg = '';
                    let borderColor = '';

                    if (acInfo.status === 'comfortable') {
                        badgeColor = '#065f46';
                        badgeBg = '#ecfdf5';
                        borderColor = '#10b981';
                    } else if (acInfo.status === 'caveats') {
                        badgeColor = '#78350f';
                        badgeBg = '#fef3c7';
                        borderColor = '#f59e0b';
                        hasCaveats = true;
                    }

                    const card = document.createElement('div');
                    card.style.backgroundColor = '#fafbfb';
                    card.style.border = '1px solid #e2e8f0';
                    card.style.borderRadius = '8px';
                    card.style.padding = '0.75rem 1rem';
                    card.style.borderLeft = `4px solid ${borderColor}`;
                    card.style.boxShadow = '0 1px 2px rgba(0,0,0,0.01)';
                    
                    card.innerHTML = `
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem; flex-wrap: wrap; gap: 0.5rem;">
                            <span style="font-weight: 700; color: #131313; font-size: 0.9rem;">${modelKey} Inverter AC</span>
                            <span style="display: inline-block; font-size: 0.75rem; font-weight: 700; padding: 0.2rem 0.6rem; border-radius: 12px; color: ${badgeColor}; background-color: ${badgeBg}; border: 1px solid ${borderColor}; text-transform: uppercase;">
                                ${escapeHtml(acInfo.statusLabel)}
                            </span>
                        </div>
                        <p style="margin: 0; font-size: 0.8rem; color: #474848; line-height: 1.4;">${escapeHtml(acInfo.advice)}</p>
                    `;
                    elAcAdvisorContainer.appendChild(card);
                });

                if (!renderedAny) {
                    const lockCard = document.createElement('div');
                    lockCard.style.backgroundColor = '#fafbfb';
                    lockCard.style.border = '1px solid #e2e8f0';
                    lockCard.style.borderRadius = '8px';
                    lockCard.style.padding = '0.75rem 1rem';
                    lockCard.style.borderLeft = '4px solid #f87171';
                    lockCard.style.boxShadow = '0 1px 2px rgba(0,0,0,0.01)';
                    lockCard.innerHTML = `
                        <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.35rem;">
                            <i class="fas fa-lock" style="color: #ef4444;"></i>
                            <span style="font-weight: 700; color: #131313; font-size: 0.9rem;">AC Support Locked</span>
                        </div>
                        <p style="margin: 0; font-size: 0.8rem; color: #474848; line-height: 1.4;">Running an air conditioner overnight requires larger storage and solar capacity. Add more battery modules in Step 3 to unlock AC runtime advice.</p>
                    `;
                    elAcAdvisorContainer.appendChild(lockCard);
                }

                if (elAcSurveyorCta) {
                    if (hasCaveats) {
                        elAcSurveyorCta.style.display = 'block';
                    } else {
                        elAcSurveyorCta.style.display = 'none';
                    }
                }
            }

            // Unlock Step 4 (Save Quote & Verify Email) as soon as customization is active
            unlockAuthStep();

        } catch (err) {
            console.error('[Recalculate] Failed to load custom breakdown:', err);
        }
    };

    // Update social sharing links dynamically
    const updateShareLinks = (data) => {
        const specs = data.specs;
        const configParams = `panels=${specs.panelCount}&wattage=${specs.panelWattage}&inverters=${specs.inverterCount}&invModel=${specs.inverterModel}&battery5=${specs.battery5kwhCount}&battery15=${specs.battery15kwhCount}`;
        const shareUrl = encodeURIComponent(`https://swiphtgreen.com/configure.html?${configParams}`);
        const shareMessage = encodeURIComponent(`☀️ Check out my customized SwiphtGreen Solar Configuration! It generates ${data.systemMetrics.daily_generation_kWh}kWh/day with a ${data.backupPerformance.total_storage_kWh}kWh battery bank: `);

        elShareWhatsapp.href = `https://api.whatsapp.com/send?text=${shareMessage}${shareUrl}`;
        elShareTelegram.href = `https://t.me/share/url?url=${shareUrl}&text=${shareMessage}`;
        elShareTwitter.href = `https://x.com/intent/tweet?url=${shareUrl}&text=${shareMessage}`;
        elShareFacebook.href = `https://www.facebook.com/sharer/sharer.php?u=${shareUrl}`;
    };

    // Setup counter button interactions
    const setupControls = () => {
        // Solar Panels
        elPanelsDec.addEventListener('click', () => {
            triggerCustomizationAlert();
            if (state.panelCount > 4) {
                state.panelCount--;
                elPanelsStockWarning.style.display = 'none'; // Clear warning
                recalculateCustom();
            }
        });
        elPanelsInc.addEventListener('click', () => {
            triggerCustomizationAlert();
            const maxStock = getStockQty(state.panelWattage.toString());
            if (state.panelCount >= maxStock) {
                elPanelsStockWarning.textContent = `Only ${maxStock} units available in stock.`;
                elPanelsStockWarning.style.display = 'block';
                return; // Enforce stock limit
            }
            if (state.panelCount < 100) {
                state.panelCount++;
                elPanelsStockWarning.style.display = 'none';
                recalculateCustom();
            }
        });
        elPanelWattageSelect.addEventListener('change', (e) => {
            triggerCustomizationAlert();
            state.panelWattage = parseInt(e.target.value, 10);
            elPanelsStockWarning.style.display = 'none';
            // If current panelCount exceeds new wattage stock limit, pull it down to maximum available
            const maxStock = getStockQty(state.panelWattage.toString());
            if (state.panelCount > maxStock) {
                state.panelCount = maxStock;
                elPanelsStockWarning.textContent = `Adjusted to maximum available stock (${maxStock} units).`;
                elPanelsStockWarning.style.display = 'block';
            }
            recalculateCustom();
        });

        // Inverter
        elInverterDec.addEventListener('click', () => {
            triggerCustomizationAlert();
            if (state.inverterCount > 1) {
                // Check if downgrade is safe
                const pv_kWp = (state.panelCount * state.panelWattage) / 1000;
                const size = parseInt(state.inverterModel, 10);
                const projectedPower = size * (state.inverterCount - 1);
                
                // Rules enforce pv_kWp cannot exceed inverter power capacity
                if (pv_kWp <= projectedPower || (state.inverterModel === '6KVA' && pv_kWp <= (state.inverterCount - 1) * 6)) {
                    state.inverterCount--;
                    elInvertersStockWarning.style.display = 'none';
                    recalculateCustom();
                } else {
                    alert('Cannot reduce inverter quantity: current solar array size requires a larger inverter system to operate safely.');
                }
            }
        });
        elInverterInc.addEventListener('click', () => {
            triggerCustomizationAlert();
            const maxStock = getStockQty(state.inverterModel);
            if (state.inverterCount >= maxStock) {
                elInvertersStockWarning.textContent = `Only ${maxStock} units available in stock.`;
                elInvertersStockWarning.style.display = 'block';
                return;
            }
            if (state.inverterCount < 10) {
                state.inverterCount++;
                elInvertersStockWarning.style.display = 'none';
                recalculateCustom();
            }
        });
        elInverterKvaSelect.addEventListener('change', (e) => {
            triggerCustomizationAlert();
            state.inverterModel = e.target.value;
            elInvertersStockWarning.style.display = 'none';
            
            // Adjust if current quantity exceeds stock limit of the new model
            const maxStock = getStockQty(state.inverterModel);
            if (state.inverterCount > maxStock) {
                state.inverterCount = maxStock;
                elInvertersStockWarning.textContent = `Adjusted to maximum available stock (${maxStock} units).`;
                elInvertersStockWarning.style.display = 'block';
            }
            recalculateCustom();
        });

        // Batteries 5kWh
        elBat5Dec.addEventListener('click', () => {
            triggerCustomizationAlert();
            if (state.battery5kwhCount > 0) {
                state.battery5kwhCount--;
                elBat5StockWarning.style.display = 'none';
                recalculateCustom();
            }
        });
        elBat5Inc.addEventListener('click', () => {
            triggerCustomizationAlert();
            const maxStock = getStockQty('5KWH');
            if (state.battery5kwhCount >= maxStock) {
                elBat5StockWarning.textContent = `Only ${maxStock} units available in stock.`;
                elBat5StockWarning.style.display = 'block';
                return;
            }
            if (state.battery5kwhCount < 20) {
                state.battery5kwhCount++;
                elBat5StockWarning.style.display = 'none';
                
                // Zero-out 15kWh batteries because user cannot use 5kWh and 15kWh together
                if (state.battery15kwhCount > 0) {
                    state.battery15kwhCount = 0;
                    elBat15StockWarning.style.display = 'none';
                }
                
                recalculateCustom();
            }
        });

        // Batteries 15kWh
        elBat15Dec.addEventListener('click', () => {
            triggerCustomizationAlert();
            if (state.battery15kwhCount > 0) {
                state.battery15kwhCount--;
                elBat15StockWarning.style.display = 'none';
                recalculateCustom();
            }
        });
        elBat15Inc.addEventListener('click', () => {
            triggerCustomizationAlert();
            const maxStock = getStockQty('15KWH');
            if (state.battery15kwhCount >= maxStock) {
                elBat15StockWarning.textContent = `Only ${maxStock} units available in stock.`;
                elBat15StockWarning.style.display = 'block';
                return;
            }
            if (state.battery15kwhCount < 10) {
                state.battery15kwhCount++;
                elBat15StockWarning.style.display = 'none';
                
                // Zero-out 5kWh batteries because user cannot use 5kWh and 15kWh together
                if (state.battery5kwhCount > 0) {
                    state.battery5kwhCount = 0;
                    elBat5StockWarning.style.display = 'none';
                }
                
                recalculateCustom();
            }
        });
    };

    // --- Authentication Workflow ---
    const showAuthAlert = (msg, type = 'error', isModal = false) => {
        const alertBox = isModal ? document.getElementById('modal-auth-alert') : elAuthAlert;
        alertBox.textContent = msg;
        alertBox.className = `alert alert-${type === 'error' ? 'error' : 'success'}`;
        alertBox.style.display = 'flex';
    };

    const requestOtp = async (isModal = false) => {
        const emailInput = isModal ? document.getElementById('modal-auth-email-input') : elAuthEmailInput;
        const btnRequest = isModal ? document.getElementById('btn-modal-request-otp') : elBtnRequestOtp;
        const emailView = isModal ? document.getElementById('modal-auth-email-view') : elAuthEmailView;
        const otpView = isModal ? document.getElementById('modal-auth-otp-view') : elAuthOtpView;
        const sentEmailPlaceholder = isModal ? document.getElementById('modal-sent-email-placeholder') : elSentEmailPlaceholder;
        const alertBox = isModal ? document.getElementById('modal-auth-alert') : elAuthAlert;

        const email = emailInput.value.trim();
        if (!email || !email.includes('@')) {
            showAuthAlert('Please enter a valid email address.', 'error', isModal);
            return;
        }

        let phone = '';
        if (!isModal) {
            const phoneInput = document.getElementById('auth-phone-input');
            phone = phoneInput ? phoneInput.value.trim() : '';
            if (!phone) {
                showAuthAlert('Phone number is mandatory for user registration.', 'error', isModal);
                return;
            }
            const cleanPhone = phone.replace(/[^0-9+]/g, '');
            if (cleanPhone.length < 8) {
                showAuthAlert('Please enter a valid phone number (at least 8 digits).', 'error', isModal);
                return;
            }
        }

        btnRequest.disabled = true;
        btnRequest.textContent = 'Sending code...';

        try {
            const payload = { email };
            if (phone) payload.phone = phone;

            const response = await fetch('/api/auth/request-otp', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Failed to request code.');
            }

            sentEmailPlaceholder.textContent = email;
            emailView.style.display = 'none';
            otpView.style.display = 'block';
            alertBox.style.display = 'none';

            // Auto-focus first OTP field
            const fields = isModal ? document.querySelectorAll('.modal-otp-field') : elOtpFields;
            if (fields.length > 0) fields[0].focus();

        } catch (err) {
            showAuthAlert(err.message, 'error', isModal);
            btnRequest.disabled = false;
            btnRequest.textContent = isModal ? 'Request Secure Access Code' : 'Email Me My Quote & Save Setup';
        }
    };

    const verifyOtp = async (isModal = false) => {
        const emailInput = isModal ? document.getElementById('modal-auth-email-input') : elAuthEmailInput;
        const btnVerify = isModal ? document.getElementById('btn-modal-verify-otp') : elBtnVerifyOtp;
        const otpView = isModal ? document.getElementById('modal-auth-otp-view') : elAuthOtpView;
        const alertBox = isModal ? document.getElementById('modal-auth-alert') : elAuthAlert;
        const fields = isModal ? document.querySelectorAll('.modal-otp-field') : elOtpFields;

        const email = emailInput.value.trim();
        let code = '';
        fields.forEach(field => {
            code += field.value;
        });

        if (code.length < 6) {
            showAuthAlert('Please enter the complete 6-digit access code.', 'error', isModal);
            return;
        }

        btnVerify.disabled = true;
        btnVerify.textContent = 'Verifying code...';

        try {
            const response = await fetch('/api/auth/verify-otp', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    email, 
                    code,
                    config: null
                })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Verification failed.');
            }

            // OTP Verified Successfully!
            state.currentUser = { email: data.email, role: data.role, firstName: data.firstName || '' };
            elLoggedEmailPlaceholder.textContent = data.email;

            otpView.style.display = 'none';
            alertBox.style.display = 'none';

            // Sync Step 4 configurator views immediately regardless of source
            elAuthEmailView.style.display = 'none';
            elAuthOtpView.style.display = 'none';
            elAuthSuccessView.style.display = 'block';

            // Dynamic Unlocking step transition to Booking
            unlockBookingStep();

            // Load saved configurations and surveys
            await loadPortalData(state.currentUser);

            if (isModal) {
                closeLoginModal();
                // Redirect/Scroll dynamically to the newly unlocked dashboard or admin view
                const dashboardSec = document.getElementById('dashboard-section');
                const adminSec = document.getElementById('admin-section');
                const targetSec = (data.role === 'ADMIN' || data.role === 'SURVEYOR' || data.role === 'SALES') ? adminSec : dashboardSec;
                if (targetSec) {
                    setTimeout(() => {
                        targetSec.scrollIntoView({ behavior: 'smooth' });
                    }, 100);
                }
            }

        } catch (err) {
            showAuthAlert(err.message, 'error', isModal);
            btnVerify.disabled = false;
            btnVerify.textContent = isModal ? 'Confirm & Log In' : 'Verify & Access Portal';
            
            // Clear OTP fields on error
            fields.forEach(field => { field.value = ''; });
            if (fields.length > 0) fields[0].focus();
        }
    };

    // Modal Window Controls
    const elBtnCloseLoginModal = document.getElementById('btn-close-login-modal');
    const elLoginModal = document.getElementById('login-modal');

    const openLoginModal = () => {
        if (elLoginModal) {
            document.getElementById('modal-auth-email-input').value = '';
            document.getElementById('modal-auth-email-view').style.display = 'block';
            document.getElementById('modal-auth-otp-view').style.display = 'none';
            document.getElementById('modal-auth-alert').style.display = 'none';
            document.querySelectorAll('.modal-otp-field').forEach(f => f.value = '');
            
            elLoginModal.style.display = 'flex';
            document.body.style.overflow = 'hidden';
        }
    };

    const closeLoginModal = () => {
        if (elLoginModal) {
            elLoginModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
    };

    if (elBtnCloseLoginModal) {
        elBtnCloseLoginModal.addEventListener('click', (e) => {
            e.preventDefault();
            closeLoginModal();
        });
    }

    window.addEventListener('click', (e) => {
        if (e.target === elLoginModal) {
            closeLoginModal();
        }
    });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && elLoginModal && elLoginModal.style.display === 'flex') {
            closeLoginModal();
        }
    });

    // OTP Inputs Forwarding Focus logic (Step 4 & Modal)
    const setupOtpForwarding = (fieldsList) => {
        fieldsList.forEach((field, idx) => {
            field.addEventListener('input', (e) => {
                const val = e.target.value;
                if (val && idx < fieldsList.length - 1) {
                    fieldsList[idx + 1].focus();
                }
            });

            field.addEventListener('keydown', (e) => {
                if (e.key === 'Backspace' && !field.value && idx > 0) {
                    fieldsList[idx - 1].focus();
                }
            });
        });
    };

    setupOtpForwarding(elOtpFields);
    setupOtpForwarding(document.querySelectorAll('.modal-otp-field'));

    // Step 4 Inline Request/Verify Listeners
    elBtnRequestOtp.addEventListener('click', () => requestOtp(false));
    elBtnVerifyOtp.addEventListener('click', () => verifyOtp(false));
    elResendOtpLink.addEventListener('click', (e) => {
        e.preventDefault();
        requestOtp(false);
    });

    // Modal Request/Verify Listeners
    const elBtnModalRequestOtp = document.getElementById('btn-modal-request-otp');
    if (elBtnModalRequestOtp) elBtnModalRequestOtp.addEventListener('click', () => requestOtp(true));

    const elBtnModalVerifyOtp = document.getElementById('btn-modal-verify-otp');
    if (elBtnModalVerifyOtp) elBtnModalVerifyOtp.addEventListener('click', () => verifyOtp(true));

    const elModalResendOtpLink = document.getElementById('modal-resend-otp-link');
    if (elModalResendOtpLink) elModalResendOtpLink.addEventListener('click', (e) => {
        e.preventDefault();
        requestOtp(true);
    });

    // Check Current Session Status on Load
    const checkSession = async () => {
        try {
            const response = await fetch('/api/auth/me');
            if (response.ok) {
                const data = await response.json();
                if (data.authenticated) {
                    state.currentUser = { email: data.email, role: data.role, firstName: data.firstName || '' };
                    elLoggedEmailPlaceholder.textContent = data.email;
                    elAuthEmailView.style.display = 'none';
                    elAuthSuccessView.style.display = 'block';
                    
                    // Unlock both Step 4 and Step 5 immediately on active session detection
                    unlockAuthStep();
                    unlockBookingStep();

                    // Load saved configurations and surveys
                    loadPortalData(state.currentUser);
                }
            }
        } catch (err) {
            console.error('[SessionCheck] Auth status failed:', err);
        }
    };

    // --- Google Calendar Booking Workflow ---
    const showBookingAlert = (msg, type = 'error') => {
        elBookingAlert.textContent = msg;
        elBookingAlert.className = `alert alert-${type === 'error' ? 'error' : 'success'}`;
        elBookingAlert.style.display = 'flex';
    };

    const loadAvailableSlots = async () => {
        const date = elBookingDate.value;
        if (!date) return;

        elAvailableSlotsGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; font-size: 0.9rem; color: var(--muted);"><i class="fas fa-spinner fa-spin"></i> Checking calendar slots...</div>';
        elSlotsContainerWrapper.style.display = 'block';
        elBtnConfirmBooking.disabled = true;
        selectedBookingSlot = null;

        try {
            const response = await fetch(`/api/booking/available-slots?date=${date}`);
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Failed to check availability.');
            }

            elAvailableSlotsGrid.innerHTML = '';
            const slots = data.slots || [];

            if (slots.length === 0) {
                elAvailableSlotsGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; font-size: 0.9rem; color: #991b1b; font-weight: 600;">No available slots on this day. Please select another date.</div>';
                return;
            }

            slots.forEach(slotIso => {
                const dateObj = new Date(slotIso);
                // Convert UTC start to WAT (Nigeria Time: UTC+1)
                const hours = (dateObj.getUTCHours() + 1) % 24;
                const formattedTime = `${hours > 12 ? hours - 12 : hours}:00 ${hours >= 12 ? 'PM' : 'AM'} WAT`;

                const btn = document.createElement('button');
                btn.className = 'slot-btn';
                btn.textContent = formattedTime;
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    // Deselect previous
                    document.querySelectorAll('.slot-btn').forEach(b => b.classList.remove('selected'));
                    btn.classList.add('selected');
                    selectedBookingSlot = slotIso;
                    elBtnConfirmBooking.disabled = false;
                });
                elAvailableSlotsGrid.appendChild(btn);
            });

        } catch (err) {
            showBookingAlert(err.message);
            elAvailableSlotsGrid.innerHTML = '';
        }
    };

    const confirmBooking = async () => {
        if (!selectedBookingSlot) return;

        let phone = '';
        const elPhoneWrapper = document.getElementById('booking-phone-wrapper');
        if (elPhoneWrapper && elPhoneWrapper.style.display === 'block') {
            const phoneInput = document.getElementById('booking-phone-input');
            phone = phoneInput ? phoneInput.value.trim() : '';
            if (!phone) {
                showBookingAlert('Phone number is mandatory to schedule a virtual survey.', 'error');
                return;
            }
            const cleanPhone = phone.replace(/[^0-9+]/g, '');
            if (cleanPhone.length < 8) {
                showBookingAlert('Please enter a valid phone number (at least 8 digits).', 'error');
                return;
            }
        }

        elBtnConfirmBooking.disabled = true;
        elBtnConfirmBooking.textContent = 'Submitting Request...';

        try {
            const modal = document.getElementById('survey-request-modal');
            const configId = modal ? modal.getAttribute('data-config-id') : null;
            if (!configId) throw new Error('No configuration ID found for this request.');

            // Extract just the date part (YYYY-MM-DD) for consistency
            const slotDateObj = new Date(selectedBookingSlot);
            const requestedDate = `${slotDateObj.getUTCFullYear()}-${String(slotDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(slotDateObj.getUTCDate()).padStart(2, '0')}`;

            const payload = {
                configId,
                requestedDate,
                requestedTimeSlot: selectedBookingSlot
            };
            if (phone) payload.phone = phone;

            const response = await fetch('/api/booking/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Request failed.');
            }

            if (phone && state.currentUser) {
                state.currentUser.phone = phone;
            }

            // Booking Success!
            const meetEl = document.getElementById('booking-success-meet-link');
            if (meetEl) {
                if (data.hangoutLink) {
                    meetEl.innerHTML = `
                        <div style="padding: 0.85rem; background: #ddfdf7; border: 1.5px solid #049f82; border-radius: 6px; text-align: center;">
                            <strong style="color: #049f82; display: block; margin-bottom: 0.35rem;"><i class="fas fa-video"></i> Your Google Meet Video Link:</strong>
                            <a href="${escapeHtml(data.hangoutLink)}" target="_blank" style="color: #049f82; font-weight: 700; word-break: break-all; text-decoration: underline;">
                                ${escapeHtml(data.hangoutLink)}
                            </a>
                        </div>
                    `;
                    meetEl.style.display = 'block';
                } else {
                    meetEl.style.display = 'none';
                }
            }

            elBookingFormView.style.display = 'none';
            elBookingSuccessView.style.display = 'block';
            elBookingAlert.style.display = 'none';

            await loadCustomerHistory();

        } catch (err) {
            showBookingAlert(err.message);
            elBtnConfirmBooking.disabled = false;
            elBtnConfirmBooking.textContent = 'Submit Request';
        }
    };

    // Date Bounds constraints: Enforce minimum date of tomorrow, maximum of 30 days out
    const setBookingDateConstraints = () => {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const maxDate = new Date();
        maxDate.setDate(maxDate.getDate() + 30);

        const formatDate = (d) => {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        };

        elBookingDate.min = formatDate(tomorrow);
        elBookingDate.max = formatDate(maxDate);
    };

    // Fetch master config which includes full dynamic hardware catalog pricing dictionary
    const loadConfig = async () => {
        try {
            // Retrieve entirely from hardware catalog endpoint
            const response = await fetch('/api/hardware-catalog');
            if (response.ok) {
                const catalog = await response.json();
                pricingData = catalog.pricing || {};
                
                // Dynamically populate select dropdown options & battery badges
                renderStockIndicators();
                
                // Adjust starting specs if initial values exceed newly fetched stock constraints
                const maxPanelStock = getStockQty(state.panelWattage.toString());
                if (state.panelCount > maxPanelStock) {
                    state.panelCount = maxPanelStock;
                }
            }
        } catch (err) {
            console.error('[LoadConfig] Failed to retrieve dynamic hardware catalog:', err);
        }
    };

    elBookingDate.addEventListener('change', loadAvailableSlots);
    elBtnConfirmBooking.addEventListener('click', confirmBooking);

    // --- Dashboard, Admin, and Invoice Editor Integration ---
    const updateHeaderLoginBtn = (user) => {
        const headerLoginBtn = document.getElementById('header-login-btn');
        if (!headerLoginBtn) return;

        if (user) {
            headerLoginBtn.textContent = 'Log Out';
            headerLoginBtn.classList.remove('btn-outline');
            headerLoginBtn.classList.add('btn-primary');
            headerLoginBtn.style.backgroundColor = '#991b1b';
            headerLoginBtn.style.color = '#fff';
            headerLoginBtn.style.borderColor = '#991b1b';
        } else {
            headerLoginBtn.textContent = 'Login / Register';
            headerLoginBtn.classList.remove('btn-primary');
            headerLoginBtn.classList.add('btn-outline');
            headerLoginBtn.style.backgroundColor = 'transparent';
            headerLoginBtn.style.color = 'var(--primary)';
            headerLoginBtn.style.borderColor = 'var(--primary)';
        }
    };

    const toggleConfiguratorVisibility = (show) => {
        document.querySelectorAll('.config-sections > .config-card').forEach(el => {
            if (el.id !== 'admin-section' && el.id !== 'dashboard-section') {
                el.style.display = show ? 'block' : 'none';
            }
        });
        const sidebar = document.querySelector('.summary-sidebar');
        if (sidebar) sidebar.style.display = show ? 'block' : 'none';
        
        const container = document.querySelector('.config-container');
        if (container) {
            container.style.gridTemplateColumns = show ? '' : '1fr';
        }
    };

    const openInvestmentBreakdownModal = (campaignName) => {
        const modal = document.getElementById('investment-breakdown-modal');
        if (!modal) return;

        // Reset to Tab 1 (Ledger View) as default
        const tabLedger = document.getElementById('breakdown-tab-ledger');
        const tabRules = document.getElementById('breakdown-tab-rules');
        const viewLedger = document.getElementById('breakdown-ledger-view');
        const viewRules = document.getElementById('breakdown-rules-view');

        if (tabLedger && tabRules && viewLedger && viewRules) {
            tabLedger.classList.add('active');
            tabRules.classList.remove('active');
            viewLedger.style.display = 'block';
            viewRules.style.display = 'none';
        }

        const titleEl = document.getElementById('breakdown-modal-title');
        if (titleEl) {
            titleEl.innerHTML = `<i class="fas fa-network-wired"></i> Investment Breakdown: <span style="color: #131313; font-weight: bold;">${escapeHtml(campaignName || 'General Summary')}</span>`;
        }

        const cleanNum = (val) => {
            if (!val) return 0;
            const cleaned = String(val).replace(/[^0-9.]/g, '');
            const num = parseFloat(cleaned);
            return isNaN(num) ? 0 : num;
        };

        // Filter ledger based on campaignName and Inv_ID presence
        const filteredLedger = activeAllBreakdowns.filter(item => {
            // "only display records with inv ID"
            const invIdVal = String(item.Inv_ID || item.inv_id || '').trim();
            if (!invIdVal) return false;

            if (campaignName) {
                const itemCamp = String(item['Investment Name'] || item['Investment_Name'] || '').trim().toLowerCase();
                const targetCamp = String(campaignName).trim().toLowerCase();
                return itemCamp === targetCamp;
            }
            return true;
        });

        // Render Ledger Table
        const ledgerBody = document.getElementById('breakdown-ledger-table-body');
        if (ledgerBody) {
            ledgerBody.innerHTML = '';
            if (filteredLedger.length === 0) {
                ledgerBody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 1.5rem; color: var(--muted);">No active co-investors found in this pool yet.</td></tr>`;
            } else {
                filteredLedger.forEach(item => {
                    const pledgedVal = cleanNum(item.Pledged || item.pledged || 0);
                    const investedVal = cleanNum(item.Invested || item.invested || 0);
                    const displayPledged = pledgedVal > 0 ? `₦${pledgedVal.toLocaleString('en-NG')}` : '₦0';
                    const displayInvested = investedVal > 0 ? `₦${investedVal.toLocaleString('en-NG')}` : '₦0';
                    const tr = document.createElement('tr');
                    tr.style.borderBottom = '1px solid var(--border-color)';
                    tr.innerHTML = `
                        <td style="padding: 0.75rem 1rem; font-weight: 600; color: var(--primary);">${escapeHtml(item.Inv_ID || item.inv_id || 'N/A')}</td>
                        <td style="padding: 0.75rem 1rem; color: var(--text-dark);">${escapeHtml(item.Name || item.name || 'N/A')}</td>
                        <td style="padding: 0.75rem 1rem; text-align: right; color: var(--muted);">${escapeHtml(displayPledged)}</td>
                        <td style="padding: 0.75rem 1rem; text-align: right; font-weight: 600; color: var(--text-dark);">${escapeHtml(displayInvested)}</td>
                        <td style="padding: 0.75rem 1rem; text-align: right;"><span class="metric-badge" style="margin-top: 0;">${escapeHtml(item.Profit_Share || item.profit_share || '0%')}</span></td>
                    `;
                    ledgerBody.appendChild(tr);
                });
            }
        }

        modal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    };

    const buildDeterministicRowKey = (prefix, id, extra1, extra2, idx) => {
        const clean = (val) => String(val || '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9_-]/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '');
        const idPart = clean(id) || 'no-id';
        const e1 = clean(extra1);
        const e2 = clean(extra2);
        return `${prefix}-${idPart}${e1 ? '-' + e1 : ''}${e2 ? '-' + e2 : ''}-${idx}`;
    };

    const renderInvestorDashboard = (invData) => {
        const container = document.getElementById('investments-list');
        if (!container) return;

        state.loadedInvestorData = invData;
        let html = '';

        // Save investment breakdowns globally
        activeAllBreakdowns = invData?.allBreakdowns || [];

        const cleanNum = (val) => {
            if (!val) return 0;
            const cleaned = String(val).replace(/[^0-9.]/g, '');
            const num = parseFloat(cleaned);
            return isNaN(num) ? 0 : num;
        };

        // Summaries
        let totalInvested = 0;
        let totalPledged = 0;
        let totalPaidOut = 0;

        (invData?.investments || []).forEach(i => {
            const val = cleanNum(i?.Invested || i?.invested || 0);
            totalInvested += val;
        });

        (invData?.pledges || []).forEach(p => {
            const val = cleanNum(p?.Pledge || p?.pledge || 0);
            totalPledged += val;
        });

        (invData?.payouts || []).forEach(p => {
            const val = cleanNum(p?.Amount || p?.amount || 0);
            totalPaidOut += val;
        });

        html += `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin-bottom: 2rem; width: 100%;">
                <div style="background-color: #fafbfb; border: 1px solid #ddfdf7; border-radius: 8px; padding: 1.25rem; text-align: center;">
                    <div style="font-size: 1.5rem; font-weight: 700; color: var(--primary);">₦${totalInvested.toLocaleString('en-NG')}</div>
                    <div style="font-size: 0.75rem; color: var(--muted); text-transform: uppercase; font-weight: 600; margin-top: 0.25rem;">Active Investments</div>
                </div>
                <div style="background-color: #fafbfb; border: 1px solid #ddfdf7; border-radius: 8px; padding: 1.25rem; text-align: center;">
                    <div style="font-size: 1.5rem; font-weight: 700; color: #b45309;">₦${totalPledged.toLocaleString('en-NG')}</div>
                    <div style="font-size: 0.75rem; color: var(--muted); text-transform: uppercase; font-weight: 600; margin-top: 0.25rem;">Pledged Capital</div>
                </div>
                <div style="background-color: #fafbfb; border: 1px solid #ddfdf7; border-radius: 8px; padding: 1.25rem; text-align: center;">
                    <div style="font-size: 1.5rem; font-weight: 700; color: #16a34a;">₦${totalPaidOut.toLocaleString('en-NG')}</div>
                    <div style="font-size: 0.75rem; color: var(--muted); text-transform: uppercase; font-weight: 600; margin-top: 0.25rem;">Total Paid Out</div>
                </div>
            </div>
        `;

        // Active Investments Ledger List
        html += `<h3 style="font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin-bottom: 1rem;"><i class="fas fa-wallet"></i> My Confirmed Investments</h3>`;
        const investmentsList = invData?.investments || [];
        if (investmentsList.length === 0) {
            html += `<p style="color: var(--muted); font-size: 0.9rem; margin-bottom: 2rem;">No active verified investment accounts at the moment. Fill out our pledge form to get started!</p>`;
        } else {
            html += `<div class="list-row-container" role="list">`;
            investmentsList.forEach((inv, index) => {
                try {
                    const invId = inv?.Inv_ID || inv?.inv_id || '';
                    const campaignName = inv?.['Investment Name'] || inv?.['Investment_Name'] || '';
                    const rawInvested = cleanNum(inv?.Invested || inv?.invested || 0);
                    const rowKey = buildDeterministicRowKey('cust-inv', invId, campaignName, rawInvested, index);
                    const isOpen = openCustomerInvestmentKeys.has(rowKey);
                    const displayInvested = rawInvested.toLocaleString('en-NG');
                    const displayPledged = cleanNum(inv?.Pledged || inv?.pledged || 0).toLocaleString('en-NG');
                    const profitShare = inv?.Profit_Share || inv?.profit_share || '0%';
                    const displayInvId = invId ? escapeHtml(invId) : '<span style="color: var(--muted); font-style: italic;">No ID yet</span>';

                    let statusLabel = 'Active';
                    let statusClass = 'status-confirmed';
                    if (campaignName && invData?.campaigns) {
                        const matchedCamp = invData.campaigns.find(c => String(c?.Investment_Name || '').trim().toLowerCase() === campaignName.trim().toLowerCase());
                        if (matchedCamp) {
                            const statusLower = String(matchedCamp?.Status || '').trim().toLowerCase();
                            if (statusLower === 'concluded' || statusLower === 'completed') {
                                statusLabel = 'Concluded';
                                statusClass = 'status-submitted';
                            }
                        }
                    }

                    html += `
                        <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-${escapeHtml(rowKey)}" role="listitem">
                            <button type="button" 
                                    class="list-row-header two-line-header"
                                    id="inv-header-${escapeHtml(rowKey)}"
                                    data-id="${escapeHtml(rowKey)}"
                                    aria-expanded="${isOpen ? 'true' : 'false'}"
                                    aria-controls="inv-body-${escapeHtml(rowKey)}">
                                <div class="list-row-content">
                                    <div class="list-row-line1">
                                        <span class="list-row-name break-anywhere"><i class="fas fa-network-wired" style="color: var(--primary);" aria-hidden="true"></i> ${escapeHtml(campaignName || 'Solar Investment')}</span>
                                    </div>
                                    <div class="list-row-line2">
                                        <span class="list-row-date break-anywhere">${displayInvId}</span>
                                        <span class="list-row-amount">₦${escapeHtml(displayInvested)}</span>
                                        <span class="metric-badge list-row-pill">${escapeHtml(profitShare)}</span>
                                        <span class="status ${statusClass} list-row-status">${escapeHtml(statusLabel)}</span>
                                    </div>
                                </div>
                                <div class="list-row-chevron-wrapper">
                                    <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                                </div>
                            </button>
                            <div class="list-row-body"
                                 id="inv-body-${escapeHtml(rowKey)}"
                                 role="region"
                                 aria-labelledby="inv-header-${escapeHtml(rowKey)}"
                                 aria-hidden="${isOpen ? 'false' : 'true'}">
                                <div class="list-row-details">
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Investor Name</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(inv?.Name || 'N/A')}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Confirmed Capital</span>
                                        <span class="list-row-detail-value">₦${escapeHtml(displayInvested)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Committed Pledge</span>
                                        <span class="list-row-detail-value">₦${escapeHtml(displayPledged)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Profit Share</span>
                                        <span class="list-row-detail-value"><span class="metric-badge" style="margin-top:0;">${escapeHtml(profitShare)}</span></span>
                                    </div>
                                </div>
                                <div class="list-row-actions" style="margin-top: 0.75rem;">
                                    <button class="btn btn-outline btn-show-breakdown" data-id="${escapeHtml(inv?.Inv_ID || inv?.inv_id || '')}" style="width: auto;">
                                        <i class="fas fa-network-wired"></i> Investment Breakdown
                                    </button>
                                </div>
                                <div class="list-row-config-id break-anywhere" style="font-size: 0.75rem; color: var(--muted); margin-top: 0.65rem; font-family: monospace;">
                                    Reference ID: ${displayInvId}
                                </div>
                            </div>
                        </div>
                    `;
                } catch (rowErr) {
                    console.error('[InvestorDashboard] Failed to render investment row:', rowErr, inv);
                    html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
                }
            });
            html += `</div>`;
        }

        // Pledges List
        html += `<h3 style="font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin: 2rem 0 1rem 0;"><i class="fas fa-hand-holding-usd"></i> My Pending Pledges</h3>`;
        const pendingPledges = (invData?.pledges || []).filter(p => String(p?.Status || '').toLowerCase().trim() !== 'approved' && String(p?.Status || '').toLowerCase().trim() !== 'confirmed');
        if (pendingPledges.length === 0) {
            html += `<p style="color: var(--muted); font-size: 0.9rem; margin-bottom: 2rem;">No pending or unverified pledge commitments.</p>`;
        } else {
            html += `<div class="list-row-container" role="list">`;
            pendingPledges.forEach((p, index) => {
                try {
                    const invId = p?.Inv_ID || p?.inv_id || '';
                    const bank = p?.Bank || '';
                    const rawPledge = cleanNum(p?.Pledge || p?.pledge || 0);
                    const rowKey = buildDeterministicRowKey('cust-pledge', invId, bank, rawPledge, index);
                    const isOpen = openCustomerInvestmentKeys.has(rowKey);
                    const displayPledge = rawPledge.toLocaleString('en-NG');
                    const submitDate = p?.Timestamp ? p.Timestamp.split('T')[0] : 'N/A';
                    const displayInvId = invId ? escapeHtml(invId) : '<span style="color: var(--muted); font-style: italic;">No ID yet</span>';

                    html += `
                        <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-${escapeHtml(rowKey)}" role="listitem">
                            <button type="button" 
                                    class="list-row-header two-line-header"
                                    id="pledge-header-${escapeHtml(rowKey)}"
                                    data-id="${escapeHtml(rowKey)}"
                                    aria-expanded="${isOpen ? 'true' : 'false'}"
                                    aria-controls="pledge-body-${escapeHtml(rowKey)}">
                                <div class="list-row-content">
                                    <div class="list-row-line1">
                                        <span class="list-row-name break-anywhere">Pledge Commitment: ${escapeHtml(p?.Bank || 'Bank Transfer')}</span>
                                    </div>
                                    <div class="list-row-line2">
                                        <span class="list-row-date break-anywhere">Submitted: ${escapeHtml(submitDate)}</span>
                                        <span class="list-row-amount">₦${escapeHtml(displayPledge)}</span>
                                        <span class="status status-pending list-row-status">Pending</span>
                                    </div>
                                </div>
                                <div class="list-row-chevron-wrapper">
                                    <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                                </div>
                            </button>
                            <div class="list-row-body"
                                 id="pledge-body-${escapeHtml(rowKey)}"
                                 role="region"
                                 aria-labelledby="pledge-header-${escapeHtml(rowKey)}"
                                 aria-hidden="${isOpen ? 'false' : 'true'}">
                                <div class="list-row-details">
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Pledged Capital</span>
                                        <span class="list-row-detail-value">₦${escapeHtml(displayPledge)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Payout Bank</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(p?.Bank || 'N/A')}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Account Number</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(p?.Account_Number || 'N/A')}</span>
                                    </div>
                                </div>
                                <div class="list-row-actions" style="margin-top: 0.75rem;">
                                    <button class="btn btn-outline btn-show-breakdown" data-id="${escapeHtml(p?.Inv_ID || p?.inv_id || '')}" style="width: auto;">
                                        <i class="fas fa-network-wired"></i> Investment Breakdown
                                    </button>
                                </div>
                                <div class="list-row-config-id break-anywhere" style="font-size: 0.75rem; color: var(--muted); margin-top: 0.65rem; font-family: monospace;">
                                    Reference ID: ${displayInvId}
                                </div>
                            </div>
                        </div>
                    `;
                } catch (rowErr) {
                    console.error('[InvestorDashboard] Failed to render pledge row:', rowErr, p);
                    html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
                }
            });
            html += `</div>`;
        }

        // Historical Payout Disbursements List
        html += `<h3 style="font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin: 2rem 0 1rem 0;"><i class="fas fa-receipt"></i> Historic Disbursement Receipts</h3>`;
        const payoutsList = invData?.payouts || [];
        if (payoutsList.length === 0) {
            html += `<p style="color: var(--muted); font-size: 0.9rem;">No chronological profit disbursements or payouts recorded yet.</p>`;
        } else {
            html += `<div class="list-row-container" role="list">`;
            payoutsList.forEach((pay, index) => {
                try {
                    const invId = pay?.Inv_ID || pay?.inv_id || '';
                    const name = pay?.Fullname || pay?.name || '';
                    const rawAmt = cleanNum(pay?.Amount || pay?.amount || 0);
                    const rowKey = buildDeterministicRowKey('cust-payout', invId, name, rawAmt, index);
                    const isOpen = openCustomerInvestmentKeys.has(rowKey);
                    const displayAmt = rawAmt.toLocaleString('en-NG');
                    const disbDate = pay?.Date || pay?.date || 'N/A';
                    const displayInvId = invId ? escapeHtml(invId) : '<span style="color: var(--muted); font-style: italic;">No ID yet</span>';

                    html += `
                        <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-${escapeHtml(rowKey)}" role="listitem">
                            <button type="button" 
                                    class="list-row-header two-line-header"
                                    id="pay-header-${escapeHtml(rowKey)}"
                                    data-id="${escapeHtml(rowKey)}"
                                    aria-expanded="${isOpen ? 'true' : 'false'}"
                                    aria-controls="pay-body-${escapeHtml(rowKey)}">
                                <div class="list-row-content">
                                    <div class="list-row-line1">
                                        <span class="list-row-name break-anywhere">Disbursement: ${escapeHtml(pay?.Fullname || 'Investor')}</span>
                                    </div>
                                    <div class="list-row-line2">
                                        <span class="list-row-date break-anywhere">Disbursed: ${escapeHtml(disbDate)}</span>
                                        <span class="list-row-amount" style="color: #16a34a;">₦${escapeHtml(displayAmt)}</span>
                                        <span class="status status-confirmed list-row-status">Receipt issued</span>
                                    </div>
                                </div>
                                <div class="list-row-chevron-wrapper">
                                    <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                                </div>
                            </button>
                            <div class="list-row-body"
                                 id="pay-body-${escapeHtml(rowKey)}"
                                 role="region"
                                 aria-labelledby="pay-header-${escapeHtml(rowKey)}"
                                 aria-hidden="${isOpen ? 'false' : 'true'}">
                                <div class="list-row-details">
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Payout Recipient</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(pay?.Fullname || 'N/A')}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Amount Paid</span>
                                        <span class="list-row-detail-value break-anywhere" style="font-weight: 700; color: #16a34a;">₦${escapeHtml(displayAmt)}</span>
                                    </div>
                                </div>
                                <div class="list-row-config-id break-anywhere" style="font-size: 0.75rem; color: var(--muted); margin-top: 0.65rem; font-family: monospace;">
                                    Reference ID: ${displayInvId}
                                </div>
                            </div>
                        </div>
                    `;
                } catch (rowErr) {
                    console.error('[InvestorDashboard] Failed to render payout row:', rowErr, pay);
                    html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
                }
            });
            html += `</div>`;
        }

        container.innerHTML = html;

        // Wire accordion toggles
        container.querySelectorAll('.list-row-header').forEach(btn => {
            const toggle = () => {
                const rowKey = btn.getAttribute('data-id');
                const row = document.getElementById(`list-row-${rowKey}`);
                const body = row ? row.querySelector('.list-row-body') : null;
                if (!row || !body) return;
                const willOpen = !row.classList.contains('is-open');
                row.classList.toggle('is-open', willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                body.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
                if (willOpen) {
                    openCustomerInvestmentKeys.add(rowKey);
                } else {
                    openCustomerInvestmentKeys.delete(rowKey);
                }
            };

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggle();
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    toggle();
                }
            });
        });

        // Wire up show-breakdown buttons
        container.querySelectorAll('.btn-show-breakdown').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                try {
                    const investment = await getInvestorDashboardRecordById(id);
                    if (!investment) throw new Error('This investment is no longer available.');
                    const campaignName = investment['Investment Name'] || investment['Investment_Name'] || '';
                    openInvestmentBreakdownModal(campaignName);
                } catch (err) {
                    alert('Could not load investment details: ' + err.message);
                }
            });
        });
    };

    const getInvestorDashboardRecordById = async (id) => {
        const findInvestment = data => [
            ...(data && data.investments || []),
            ...(data && data.pledges || [])
        ].find(item => String(item.Inv_ID || item.id || '') === String(id));

        let investment = findInvestment(state.loadedInvestorData);
        if (investment) return investment;

        const response = await adminFetch('/api/investor/me');
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || 'Failed to load investor data.');
        state.loadedInvestorData = data;
        investment = findInvestment(data);
        return investment || null;
    };

    // Shared Status Badges Label Map & Resolver
    const STATUS_LABEL_MAP = {
        'SAVED': 'Saved',
        'SURVEY_REQUESTED': 'Requested',
        'AWAITING_RSVP': 'Action needed',
        'CONFIRMED': 'Confirmed',
        'PENDING_APPROVAL': 'Pending',
        'INVOICED': 'Invoiced',
        'RECEIPT_ISSUED': 'Receipt issued',
        'DENIED': 'Declined',
        'CANCELLED': 'Cancelled',
        'SUBMITTED': 'Submitted',
        'PAYMENT_RECEIVED': 'Payment received'
    };

    const getStatusBadgeInfo = (rawStatus) => {
        const raw = String(rawStatus || '').trim().toUpperCase();
        let label = STATUS_LABEL_MAP[raw];
        if (!label) {
            // Fall back to title-cased version of any unknown status
            label = raw.toLowerCase().split(/[_\s-]+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || 'Unknown';
        }

        let statusClass = 'status-submitted';
        if (raw === 'CONFIRMED' || raw === 'RECEIPT_ISSUED' || raw === 'PAYMENT_RECEIVED') {
            statusClass = 'status-confirmed';
        } else if (raw === 'INVOICED' || raw === 'SUBMITTED') {
            statusClass = 'status-invoiced';
        } else if (raw === 'PENDING_APPROVAL' || raw === 'AWAITING_RSVP' || raw === 'SURVEY_REQUESTED' || raw === 'PENDING') {
            statusClass = 'status-pending';
        } else if (raw === 'DENIED' || raw === 'CANCELLED') {
            statusClass = 'status-denied';
        }

        return { label, statusClass, raw };
    };

    window.STATUS_LABEL_MAP = STATUS_LABEL_MAP;
    window.getStatusBadgeInfo = getStatusBadgeInfo;

    const openLedgerRowKeys = new Set();
    const openAdminConfigKeys = new Set();
    const openCustomerSurveyKeys = new Set();
    const openCustomerConfigKeys = new Set();
    const customerSurveyInteractionTracked = new Set();
    const openCustomerInvestmentKeys = new Set();

    const renderAdminInvestorPortal = (data) => {
        const container = document.getElementById('admin-investors-list');
        if (!container) return;

        state.loadedAdminInvestors = data;
        let html = '';

        const cleanNum = (val) => {
            if (!val) return 0;
            const cleaned = String(val).replace(/[^0-9.]/g, '');
            const num = parseFloat(cleaned);
            return isNaN(num) ? 0 : num;
        };

        // 1. Pending Registrations Section
        html += `<h3 style="grid-column: 1 / -1; width: 100%; font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin-bottom: 1rem;"><i class="fas fa-id-card"></i> Pending Pledge Registrations</h3>`;
        const pendingRegs = data.registrations.filter(r => String(r.Status || '').toLowerCase().trim() !== 'approved' && String(r.Status || '').toLowerCase().trim() !== 'confirmed');
        if (pendingRegs.length === 0) {
            html += `<p style="grid-column: 1 / -1; width: 100%; color: var(--muted); font-size: 0.9rem; margin-bottom: 2rem;">No pending onboarding pledge requests at this time.</p>`;
        } else {
            pendingRegs.forEach(reg => {
                const displayPledge = cleanNum(reg.Pledge || 0).toLocaleString('en-NG');
                html += `
                    <div class="history-card" style="border-color: #fdba74; margin-bottom: 1rem;">
                        <div class="history-card-header">
                            <span class="date">ID: ${escapeHtml(reg.Inv_ID)} | Submitted: ${escapeHtml(reg.Timestamp ? reg.Timestamp.split('T')[0] : 'N/A')}</span>
                            <span class="status status-submitted">PENDING</span>
                        </div>
                        <div class="history-card-body">
                            <div><strong>Investor Name:</strong> ${escapeHtml(reg.Full_Name || reg.Name || 'N/A')}</div>
                            <div><strong>Email:</strong> ${escapeHtml(reg.Email)}</div>
                            <div><strong>Pledged Capital:</strong> ₦${escapeHtml(displayPledge)}</div>
                            <div><strong>Payout Details:</strong> ${escapeHtml(reg.Bank)} (${escapeHtml(reg.Account_Number)})</div>
                        </div>
                        <div class="history-card-actions" style="margin-top: 0.5rem;">
                            <button class="btn btn-primary btn-approve-investor" data-id="${escapeHtml(reg.Inv_ID)}" style="width: auto; padding: 0.4rem 0.85rem; font-size: 0.8rem; height: auto;"><i class="fas fa-check-circle"></i> Approve Pledge Slot</button>
                        </div>
                    </div>
                `;
            });
        }

        // 2. Verified Active Investment Ledger
        html += `<h3 style="grid-column: 1 / -1; width: 100%; font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin: 2rem 0 1rem 0;"><i class="fas fa-university"></i> Confirmed Investment Ledger</h3>`;
        if (data.breakdowns.length === 0) {
            html += `<p style="grid-column: 1 / -1; width: 100%; color: var(--muted); font-size: 0.9rem; margin-bottom: 2rem;">No active investment accounts found inside Investment_Brkdwn sheet tab.</p>`;
        } else {
            html += `<div class="list-row-container" role="list">`;
            data.breakdowns.forEach((bkdwn, index) => {
                try {
                    const invId = bkdwn.Inv_ID || bkdwn.inv_id || '';
                    const displayName = bkdwn.Name || 'Unnamed Investor';
                    const amount = cleanNum(bkdwn.Invested || bkdwn.invested || 0);
                    const rowKey = buildDeterministicRowKey('admin-ledger', invId, displayName, amount, index);
                    const isOpen = openLedgerRowKeys.has(rowKey);
                    const displayInvested = amount.toLocaleString('en-NG');
                    const displayPledged = cleanNum(bkdwn.Pledged || bkdwn.pledged || 0).toLocaleString('en-NG');
                    const displayId = invId ? escapeHtml(invId) : '<span style="color: var(--muted); font-style: italic;">No ID yet</span>';
                    const profitShare = bkdwn.Profit_Share || '0%';
                    const email = bkdwn.Email || bkdwn.email || 'N/A';

                    html += `
                        <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-${escapeHtml(rowKey)}" role="listitem">
                            <button type="button" 
                                    class="list-row-header" 
                                    id="ledger-header-${escapeHtml(rowKey)}"
                                    aria-expanded="${isOpen ? 'true' : 'false'}" 
                                    aria-controls="ledger-body-${escapeHtml(rowKey)}"
                                    data-id="${escapeHtml(rowKey)}">
                                <div class="list-row-content">
                                    <div class="list-row-line1">
                                        <span class="list-row-id break-anywhere">${displayId}</span><span class="list-row-id-sep"> · </span>
                                        <span class="list-row-name break-anywhere">${escapeHtml(displayName)}</span>
                                    </div>
                                    <div class="list-row-line2">
                                        <span class="list-row-amount">₦${escapeHtml(displayInvested)}</span>
                                        <span class="metric-badge list-row-pill">${escapeHtml(profitShare)}</span>
                                        <span class="status status-confirmed list-row-status">ACTIVE</span>
                                    </div>
                                </div>
                                <div class="list-row-chevron-wrapper">
                                    <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                                </div>
                            </button>
                            <div class="list-row-body" 
                                 id="ledger-body-${escapeHtml(rowKey)}"
                                 role="region" 
                                 aria-labelledby="ledger-header-${escapeHtml(rowKey)}"
                                 aria-hidden="${isOpen ? 'false' : 'true'}">
                                <div class="list-row-details">
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Investor Name:</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(displayName)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Email:</span>
                                        <span class="list-row-detail-value list-row-email email-text break-anywhere">${escapeHtml(email)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Pledged Commitment:</span>
                                        <span class="list-row-detail-value">₦${escapeHtml(displayPledged)}</span>
                                    </div>
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Investment ID:</span>
                                        <span class="list-row-detail-value break-anywhere">${displayId}</span>
                                    </div>
                                    ${bkdwn['Investment Name'] ? `
                                    <div class="list-row-detail-item">
                                        <span class="list-row-detail-label">Campaign:</span>
                                        <span class="list-row-detail-value break-anywhere">${escapeHtml(bkdwn['Investment Name'])}</span>
                                    </div>` : ''}
                                </div>
                                <div class="list-row-actions">
                                    <button type="button" class="btn btn-outline btn-payout-investor" data-id="${escapeHtml(bkdwn.Inv_ID || bkdwn.id || bkdwn.docId || bkdwn._id || '')}" style="width: auto; padding: 0.4rem 0.85rem; font-size: 0.8rem; height: auto; border-color: #16a34a; color: #16a34a; background: transparent;"><i class="fas fa-hand-holding-usd"></i> Issue Profit Payout</button>
                                </div>
                            </div>
                        </div>
                    `;
                } catch (rowErr) {
                    console.error('[AdminInvestor] Failed to render breakdown row:', rowErr, bkdwn);
                    html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
                }
            });
            html += `</div>`;
        }

        // 3. Historical Payout Transactions
        html += `<h3 style="grid-column: 1 / -1; width: 100%; font-family: 'Fredoka', sans-serif; color: var(--primary); font-size: 1.2rem; margin: 2rem 0 1rem 0;"><i class="fas fa-file-invoice-dollar"></i> Chronological Payout Log</h3>`;
        if (data.payouts.length === 0) {
            html += `<p style="grid-column: 1 / -1; width: 100%; color: var(--muted); font-size: 0.9rem;">No profit or yield payout disbursements logged inside Payout sheet tab.</p>`;
        } else {
            data.payouts.forEach(pay => {
                const displayAmt = cleanNum(pay.Amount || 0).toLocaleString('en-NG');
                html += `
                    <div class="history-card" style="margin-bottom: 1rem;">
                        <div class="history-card-header">
                            <span class="date">Disbursed Date: ${escapeHtml(pay.Date)}</span>
                            <span class="status status-confirmed" style="background-color: #f0fdf4; color: #16a34a;">DISBURSED</span>
                        </div>
                        <div class="history-card-body">
                            <div><strong>Recipient ID:</strong> ${escapeHtml(pay.Inv_ID)}</div>
                            <div><strong>Full Name:</strong> ${escapeHtml(pay.Fullname)}</div>
                            <div><strong>Amount:</strong> <strong style="color: #16a34a;">₦${escapeHtml(displayAmt)}</strong></div>
                        </div>
                    </div>
                `;
            });
        }

        container.innerHTML = html;

        // Wire up accordion toggle on list-row-header
        container.querySelectorAll('.list-row-header').forEach(btn => {
            const toggle = () => {
                const rowKey = btn.getAttribute('data-id');
                const row = document.getElementById(`list-row-${rowKey}`);
                const body = document.getElementById(`ledger-body-${rowKey}`);
                if (!row || !body) return;
                const willOpen = !row.classList.contains('is-open');
                row.classList.toggle('is-open', willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                body.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
                if (willOpen) {
                    openLedgerRowKeys.add(rowKey);
                } else {
                    openLedgerRowKeys.delete(rowKey);
                }
            };

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggle();
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    toggle();
                }
            });
        });

        // Add Event Listeners for actions
        container.querySelectorAll('.btn-approve-investor').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const id = btn.getAttribute('data-id');
                let record;
                try {
                    record = await getAdminInvestorRecordById('registrations', id);
                } catch (err) {
                    alert('Could not load investor registration: ' + err.message);
                    return;
                }
                if (!record) {
                    alert('This investor registration is no longer available.');
                    return;
                }
                const email = record.Email;
                if (!confirm(`Are you sure you want to approve the solar crowd-investment pledge slot for ID ${id} (${email})?`)) return;

                btn.disabled = true;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Approving...`;
                
                try {
                    const res = await adminFetch('/api/admin/investor/approve', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ invId: id, email })
                    });
                    const d = await res.json();
                    if (!res.ok) throw new Error(d.error || 'Failed to approve investor pledge.');

                    await loadAdminInvestorLists();
                    alert('Investor pledge successfully approved! Account is now active and notification email sent.');
                } catch (err) {
                    alert(err.message);
                    btn.disabled = false;
                    btn.innerHTML = `<i class="fas fa-check-circle"></i> Approve Pledge Slot`;
                }
            });
        });

        container.querySelectorAll('.btn-payout-investor').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const id = btn.getAttribute('data-id');
                let record;
                try {
                    record = await getAdminInvestorRecordById('breakdowns', id);
                } catch (err) {
                    alert('Could not load investor account: ' + err.message);
                    return;
                }
                if (!record) {
                    alert('This investor account is no longer available.');
                    return;
                }
                const name = record.Name || record.name || '';
                const email = record.Email || record.email || '';
                
                const amtPrompt = prompt(`Enter disbursement profit payout amount for ${name} (ID: ${id}) in Naira (₦):`);
                if (amtPrompt === null) return;
                const amt = parseFloat(amtPrompt.replace(/,/g, ''));
                if (isNaN(amt) || amt <= 0) {
                    alert('Please enter a valid positive payout amount.');
                    return;
                }

                btn.disabled = true;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Disbursing...`;

                try {
                    const res = await adminFetch('/api/admin/investor/payout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ invId: id, fullName: name, email, amount: amt })
                    });
                    const d = await res.json();
                    if (!res.ok) throw new Error(d.error || 'Failed to record payout.');

                    await loadAdminInvestorLists();
                    alert(`Disbursed payout of ₦${amt.toLocaleString()} to ${name} successfully logged and receipt emailed!`);
                } catch (err) {
                    alert(err.message);
                    btn.disabled = false;
                    btn.innerHTML = `<i class="fas fa-hand-holding-usd"></i> Issue Profit Payout`;
                }
            });
        });
    };

    window.renderAdminInvestorPortal = renderAdminInvestorPortal;

    const loadAdminInvestorLists = async () => {
        try {
            const res = await adminFetch('/api/admin/investors');
            const data = await res.json();
            if (data.success) {
                state.loadedAdminInvestors = data;
                renderAdminInvestorPortal(data);
            }
        } catch (err) {
            console.error('Failed to load admin investor list:', err);
        }
    };

    const getAdminInvestorRecordById = async (collection, id) => {
        const findRecord = (data) => {
            const records = data && data[collection] || [];
            return records.find(record => String(
                record.Inv_ID || record.id || record.docId || record._id || ''
            ) === String(id));
        };

        let record = findRecord(state.loadedAdminInvestors);
        if (record) return record;

        const response = await adminFetch('/api/admin/investors');
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || 'Failed to load investor data.');
        state.loadedAdminInvestors = data;
        record = findRecord(data);
        return record || null;
    };

    const loadAdminGiftPowerList = async () => {
        const container = document.getElementById('admin-gift-power-list');
        if (!container) return;
        container.innerHTML = `<div style="text-align: center; color: var(--muted); padding: 2rem;"><i class="fas fa-spinner fa-spin"></i> Loading Gift Power leads...</div>`;

        try {
            const response = await adminFetch('/api/admin/gift-power-submissions');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to load Gift Power submissions.');

            renderAdminGiftPowerList(data.submissions || []);
        } catch (err) {
            console.error('[Admin] Error loading Gift Power leads:', err);
            container.innerHTML = `<div style="text-align: center; color: #ef4444; padding: 2rem;"><i class="fas fa-exclamation-circle"></i> ${escapeHtml(err.message)}</div>`;
        }
    };

    const renderAdminGiftPowerList = (submissions) => {
        const container = document.getElementById('admin-gift-power-list');
        if (!container) return;

        state.loadedGiftPowerSubmissions = submissions;

        if (submissions.length === 0) {
            container.innerHTML = `<div style="text-align: center; color: var(--muted); padding: 3rem 1rem; border: 1px dashed var(--border-color); border-radius: 8px; background-color: #fff;"><p style="font-size: 0.95rem; font-weight: 600; margin: 0;">No Gift Power submissions found.</p></div>`;
            return;
        }

        container.innerHTML = '';
        submissions.forEach(lead => {
            const card = document.createElement('div');
            card.className = 'history-card gp-lead-card';
            card.setAttribute('data-id', lead.id);
            card.style.cursor = 'pointer';
            card.style.marginBottom = '1.25rem';
            card.style.border = '1px solid var(--border-color)';
            card.style.borderRadius = '12px';
            card.style.padding = '1.25rem';
            card.style.backgroundColor = '#ffffff';
            card.style.display = 'flex';
            card.style.flexDirection = 'column';
            card.style.transition = 'all 0.2s ease';

            // New 6-Status Pipeline Mapping & Branding
            const statusMap = {
                prospect: { label: 'Prospect', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
                nurturing: { label: 'Nurturing', bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
                committed_to_pay: { label: 'Committed to Pay', bg: '#ddfdf7', color: '#049f82', border: '#a7f3d0' },
                part_paid: { label: 'Part Paid', bg: '#ecfdf5', color: '#059669', border: '#6ee7b7' },
                closed_won: { label: 'Closed Won', bg: '#d1fae5', color: '#15803d', border: '#34d399' },
                closed_lost: { label: 'Closed Lost', bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
                followup_scheduled: { label: 'Follow-up Scheduled', bg: '#ffedd5', color: '#c2410c', border: '#fdba74' }
            };

            const statusInfo = statusMap[lead.status] || { label: String(lead.status).toUpperCase(), bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };

            const shortDate = new Date(lead.submittedAt).toLocaleDateString('en-US', {
                month: 'short', day: 'numeric', year: 'numeric'
            });

            const fullFormattedDate = new Date(lead.submittedAt).toLocaleDateString('en-US', {
                year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
            });

            const meetingDate = lead.requestedTimeSlot ? new Date(lead.requestedTimeSlot).toLocaleDateString('en-US', {
                weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
            }) + ' WAT' : 'No initial meeting booked';

            const clientEmailBadgeClass = lead.clientNotified ? 'alert-success' : 'alert-error';
            const clientEmailBadgeText = lead.clientNotified ? 'Client Receipt Sent' : 'Client Receipt Failed';

            const adminEmailBadgeClass = lead.adminNotified ? 'alert-success' : 'alert-error';
            const adminEmailBadgeText = lead.adminNotified ? 'Admin Alert Sent' : 'Admin Alert Failed';

            // Notes feed
            const notesArray = lead.adminNotes ? lead.adminNotes.split('\n') : [];
            const notesFeed = notesArray.length > 0 ? notesArray.map(note => `
                <div style="font-size: 0.8rem; background-color: var(--bg-canvas); padding: 0.5rem 0.75rem; border-radius: 6px; border: 1px solid var(--border-color); color: var(--text-dark); margin-bottom: 0.35rem; line-height: 1.4; word-break: break-word; white-space: pre-wrap;">${escapeHtml(note)}</div>
            `).join('') : '<p style="font-size: 0.8rem; color: var(--muted); margin: 0; font-style: italic; padding: 0.5rem 0;">No staff notes recorded yet.</p>';

            // Follow-up meeting history
            let followupHistoryFeed = '';
            if (lead.followupMeetings && lead.followupMeetings.length > 0) {
                const meetingsList = lead.followupMeetings.map(m => {
                    const schedDate = new Date(m.requestedTimeSlot).toLocaleDateString('en-US', {
                        weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    });
                    return `<div style="font-size: 0.8rem; color: var(--primary); font-weight: 600; margin-bottom: 0.25rem;"><i class="fas fa-calendar-check"></i> ${escapeHtml(schedDate)} <span style="font-weight: 400; color: var(--muted); font-size: 0.75rem;">(Scheduled by ${escapeHtml(String(m.scheduledBy || '').split('@')[0])})</span></div>`;
                }).join('');
                followupHistoryFeed = `
                    <div style="margin-top: 0.75rem; border-top: 1px dashed var(--border-color); padding-top: 0.75rem;">
                        <span style="font-size: 0.8rem; font-weight: 700; color: var(--text-dark); display: block; margin-bottom: 0.35rem;"><i class="fas fa-history"></i> Follow-up Meetings Scheduled</span>
                        ${meetingsList}
                    </div>
                `;
            }

            // Compact View Header Block (visible by default)
            card.innerHTML = `
                <div class="gp-compact-header" style="display: flex; justify-content: space-between; align-items: center; width: 100%; user-select: none;">
                    <div style="flex: 1; min-width: 0; padding-right: 0.5rem;">
                        <strong style="color: var(--primary); font-size: 1.05rem; font-family:'Fredoka',sans-serif; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(lead.fullName)}</strong>
                        <div style="font-size: 0.75rem; color: var(--muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                            <i class="fas fa-map-marker-alt" style="color: var(--primary); margin-right: 3px;"></i> ${escapeHtml(lead.location)}
                            <span style="margin: 0 4px; color: var(--border-color);">|</span>
                            <i class="fas fa-clock" style="color: var(--primary); margin-right: 3px;"></i> ${shortDate}
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 0.5rem; flex-shrink: 0;">
                        <span class="status" style="background-color: ${statusInfo.bg}; color: ${statusInfo.color}; border: 1px solid ${statusInfo.border}; padding: 0.35rem 0.65rem; font-size: 0.7rem; border-radius: 4px; font-weight: 700; display: inline-block;">${escapeHtml(statusInfo.label)}</span>
                        <i class="fas fa-chevron-down gp-expand-icon" style="color: var(--primary); transition: transform 0.3s ease; width: 16px; text-align: center;"></i>
                    </div>
                </div>

                <!-- Hidden Expanded Detail View (unfolded on-tap) -->
                <div class="gp-expanded-details" style="display: none; margin-top: 1rem; border-top: 1px solid var(--border-color); padding-top: 1rem; width: 100%;">
                    
                    <div class="history-card-body" style="font-family: 'Plus Jakarta Sans', sans-serif;">
                        
                        <!-- Extra Details Grid -->
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.75rem; font-size: 0.85rem; color: var(--text-dark); margin-bottom: 1rem; border-bottom: 1px dashed var(--border-color); padding-bottom: 1rem;">
                            <div><i class="fas fa-envelope fa-fw" style="color: var(--primary);"></i> <strong>Email:</strong> ${escapeHtml(lead.email)}</div>
                            <div><i class="fas fa-user-friends fa-fw" style="color: var(--primary);"></i> <strong>Sponsor Type:</strong> ${escapeHtml(lead.sponsorType)}${lead.organizationName ? ` — ${escapeHtml(lead.organizationName)}` : ''}</div>
                            <div><i class="fas fa-history fa-fw" style="color: var(--primary);"></i> <strong>Submitted:</strong> ${escapeHtml(fullFormattedDate)}</div>
                            <div><i class="fas fa-calendar-check fa-fw" style="color: var(--primary);"></i> <strong>Initial Consultation:</strong> <strong style="color: var(--primary);">${escapeHtml(meetingDate)}</strong></div>
                        </div>

                        <!-- Project Summary Block -->
                        <div style="background-color: var(--bg-canvas); border: 1px solid var(--border-color); border-radius: 8px; padding: 1rem; font-size: 0.9rem; line-height: 1.5; color: var(--text-dark); white-space: pre-wrap; margin-bottom: 1rem;"><strong>Project Summary:</strong>\n${escapeHtml(lead.projectSummary)}</div>
                        
                        <!-- Notification badges -->
                        <div style="display: flex; gap: 0.5rem; margin-bottom: 1.5rem; flex-wrap: wrap;">
                            <span style="display: inline-flex; align-items: center; gap: 0.25rem; font-size: 0.75rem; font-weight: 700; padding: 0.2rem 0.5rem; border-radius: 4px;" class="${clientEmailBadgeClass}"><i class="fas ${lead.clientNotified ? 'fa-check-circle' : 'fa-exclamation-circle'}"></i> ${clientEmailBadgeText}</span>
                            <span style="display: inline-flex; align-items: center; gap: 0.25rem; font-size: 0.75rem; font-weight: 700; padding: 0.2rem 0.5rem; border-radius: 4px;" class="${adminEmailBadgeClass}"><i class="fas ${lead.adminNotified ? 'fa-check-circle' : 'fa-exclamation-circle'}"></i> ${adminEmailBadgeText}</span>
                        </div>

                        <!-- Follow-up Meetings History Section -->
                        ${followupHistoryFeed}

                        <!-- Lead Audit & Comments -->
                        <div style="margin-top: 1rem; border-top: 1px solid var(--border-color); padding-top: 1rem;">
                            <h4 style="font-family:'Fredoka',sans-serif; font-size: 0.95rem; margin-top: 0; margin-bottom: 0.5rem; color: var(--text-dark);"><i class="fas fa-comment-dots"></i> Lead Audit & Comments</h4>
                            <div style="max-height: 200px; overflow-y: auto; margin-bottom: 0.75rem; display: flex; flex-direction: column; gap: 0.25rem; background: #fafafa; padding: 0.5rem; border-radius: 6px; border: 1px solid var(--border-color);">
                                ${notesFeed}
                            </div>
                            <div style="display: flex; gap: 0.5rem;">
                                <input type="text" class="form-input note-input" data-id="${escapeHtml(lead.id)}" placeholder="Enter staff comment or progress updates..." style="font-size: 0.8rem; padding: 0.5rem 0.75rem; height: auto;">
                                <button class="btn btn-primary btn-save-gift-note" data-id="${escapeHtml(lead.id)}" style="width: auto; padding: 0.5rem 1rem; font-size: 0.8rem; height: auto; background-color: var(--primary); display: flex; align-items: center; gap: 0.25rem;"><i class="fas fa-save"></i> Save Comment</button>
                            </div>
                        </div>

                        <!-- Collapsible Follow-up Scheduler Panel -->
                        <div class="followup-scheduler" data-id="${escapeHtml(lead.id)}" style="display: none; margin-top: 1rem; background: var(--primary-light); border: 1px dashed var(--primary); border-radius: 8px; padding: 1rem;">
                            <h4 style="font-family:'Fredoka',sans-serif; font-size: 0.95rem; margin-top: 0; margin-bottom: 0.5rem; color: var(--primary);"><i class="fas fa-calendar-plus"></i> Schedule Follow-up Virtual Consultation</h4>
                            <p style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0; margin-bottom: 0.75rem;">This will automatically schedule a new virtual consultation slot inside the Google Calendar database and dispatch the invite to the sponsor.</p>
                            <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                                <input type="date" class="form-input followup-date" data-id="${escapeHtml(lead.id)}" style="font-size: 0.8rem; padding: 0.4rem 0.75rem; width: auto; height: auto;">
                                <select class="form-input followup-time" data-id="${escapeHtml(lead.id)}" style="font-size: 0.8rem; padding: 0.4rem 0.75rem; width: auto; height: auto;">
                                    <option value="09:00">09:00 AM WAT</option>
                                    <option value="10:00">10:00 AM WAT</option>
                                    <option value="11:00">11:00 AM WAT</option>
                                    <option value="12:00">12:00 PM WAT</option>
                                    <option value="13:00">01:00 PM WAT</option>
                                    <option value="14:00">02:00 PM WAT</option>
                                    <option value="15:00">03:00 PM WAT</option>
                                    <option value="16:00">04:00 PM WAT</option>
                                    <option value="17:00">05:00 PM WAT</option>
                                    <option value="18:00">06:00 PM WAT</option>
                                    <option value="19:00">07:00 PM WAT</option>
                                    <option value="20:00">08:00 PM WAT</option>
                                    <option value="21:00">09:00 PM WAT</option>
                                </select>
                                <button class="btn btn-primary btn-submit-followup" data-id="${escapeHtml(lead.id)}" style="width: auto; padding: 0.4rem 1rem; font-size: 0.8rem; height: auto; background-color: var(--primary);"><i class="fas fa-calendar-check"></i> Book Meeting & Invite</button>
                                <button class="btn btn-outline btn-cancel-followup" data-id="${escapeHtml(lead.id)}" style="width: auto; padding: 0.4rem 1rem; font-size: 0.8rem; height: auto; color: var(--text-muted); border-color: var(--border-color);">Cancel</button>
                            </div>
                        </div>

                    </div>

                    <!-- Redesigned Status Dropdown Control Row & Scheduling trigger buttons -->
                    <div class="history-card-actions" style="border-top: 1px solid var(--border-color); padding-top: 0.75rem; margin-top: 1rem; display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; justify-content: space-between;">
                        <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                            <strong style="font-size: 0.8rem; color: var(--text-dark);"><i class="fas fa-tasks"></i> Update Status:</strong>
                            <select class="form-input status-select" data-id="${escapeHtml(lead.id)}" style="width: auto; height: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; border-radius: 4px; border: 1px solid var(--border-color);">
                                <option value="prospect" ${lead.status === 'prospect' ? 'selected' : ''}>Prospect</option>
                                <option value="nurturing" ${lead.status === 'nurturing' ? 'selected' : ''}>Nurturing</option>
                                <option value="committed_to_pay" ${lead.status === 'committed_to_pay' ? 'selected' : ''}>Committed to Pay</option>
                                <option value="part_paid" ${lead.status === 'part_paid' ? 'selected' : ''}>Part Paid</option>
                                <option value="closed_won" ${lead.status === 'closed_won' ? 'selected' : ''}>Closed Won</option>
                                <option value="closed_lost" ${lead.status === 'closed_lost' ? 'selected' : ''}>Closed Lost</option>
                                <option value="followup_scheduled" ${lead.status === 'followup_scheduled' ? 'selected' : ''}>Follow-up Scheduled</option>
                            </select>
                            <button class="btn btn-primary btn-update-gift-status" data-id="${escapeHtml(lead.id)}" style="width: auto; padding: 0.4rem 0.9rem; font-size: 0.8rem; height: auto; background-color: var(--primary); display: flex; align-items: center; gap: 0.25rem;"><i class="fas fa-save"></i> Save Status</button>
                        </div>
                        <button class="btn btn-secondary btn-trigger-followup" data-id="${escapeHtml(lead.id)}" style="width: auto; padding: 0.4rem 0.9rem; font-size: 0.8rem; height: auto;"><i class="fas fa-calendar-plus"></i> Book Follow-up</button>
                    </div>

                </div>
            `;
            container.appendChild(card);

            // Wire expand/collapse tap gesture on GP Card
            card.addEventListener('click', (e) => {
                // Ignore click if user is clicking inputs, select boxes, notes, or action buttons
                if (e.target.closest('input') || e.target.closest('select') || e.target.closest('textarea') || e.target.closest('button')) {
                    return;
                }
                const details = card.querySelector('.gp-expanded-details');
                const chevron = card.querySelector('.gp-expand-icon');
                const isCollapsed = details.style.display === 'none';

                if (isCollapsed) {
                    details.style.display = 'block';
                    chevron.style.transform = 'rotate(180deg)';
                } else {
                    details.style.display = 'none';
                    chevron.style.transform = 'rotate(0deg)';
                }
            });
        });

        // Wire click handler for "Save Status" dropdown update button
        container.querySelectorAll('.btn-update-gift-status').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const leadId = btn.getAttribute('data-id');
                const selectBox = findByDataId(container, '.status-select', leadId);

                btn.disabled = true;
                const originalBtnText = btn.innerHTML;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Saving...`;

                try {
                    const lead = await getGiftPowerLeadById(leadId);
                    if (!lead || !selectBox) throw new Error('This Gift Power lead is no longer available.');
                    const selectedStatus = selectBox.value;
                    const response = await adminFetch('/api/admin/gift-power/update-status', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: leadId, status: selectedStatus })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to update status.');

                    await loadAdminGiftPowerList();
                    alert(`Lead status successfully updated to ${selectedStatus.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}!`);
                } catch (err) {
                    alert('Error: ' + err.message);
                    btn.disabled = false;
                    btn.innerHTML = originalBtnText;
                }
            });
        });

        // Wire click handler for saving Notes/Comments
        container.querySelectorAll('.btn-save-gift-note').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const leadId = btn.getAttribute('data-id');
                const noteInput = findByDataId(container, '.note-input', leadId);

                btn.disabled = true;
                const originalBtnText = btn.innerHTML;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Saving...`;

                try {
                    const lead = await getGiftPowerLeadById(leadId);
                    if (!lead || !noteInput) throw new Error('This Gift Power lead is no longer available.');
                    const noteText = noteInput.value.trim();
                    if (!noteText) throw new Error('Please enter a note before saving.');
                    const response = await adminFetch('/api/admin/gift-power/append-note', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: leadId, noteText })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to save note.');

                    await loadAdminGiftPowerList();
                    alert('Note successfully saved!');
                } catch (err) {
                    alert('Error: ' + err.message);
                    btn.disabled = false;
                    btn.innerHTML = originalBtnText;
                }
            });
        });

        // Wire click handler for unfolding Followup Scheduler panel
        container.querySelectorAll('.btn-trigger-followup').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const leadId = btn.getAttribute('data-id');
                try {
                    const lead = await getGiftPowerLeadById(leadId);
                    if (!lead) throw new Error('This Gift Power lead is no longer available.');
                    const panel = findByDataId(container, '.followup-scheduler', leadId);
                    if (!panel) throw new Error('The follow-up scheduler is no longer available.');
                    const isHidden = panel.style.display === 'none';
                    panel.style.display = isHidden ? 'block' : 'none';
                    if (isHidden) {
                        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }
                } catch (err) {
                    alert('Could not load Gift Power lead: ' + err.message);
                }
            });
        });

        // Wire click handler for Cancel Follow-up Panel close
        container.querySelectorAll('.btn-cancel-followup').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const leadId = btn.getAttribute('data-id');
                try {
                    const lead = await getGiftPowerLeadById(leadId);
                    if (!lead) throw new Error('This Gift Power lead is no longer available.');
                    const panel = findByDataId(container, '.followup-scheduler', leadId);
                    if (panel) panel.style.display = 'none';
                } catch (err) {
                    alert('Could not load Gift Power lead: ' + err.message);
                }
            });
        });

        // Wire click handler to Submit & Book Follow-up Meeting
        container.querySelectorAll('.btn-submit-followup').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const leadId = btn.getAttribute('data-id');
                const dateInput = findByDataId(container, '.followup-date', leadId);
                const timeInput = findByDataId(container, '.followup-time', leadId);

                btn.disabled = true;
                const originalBtnText = btn.innerHTML;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Scheduling...`;

                try {
                    const lead = await getGiftPowerLeadById(leadId);
                    if (!lead || !dateInput || !timeInput) throw new Error('This Gift Power lead is no longer available.');
                    const dateVal = dateInput.value;
                    const timeVal = timeInput.value;
                    if (!dateVal) throw new Error('Please select a valid date for the follow-up meeting.');
                    const requestedTimeSlot = `${dateVal}T${timeVal}:00.000Z`;
                    const response = await adminFetch('/api/admin/gift-power/book-followup', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: leadId, requestedTimeSlot })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to book followup meeting.');

                    await loadAdminGiftPowerList();
                    alert('Follow-up meeting successfully scheduled on Google Calendar and invite emailed!');
                } catch (err) {
                    alert('Error: ' + err.message);
                    btn.disabled = false;
                    btn.innerHTML = originalBtnText;
                }
            });
        });
    };

    const getGiftPowerLeadById = async (id) => {
        const findLead = submissions => (submissions || [])
            .find(lead => String(lead.id) === String(id));

        let lead = findLead(state.loadedGiftPowerSubmissions);
        if (lead) return lead;

        const response = await adminFetch('/api/admin/gift-power-submissions');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to load Gift Power submissions.');
        state.loadedGiftPowerSubmissions = data.submissions || [];
        lead = findLead(state.loadedGiftPowerSubmissions);
        return lead || null;
    };

    let activeProjectFilter = 'ALL';

    const parseWatDatetimeLocalToUtcIso = (datetimeLocalStr) => {
        if (!datetimeLocalStr || typeof datetimeLocalStr !== 'string') return null;
        const trimmed = datetimeLocalStr.trim();
        const match = trimmed.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/);
        if (!match) return null;
        // Normalize YYYY-MM-DDTHH:mm to YYYY-MM-DDTHH:mm:00+01:00 (Africa/Lagos WAT = UTC+1, no DST)
        const normalized = `${match[1]}:00+01:00`;
        const date = new Date(normalized);
        if (isNaN(date.getTime())) return null;
        return date.toISOString();
    };
    if (typeof window !== 'undefined') {
        window.parseWatDatetimeLocalToUtcIso = parseWatDatetimeLocalToUtcIso;
    }

    const formatProjectWATDateTime = (isoString) => {
        if (!isoString) {
            return '<span style="background: #f1f5f9; color: #64748b; padding: 2px 6px; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">No date set</span>';
        }
        try {
            const date = new Date(isoString);
            const formatted = date.toLocaleString('en-GB', {
                timeZone: 'Africa/Lagos',
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                hour12: true
            });
            return `${formatted} WAT`;
        } catch (e) {
            return escapeHtml(isoString);
        }
    };

    const loadAdminProjectsList = async () => {
        const container = document.getElementById('admin-projects-list');
        if (!container) return;
        container.innerHTML = `<div style="text-align: center; color: var(--muted); padding: 2rem;"><i class="fas fa-spinner fa-spin"></i> Loading projects...</div>`;

        try {
            const response = await adminFetch('/api/admin/projects');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to load projects.');

            state.loadedProjects = data.projects || [];
            renderAdminProjectsList(state.loadedProjects, activeProjectFilter);
        } catch (err) {
            console.error('[Admin] Error loading projects:', err);
            container.innerHTML = `<div style="text-align: center; color: #ef4444; padding: 2rem;"><i class="fas fa-exclamation-circle"></i> ${escapeHtml(err.message)}</div>`;
        }
    };

    const renderAdminProjectsList = (projects, filter = 'ALL') => {
        const container = document.getElementById('admin-projects-list');
        if (!container) return;

        // Update counts
        const allCount = projects.length;
        const pendingCount = projects.filter(p => p.status === 'PENDING').length;
        const scheduledCount = projects.filter(p => p.status === 'SCHEDULED').length;
        const inProgressCount = projects.filter(p => p.status === 'IN_PROGRESS').length;
        const completedCount = projects.filter(p => p.status === 'COMPLETED').length;

        const elAll = document.getElementById('proj-count-all');
        const elPending = document.getElementById('proj-count-pending');
        const elScheduled = document.getElementById('proj-count-scheduled');
        const elInProgress = document.getElementById('proj-count-in-progress');
        const elCompleted = document.getElementById('proj-count-completed');

        if (elAll) elAll.textContent = allCount;
        if (elPending) elPending.textContent = pendingCount;
        if (elScheduled) elScheduled.textContent = scheduledCount;
        if (elInProgress) elInProgress.textContent = inProgressCount;
        if (elCompleted) elCompleted.textContent = completedCount;

        // Highlight Pending chip if pendingCount > 0
        const chipPending = document.getElementById('chip-filter-pending');
        if (chipPending) {
            if (pendingCount > 0) {
                chipPending.style.background = '#fee2e2';
                chipPending.style.color = '#b91c1c';
                chipPending.style.borderColor = '#f87171';
                chipPending.style.fontWeight = '800';
                chipPending.style.boxShadow = '0 0 0 2px rgba(239, 68, 68, 0.2)';
            } else {
                chipPending.style.boxShadow = 'none';
                chipPending.style.fontWeight = '600';
            }
        }

        // Apply Filter
        const filteredProjects = filter === 'ALL'
            ? projects
            : projects.filter(p => p.status === filter);

        if (filteredProjects.length === 0) {
            container.innerHTML = `<div style="text-align: center; color: var(--muted); padding: 3rem 1rem; border: 1px dashed var(--border-color); border-radius: 8px; background-color: #fff;"><p style="font-size: 0.95rem; font-weight: 600; margin: 0;">No projects found for status '${escapeHtml(filter)}'.</p></div>`;
            return;
        }

        container.innerHTML = '';
        filteredProjects.forEach(project => {
            const card = document.createElement('div');
            card.className = 'history-card project-card';
            card.setAttribute('data-id', project.id);
            card.style.marginBottom = '1.25rem';
            card.style.border = project.status === 'PENDING' ? '1.5px solid #f87171' : '1px solid var(--border-color)';
            card.style.borderRadius = '12px';
            card.style.padding = '1.25rem';
            card.style.backgroundColor = project.status === 'PENDING' ? '#fffdfd' : '#ffffff';
            card.style.display = 'flex';
            card.style.flexDirection = 'column';
            card.style.boxShadow = '0 2px 4px rgba(0,0,0,0.02)';

            const statusMap = {
                SCHEDULED: { label: 'Scheduled', bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
                PENDING: { label: 'Pending', bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
                IN_PROGRESS: { label: 'In Progress', bg: '#ddfdf7', color: '#049f82', border: '#a7f3d0' },
                COMPLETED: { label: 'Completed', bg: '#d1fae5', color: '#15803d', border: '#34d399' },
                CANCELLED: { label: 'Cancelled', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' }
            };

            const statusInfo = statusMap[project.status] || { label: project.status, bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };

            const autoPendingBadge = project.autoPendingAt
                ? `<span style="background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; font-size: 0.7rem; font-weight: 700; padding: 2px 8px; border-radius: 4px; margin-left: 6px; text-transform: uppercase;">Automatic</span>`
                : '';

            let calendarBadge = '';
            if (project.calendarEventId) {
                if (project.calendarRsvpStatus === 'accepted') {
                    calendarBadge = `<span style="background: #d1fae5; color: #15803d; border: 1px solid #34d399; padding: 0.25rem 0.65rem; border-radius: 20px; font-size: 0.75rem; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;"><i class="fas fa-calendar-check"></i> Calendar: Accepted</span>`;
                } else if (project.calendarRsvpStatus === 'declined') {
                    calendarBadge = `<span style="background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; padding: 0.25rem 0.65rem; border-radius: 20px; font-size: 0.75rem; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;"><i class="fas fa-calendar-times"></i> Calendar: Declined</span>`;
                } else {
                    calendarBadge = `<span style="background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; padding: 0.25rem 0.65rem; border-radius: 20px; font-size: 0.75rem; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;"><i class="fas fa-clock"></i> Calendar: Awaiting RSVP</span>`;
                }
            }

            const reasonBlock = (project.status === 'PENDING' && project.pendingReason)
                ? `<div style="margin-top: 0.5rem; font-size: 0.85rem; color: #b91c1c; background: #fff5f5; border: 1px solid #fed7d7; padding: 0.5rem 0.75rem; border-radius: 6px; line-height: 1.4;">
                    <strong>Reason:</strong> ${escapeHtml(project.pendingReason)}
                   </div>`
                : '';

            const dateDisplay = formatProjectWATDateTime(project.plannedStartAt);

            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 0.75rem;">
                    <div>
                        <h4 style="margin: 0 0 0.25rem 0; font-size: 1.1rem; color: var(--text-dark); display: flex; align-items: center; gap: 0.5rem;">
                            ${escapeHtml(project.customerName || 'Valued Customer')}
                            <span style="font-size: 0.75rem; font-weight: 600; color: var(--muted); background: #f8fafc; padding: 2px 6px; border-radius: 4px; border: 1px solid #e2e8f0;">Config #${escapeHtml(project.configId || 'N/A')}</span>
                        </h4>
                        <div style="font-size: 0.85rem; color: var(--muted);">
                            <i class="fas fa-envelope"></i> ${escapeHtml(project.customerEmail || 'No email')} 
                            ${project.customerPhone ? `&bull; <i class="fas fa-phone"></i> ${escapeHtml(project.customerPhone)}` : ''}
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                        <span style="background: ${statusInfo.bg}; color: ${statusInfo.color}; border: 1px solid ${statusInfo.border}; padding: 0.25rem 0.75rem; border-radius: 20px; font-size: 0.8rem; font-weight: 700;">
                            ${statusInfo.label}
                        </span>
                        ${autoPendingBadge}
                        ${calendarBadge}
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.75rem; background: #f8fafc; padding: 0.75rem 1rem; border-radius: 8px; border: 1px solid #e2e8f0; margin-bottom: 0.75rem; font-size: 0.85rem;">
                    <div>
                        <strong style="color: var(--muted); display: block; font-size: 0.75rem; text-transform: uppercase;">System Package</strong>
                        <span style="color: var(--text-dark); font-weight: 600;">${escapeHtml(project.configName || 'Solar Installation')}</span>
                    </div>
                    <div>
                        <strong style="color: var(--muted); display: block; font-size: 0.75rem; text-transform: uppercase;">Planned Commencement</strong>
                        <span style="color: var(--primary); font-weight: 700;">${dateDisplay}</span>
                    </div>
                </div>

                ${reasonBlock}

                <div style="display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.75rem; flex-wrap: wrap;">
                    ${project.plannedStartAt ? `
                        <button class="btn btn-outline btn-project-invite-calendar" data-id="${project.id}" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; color: #0369a1; border-color: #0284c7; background: #f0f9ff;">
                            <i class="fas fa-calendar-plus"></i> ${project.calendarEventId ? 'Re-send Calendar Invite' : 'Add to Calendar'}
                        </button>
                    ` : ''}
                    ${(project.calendarEventId && project.calendarRsvpStatus === 'needsAction') ? `
                        <button class="btn btn-outline btn-project-sync-rsvp" data-id="${project.id}" title="Check if customer has accepted invitation" style="width: auto; padding: 0.35rem 0.65rem; font-size: 0.8rem; color: #b45309; border-color: #f59e0b; background: #fffbeb;">
                            <i class="fas fa-sync-alt"></i> Check RSVP
                        </button>
                    ` : ''}
                    ${project.calendarEventLink ? `
                        <a href="${escapeHtml(project.calendarEventLink)}" target="_blank" class="btn btn-outline" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; text-decoration: none; color: var(--text-dark); display: inline-flex; align-items: center; gap: 4px;">
                            <i class="fas fa-external-link-alt"></i> View on Calendar
                        </a>
                    ` : ''}
                    ${project.status === 'PENDING' ? `
                        <button class="btn btn-primary btn-move-scheduled" data-id="${project.id}" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; background: #0284c7; border-color: #0284c7;">
                            <i class="fas fa-calendar-plus"></i> Schedule New Date
                        </button>
                        <button class="btn btn-primary btn-move-in-progress" data-id="${project.id}" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; background: var(--primary);">
                            <i class="fas fa-play"></i> Start (In Progress)
                        </button>
                    ` : ''}
                    ${project.status === 'IN_PROGRESS' ? `
                        <button class="btn btn-primary btn-mark-completed" data-id="${project.id}" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; background: #15803d; border-color: #15803d;">
                            <i class="fas fa-check-circle"></i> Mark Completed
                        </button>
                    ` : ''}
                    ${project.configId ? `
                        <button class="btn btn-project-download-receipt" data-id="${project.id}" title="Download official PDF receipt" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem; font-weight: 700; color: #ffffff; background: #16a34a; border: 1px solid #15803d; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
                            <i class="fas fa-file-pdf"></i> Download Receipt
                        </button>
                    ` : ''}
                    <button class="btn btn-outline btn-edit-project-status" data-id="${project.id}" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.8rem;">
                        <i class="fas fa-edit"></i> Edit Status / Time
                    </button>
                </div>
            `;

            container.appendChild(card);
        });

        // Attach Card Button Listeners
        container.querySelectorAll('.btn-project-download-receipt').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                const origHtml = btn.innerHTML;
                btn.disabled = true;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Downloading...`;
                try {
                    await downloadProjectReceipt(id);
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            });
        });

        // Attach Card Button Listeners
        container.querySelectorAll('.btn-project-invite-calendar').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                await sendProjectCalendarInvite(id);
            });
        });

        container.querySelectorAll('.btn-project-sync-rsvp').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                const origHtml = btn.innerHTML;
                btn.disabled = true;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Checking...`;
                try {
                    const res = await adminFetch(`/api/admin/projects/${id}/sync-rsvp`, { method: 'POST' });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Failed to sync RSVP.');
                    await loadAdminProjectsList();
                    alert(`Google Calendar RSVP status: ${data.calendarRsvpStatus}`);
                } catch (err) {
                    alert('Error checking RSVP: ' + err.message);
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            });
        });

        // Attach Card Button Listeners
        container.querySelectorAll('.btn-move-scheduled').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                openProjectStatusModal(id, 'SCHEDULED');
            });
        });

        container.querySelectorAll('.btn-move-in-progress').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                if (confirm('Are you sure you want to move this project directly to IN_PROGRESS?')) {
                    await updateProjectStatus(id, { status: 'IN_PROGRESS' });
                }
            });
        });

        container.querySelectorAll('.btn-mark-completed').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                if (confirm('Are you sure you want to mark this project as COMPLETED?')) {
                    await updateProjectStatus(id, { status: 'COMPLETED' });
                }
            });
        });

        container.querySelectorAll('.btn-edit-project-status').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                openProjectStatusModal(id);
            });
        });
    };

    const openProjectStatusModal = (projectId, preselectedStatus) => {
        const project = state.loadedProjects.find(p => p.id === projectId);
        if (!project) return;

        const modal = document.getElementById('project-status-modal');
        const idInput = document.getElementById('modal-project-id');
        const statusSelect = document.getElementById('modal-project-status');
        const dateInput = document.getElementById('modal-planned-start-at');
        const reasonInput = document.getElementById('modal-pending-reason');
        const reasonGroup = document.getElementById('modal-reason-group');
        const dateGroup = document.getElementById('modal-date-time-group');

        if (!modal) return;

        idInput.value = projectId;
        statusSelect.value = preselectedStatus || project.status || 'SCHEDULED';

        // Format plannedStartAt for datetime-local input (YYYY-MM-DDTHH:mm)
        if (project.plannedStartAt) {
            try {
                const d = new Date(project.plannedStartAt);
                // Convert to local or Lagos time ISO string for datetime-local
                // Add offset for WAT (UTC+1)
                const watDate = new Date(d.getTime() + (1 * 60 * 60 * 1000));
                const isoLocal = watDate.toISOString().slice(0, 16);
                dateInput.value = isoLocal;
            } catch (e) {
                dateInput.value = '';
            }
        } else {
            dateInput.value = '';
        }

        reasonInput.value = project.pendingReason || '';

        const updateVisibility = () => {
            const st = statusSelect.value;
            if (st === 'PENDING') {
                reasonGroup.style.display = 'block';
            } else {
                reasonGroup.style.display = 'none';
            }
        };

        statusSelect.onchange = updateVisibility;
        updateVisibility();

        modal.style.display = 'flex';
    };

    const updateProjectStatus = async (projectId, payload, reload = true) => {
        try {
            const response = await adminFetch(`/api/admin/projects/${projectId}/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.error || 'Failed to update project.');
            }

            if (reload) {
                alert(data.message || 'Project updated successfully.');
                const modal = document.getElementById('project-status-modal');
                if (modal) modal.style.display = 'none';
                await loadAdminProjectsList();
            }
        } catch (err) {
            alert('Error: ' + err.message);
            throw err;
        }
    };

    const downloadProjectReceipt = async (projectId) => {
        try {
            const res = await adminFetch(`/api/admin/projects/${projectId}/receipt-pdf`);
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.error || 'Failed to download receipt PDF.');
            }

            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `SwiphtGreen_Receipt_${projectId}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            alert('Error downloading receipt: ' + err.message);
        }
    };

    const sendProjectCalendarInvite = async (projectId) => {
        const btn = document.querySelector(`.btn-project-invite-calendar[data-id="${projectId}"]`) || document.getElementById('btn-project-add-calendar');
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Adding to Calendar...`;
        }

        try {
            const response = await adminFetch(`/api/admin/projects/${projectId}/calendar-invite`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });

            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.error || 'Failed to dispatch calendar invitation.');
            }

            alert(data.message || 'Kickoff event added to Google Calendar and invite dispatched to customer!');
            const modal = document.getElementById('project-status-modal');
            if (modal) modal.style.display = 'none';

            await loadAdminProjectsList();
        } catch (err) {
            alert('Calendar Invitation Error: ' + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        }
    };

    const loadPortalData = async (user) => {
        if (!user) return;
        state.currentUser = user;

        // Update Header Login Button
        updateHeaderLoginBtn(user);

        const elDashboardSection = document.getElementById('dashboard-section');
        const elAdminSection = document.getElementById('admin-section');
        
        // Load Customer History
        await loadCustomerHistory();

        // Check if Staff Role
        const role = user.role;
        if (role === 'ADMIN' || role === 'SURVEYOR' || role === 'SALES') {
            if (elAdminSection) elAdminSection.style.display = 'block';
            if (elDashboardSection) elDashboardSection.style.display = 'none';
            toggleConfiguratorVisibility(false);

            // Welcome name and role in Admin Control Console
            const elWelcomeMsg = document.getElementById('admin-welcome-msg');
            if (elWelcomeMsg) {
                elWelcomeMsg.innerHTML = `<i class="fas fa-user-circle"></i> Welcome, ${escapeHtml(user.firstName || 'Staff')}! (${escapeHtml(user.role)})`;
            }

            const tabApprovals = document.getElementById('admin-tab-approvals');
            if (tabApprovals) {
                tabApprovals.style.display = (role === 'ADMIN') ? 'block' : 'none';
            }

            const tabInvestors = document.getElementById('admin-tab-investors');
            if (tabInvestors) {
                tabInvestors.style.display = (role === 'ADMIN') ? 'block' : 'none';
            }

            const tabLinks = document.getElementById('admin-tab-links');
            if (tabLinks) {
                tabLinks.style.display = 'block';
            }

            const tabGiftPower = document.getElementById('admin-tab-gift-power');
            if (tabGiftPower) {
                tabGiftPower.style.display = 'block';
            }

            const tabProjects = document.getElementById('admin-tab-projects');
            if (tabProjects) {
                tabProjects.style.display = 'block';
            }

            await loadAdminPortal();
            if (role === 'ADMIN') {
                await loadAdminInvestorLists();
            }
        } else {
            if (elAdminSection) elAdminSection.style.display = 'none';
            if (elDashboardSection) elDashboardSection.style.display = 'block';
            toggleConfiguratorVisibility(true);

            // Check if they are an investor
            try {
                const invRes = await fetch('/api/investor/me');
                if (invRes.ok) {
                    const invData = await invRes.json();
                    const tabInvestmentsBtn = document.getElementById('tab-investments');
                    if (invData.success && invData.isInvestor) {
                        if (tabInvestmentsBtn) tabInvestmentsBtn.style.display = 'block';
                        renderInvestorDashboard(invData);

                        // If they have no saved configs, auto-switch to Investments tab!
                        if (!state.historyCount || state.historyCount === 0) {
                            setTimeout(() => {
                                if (tabInvestmentsBtn) tabInvestmentsBtn.click();
                            }, 150);
                        }
                    } else {
                        if (tabInvestmentsBtn) tabInvestmentsBtn.style.display = 'none';
                    }
                }
            } catch (invErr) {
                console.error('[Dashboard] Error checking investor status:', invErr);
            }
        }
    };

    const loadCustomerHistory = async () => {
        try {
            const response = await fetch('/api/configs/history');
            if (!response.ok) throw new Error('Failed to fetch configuration history.');
            const data = await response.json();
            const history = data.history || [];

            state.loadedCustomerConfigs = history;
            state.historyCount = history.length;

            renderSavedConfigsList(history);
            renderSurveysList(history);
        } catch (err) {
            console.error('[Dashboard] Error loading history:', err);
            state.historyCount = 0;
        }
    };

    const renderSavedConfigsList = (history) => {
        const listContainer = document.getElementById('saved-configs-list');
        if (!listContainer) return;

        state.loadedCustomerConfigs = history || [];

        if (!history || history.length === 0) {
            listContainer.innerHTML = '<p style="font-size: 0.9rem; color: var(--muted); padding: 0.5rem 0;">No saved configurations found.</p>';
            return;
        }

        let html = '<div class="list-row-container" role="list">';
        history.forEach((cfg, idx) => {
            try {
                const rowKey = cfg?.configId || `saved-cfg-${idx}`;
                const isOpen = openCustomerConfigKeys.has(rowKey);

                const createdDate = cfg?.createdAt ? new Date(cfg.createdAt) : null;
                const formattedDate = createdDate && !isNaN(createdDate.getTime())
                    ? createdDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                    : 'Saved recently';

                const displayStatus = cfg?.surveyAppointment?.status || cfg?.status || 'SAVED';
                const statusInfo = getStatusBadgeInfo(displayStatus);

                let surveyBannerHtml = '';
                const apptDateRaw = cfg?.surveyAppointment?.dateTimeWAT || cfg?.surveyAppointment?.requestedTimeSlot || cfg?.surveyAppointment?.requestedDate;
                if (apptDateRaw) {
                    const apptD = new Date(apptDateRaw);
                    const formattedApptDate = !isNaN(apptD.getTime())
                        ? apptD.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' WAT'
                        : 'Date to be confirmed';

                    if (displayStatus === 'CONFIRMED' || cfg?.surveyAppointment?.rsvpStatus === 'accepted') {
                        surveyBannerHtml = `
                            <div style="margin: 0.6rem 0; padding: 0.6rem 0.85rem; background-color: #ecfdf5; border: 1px solid #10b981; border-radius: 6px; font-size: 0.85rem; color: #065f46; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem;">
                                <span><i class="fas fa-check-circle" style="color: #10b981;"></i> <strong>Survey Confirmed:</strong> ${escapeHtml(formattedApptDate)} <span style="font-size: 0.7rem; font-weight: 700; background: #10b981; color: #fff; padding: 0.1rem 0.35rem; border-radius: 3px; margin-left: 0.25rem;">RSVP YES</span></span>
                                ${cfg?.surveyAppointment?.hangoutLink ? `<a href="${escapeHtml(cfg.surveyAppointment.hangoutLink)}" target="_blank" class="btn btn-primary break-anywhere" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;"><i class="fas fa-video"></i> Join Meet</a>` : ''}
                            </div>
                        `;
                    } else if (displayStatus === 'AWAITING_RSVP') {
                        surveyBannerHtml = `
                            <div style="margin: 0.6rem 0; padding: 0.6rem 0.85rem; background-color: #fffbeb; border: 1px solid #f59e0b; border-radius: 6px; font-size: 0.85rem; color: #92400e; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem;">
                                <span><i class="fas fa-clock" style="color: #f59e0b;"></i> <strong>Survey Scheduled:</strong> ${escapeHtml(formattedApptDate)} <span style="font-size: 0.7rem; font-weight: 700; background: #f59e0b; color: #fff; padding: 0.1rem 0.35rem; border-radius: 3px; margin-left: 0.25rem;">AWAITING RSVP</span></span>
                                <span style="font-size: 0.8rem; color: #b45309; font-style: italic;">Please accept calendar invite</span>
                            </div>
                        `;
                    }
                }

                const name = cfg?.configName || 'Custom Configuration';
                const priceNgn = cfg?.pricing?.totalCapExNgn ? `₦${Math.round(cfg.pricing.totalCapExNgn).toLocaleString('en-NG')}` : '';
                const panelCount = cfg?.specs?.panelCount ?? 0;
                const panelWattage = cfg?.specs?.panelWattage ?? 0;
                const inverterCount = cfg?.specs?.inverterCount ?? 0;
                const inverterModel = cfg?.specs?.inverterModel || 'N/A';
                const bat5 = cfg?.specs?.battery5kwhCount ?? 0;
                const bat15 = cfg?.specs?.battery15kwhCount ?? 0;
                const storageKwh = (bat5 * 5) + (bat15 * 15);

                html += `
                    <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-cfg-${escapeHtml(rowKey)}" role="listitem">
                        <button type="button" 
                                class="list-row-header two-line-header" 
                                id="saved-cfg-header-${escapeHtml(rowKey)}"
                                data-id="${escapeHtml(rowKey)}"
                                aria-expanded="${isOpen ? 'true' : 'false'}"
                                aria-controls="saved-cfg-body-${escapeHtml(rowKey)}">
                            <div class="list-row-content">
                                <div class="list-row-line1">
                                    <span class="list-row-name break-anywhere">${escapeHtml(name)}</span>
                                </div>
                                <div class="list-row-line2">
                                    <span class="list-row-date break-anywhere"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${escapeHtml(formattedDate)}</span>
                                    ${priceNgn ? `<span class="list-row-amount">${escapeHtml(priceNgn)}</span>` : ''}
                                    <span class="status ${statusInfo.statusClass} list-row-status">${escapeHtml(statusInfo.label)}</span>
                                </div>
                            </div>
                            <div class="list-row-chevron-wrapper">
                                <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                            </div>
                        </button>
                        <div class="list-row-body" 
                             id="saved-cfg-body-${escapeHtml(rowKey)}" 
                             role="region" 
                             aria-labelledby="saved-cfg-header-${escapeHtml(rowKey)}"
                             aria-hidden="${isOpen ? 'false' : 'true'}">
                            ${surveyBannerHtml}
                            <div class="list-row-details" style="margin-top: 0.5rem;">
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Solar Panels</span>
                                    <span class="list-row-detail-value break-anywhere">${escapeHtml(panelCount)} x ${escapeHtml(panelWattage)}W</span>
                                </div>
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Inverter System</span>
                                    <span class="list-row-detail-value break-anywhere">${escapeHtml(inverterCount)} x ${escapeHtml(inverterModel)}</span>
                                </div>
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Battery Storage</span>
                                    <span class="list-row-detail-value break-anywhere">${escapeHtml(storageKwh)} kWh storage</span>
                                </div>
                                ${priceNgn ? `
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Total Estimate</span>
                                    <span class="list-row-detail-value break-anywhere" style="font-weight: 700; color: var(--primary);">${escapeHtml(priceNgn)}</span>
                                </div>` : ''}
                            </div>
                            ${cfg?.notes ? `
                            <div class="list-row-detail-item" style="margin-top: 0.65rem;">
                                <span class="list-row-detail-label">Design Notes</span>
                                <span class="list-row-detail-value list-row-notes notes-text break-anywhere" style="white-space: pre-wrap;">${escapeHtml(cfg.notes)}</span>
                            </div>` : ''}
                            <div class="list-row-actions" style="margin-top: 0.75rem;">
                                ${displayStatus === 'SAVED' ? `<button class="btn btn-primary btn-request-survey break-anywhere" data-id="${escapeHtml(cfg.configId)}" style="width: auto;"><i class="fas fa-calendar-plus"></i> Request Virtual Survey</button>` : ''}
                                <button class="btn btn-outline btn-load-config break-anywhere" data-id="${escapeHtml(cfg.configId)}" style="width: auto;"><i class="fas fa-sliders-h"></i> Apply to Workspace</button>
                                <button class="btn btn-outline btn-danger btn-delete-config break-anywhere" data-id="${escapeHtml(cfg.configId)}" style="width: auto;"><i class="fas fa-trash-alt"></i> Delete</button>
                            </div>
                            <div class="list-row-config-id break-anywhere" style="font-size: 0.75rem; color: var(--muted); margin-top: 0.65rem; font-family: monospace;">
                                Reference ID: ${escapeHtml(cfg?.configId || 'N/A')}
                            </div>
                        </div>
                    </div>
                `;
            } catch (rowErr) {
                console.error('[SavedConfigs] Failed to render config row:', rowErr, cfg);
                html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
            }
        });
        html += '</div>';

        listContainer.innerHTML = html;

        // Wire accordion toggles
        listContainer.querySelectorAll('.list-row-header').forEach(btn => {
            const toggle = () => {
                const rowKey = btn.getAttribute('data-id');
                const row = document.getElementById(`list-row-cfg-${rowKey}`);
                const body = document.getElementById(`saved-cfg-body-${rowKey}`);
                if (!row || !body) return;
                const willOpen = !row.classList.contains('is-open');
                row.classList.toggle('is-open', willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                body.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
                if (willOpen) {
                    openCustomerConfigKeys.add(rowKey);
                } else {
                    openCustomerConfigKeys.delete(rowKey);
                }
            };

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggle();
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    toggle();
                }
            });
        });

        // Add event listeners to apply buttons
        listContainer.querySelectorAll('.btn-load-config').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                let cfg;
                try {
                    cfg = await getCustomerConfigById(configId);
                } catch (error) {
                    alert(`Could not load configuration: ${error.message}`);
                    return;
                }
                if (!cfg) {
                    alert('This configuration is no longer available.');
                    return;
                }

                const status = cfg?.surveyAppointment?.status || cfg?.status;
                if (['CONFIRMED', 'INVOICED', 'RECEIPT_ISSUED'].includes(status)) {
                    alert('This configuration is locked because a survey/invoice is already in progress.');
                    return;
                }

                const specs = cfg?.specs || {};
                state.panelCount = parseInt(specs.panelCount || 0, 10);
                state.panelWattage = parseInt(specs.panelWattage || 500, 10);
                state.inverterModel = specs.inverterModel || '5KVA';
                state.inverterCount = parseInt(specs.inverterCount || 0, 10);
                state.battery5kwhCount = parseInt(specs.battery5kwhCount || 0, 10);
                state.battery15kwhCount = parseInt(specs.battery15kwhCount || 0, 10);

                // Run recalculation to sync the UI
                recalculateCustom();
                alert('Configuration successfully loaded into workspace!');
            });
        });

        listContainer.querySelectorAll('.btn-request-survey').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                const cfg = await getCustomerConfigById(configId);
                if (cfg) openSurveyRequestModal(cfg.configId);
            });
        });

        listContainer.querySelectorAll('.btn-delete-config').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                if (!configId) return;

                const cfg = await getCustomerConfigById(configId);
                if (!cfg) {
                    alert('This configuration is no longer available.');
                    return;
                }

                if (!confirm('Delete this saved configuration? This cannot be undone.')) {
                    return;
                }

                try {
                    const response = await fetch('/api/configs/delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Delete failed.');
                    alert('Configuration deleted successfully.');
                    await loadCustomerHistory();
                } catch (err) {
                    alert('Could not delete configuration: ' + err.message);
                }
            });
        });
    };

    const getCustomerConfigById = async (configId) => {
        let config = (state.loadedCustomerConfigs || []).find(item => String(item?.configId) === String(configId));
        if (config) return config;

        const response = await adminFetch('/api/configs/history');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to fetch configuration history.');
        state.loadedCustomerConfigs = data.history || [];
        config = state.loadedCustomerConfigs.find(item => String(item?.configId) === String(configId));
        return config || null;
    };

    const checkCalendarStatus = async (configId) => {
        try {
            const response = await fetch(`/api/configs/calendar-status?configId=${encodeURIComponent(configId)}`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to check calendar status.');
            let msg = `Booking status: ${data.status}`;
            if (data.rsvpStatus) {
                const rsvpText = data.rsvpStatus === 'accepted' ? 'Accepted (Confirmed)' : (data.rsvpStatus === 'declined' ? 'Declined' : 'Pending Response');
                msg += `\nRSVP Status: ${rsvpText}`;
            }
            alert(msg);
            await loadCustomerHistory();
        } catch (err) {
            alert('Could not verify calendar status: ' + err.message);
            console.error('[CalendarStatus] Error:', err);
        }
    };

    const renderSurveysList = (history) => {
        const listContainer = document.getElementById('surveys-list');
        if (!listContainer) return;

        // Filter out configs that have survey appointments
        const surveys = (history || []).filter(c => c?.surveyAppointment);

        if (surveys.length === 0) {
            listContainer.innerHTML = '<p style="font-size: 0.9rem; color: var(--muted); padding: 0.5rem 0;">No virtual surveys scheduled yet.</p>';
            return;
        }

        const parseDateOrNull = (dateVal) => {
            if (!dateVal) return null;
            const d = new Date(dateVal);
            const time = d.getTime();
            return isNaN(time) ? null : time;
        };

        // Sort: Action-required (AWAITING_RSVP) first, then valid upcoming ascending, then past newest-first, then missing/invalid last.
        surveys.sort((a, b) => {
            const aAction = a?.status === 'AWAITING_RSVP' || a?.surveyAppointment?.status === 'AWAITING_RSVP';
            const bAction = b?.status === 'AWAITING_RSVP' || b?.surveyAppointment?.status === 'AWAITING_RSVP';
            if (aAction && !bAction) return -1;
            if (!aAction && bAction) return 1;

            const aRaw = a?.surveyAppointment?.dateTimeWAT || a?.surveyAppointment?.requestedTimeSlot || a?.surveyAppointment?.requestedDate;
            const bRaw = b?.surveyAppointment?.dateTimeWAT || b?.surveyAppointment?.requestedTimeSlot || b?.surveyAppointment?.requestedDate;
            const aTime = parseDateOrNull(aRaw);
            const bTime = parseDateOrNull(bRaw);

            const aHasDate = aTime !== null;
            const bHasDate = bTime !== null;

            if (!aHasDate && !bHasDate) return 0;
            if (!aHasDate) return 1;
            if (!bHasDate) return -1;

            const now = Date.now();
            const aUpcoming = aTime >= now;
            const bUpcoming = bTime >= now;

            if (aUpcoming && !bUpcoming) return -1;
            if (!aUpcoming && bUpcoming) return 1;

            if (aUpcoming && bUpcoming) {
                return aTime - bTime;
            }

            return bTime - aTime;
        });

        let html = '<div class="list-row-container" role="list">';
        surveys.forEach((cfg, idx) => {
            try {
                const rowKey = cfg?.configId || `survey-${idx}`;
                const isAwaitingRsvp = cfg?.status === 'AWAITING_RSVP' || cfg?.surveyAppointment?.status === 'AWAITING_RSVP';

                // Surveys awaiting RSVP start open by default; others start collapsed unless user toggled
                const isOpen = customerSurveyInteractionTracked.has(rowKey)
                    ? openCustomerSurveyKeys.has(rowKey)
                    : isAwaitingRsvp;
                if (isOpen) {
                    openCustomerSurveyKeys.add(rowKey);
                }

                const apptDateRaw = cfg?.surveyAppointment?.dateTimeWAT || cfg?.surveyAppointment?.requestedTimeSlot || cfg?.surveyAppointment?.requestedDate;
                const apptTime = parseDateOrNull(apptDateRaw);

                let shortSchedule = 'Date to be confirmed';
                let fullFormattedDate = 'Date to be confirmed';
                if (apptTime !== null) {
                    const apptDate = new Date(apptTime);
                    const shortDateStr = apptDate.toLocaleDateString('en-US', {
                        weekday: 'short', month: 'short', day: 'numeric'
                    });
                    const shortTimeStr = apptDate.toLocaleTimeString('en-US', {
                        hour: 'numeric', minute: '2-digit'
                    }) + ' WAT';
                    shortSchedule = `${shortDateStr} · ${shortTimeStr}`;
                    fullFormattedDate = apptDate.toLocaleDateString('en-US', {
                        weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    }) + ' WAT';
                }

                const statusInfo = getStatusBadgeInfo(cfg?.surveyAppointment?.status || cfg?.status);

                let calloutBoxHtml = '';
                if (isAwaitingRsvp) {
                    calloutBoxHtml = `
                        <div style="margin: 0.75rem 0; padding: 0.85rem; background-color: #fffbeb; border: 1.5px solid #f59e0b; border-radius: 8px;">
                            <div style="color: #92400e; font-weight: 700; margin-bottom: 0.35rem;">
                                <i class="fas fa-exclamation-triangle" style="color: #f59e0b;"></i> Action Required: Confirm Attendance
                            </div>
                            <div class="break-anywhere" style="font-size: 0.85rem; color: #78350f; line-height: 1.4;">
                                A Google Calendar invite was sent to your email for <strong>${escapeHtml(fullFormattedDate)}</strong>. Please open the calendar invite and select <strong>'Yes'</strong> to confirm your slot.
                            </div>
                            <div class="survey-callout-actions" style="margin-top: 0.65rem; display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                                ${cfg?.surveyAppointment?.hangoutLink ? `
                                <a href="${escapeHtml(cfg.surveyAppointment.hangoutLink)}" target="_blank" class="btn btn-primary break-anywhere" style="width: auto;">
                                    <i class="fas fa-video"></i> Open Google Meet Link
                                </a>` : ''}
                                <button class="btn btn-outline btn-check-calendar break-anywhere" data-id="${escapeHtml(cfg?.configId || '')}" style="width: auto;">
                                    <i class="fas fa-sync-alt"></i> I've Accepted, Refresh Status
                                </button>
                            </div>
                        </div>
                    `;
                } else if (cfg?.status === 'CONFIRMED' || cfg?.surveyAppointment?.status === 'CONFIRMED') {
                    calloutBoxHtml = `
                        <div style="margin: 0.75rem 0; padding: 0.85rem; background-color: #ecfdf5; border: 1.5px solid #10b981; border-radius: 8px;">
                            <div style="color: #065f46; font-weight: 700; margin-bottom: 0.35rem;">
                                <i class="fas fa-check-circle" style="color: #10b981;"></i> You're All Set! Attendance Confirmed.
                            </div>
                            <div class="break-anywhere" style="font-size: 0.85rem; color: #047857; line-height: 1.4;">
                                You have confirmed attendance for <strong>${escapeHtml(fullFormattedDate)}</strong>. Our lead surveyor or technical specialist will meet you in the virtual room.
                            </div>
                            ${cfg?.surveyAppointment?.hangoutLink ? `
                            <div class="survey-callout-actions" style="margin-top: 0.65rem;">
                                <a href="${escapeHtml(cfg.surveyAppointment.hangoutLink)}" target="_blank" class="btn btn-primary break-anywhere" style="width: auto;">
                                    <i class="fas fa-video"></i> Join Google Meet Video Call
                                </a>
                            </div>` : ''}
                        </div>
                    `;
                }

                const pvKw = cfg?.systemMetrics?.pv_kWp ? cfg.systemMetrics.pv_kWp : (cfg?.specs?.panelCount ? (((cfg.specs.panelCount * (cfg?.specs?.panelWattage || 500))) / 1000).toFixed(2) : '');

                html += `
                    <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-survey-${escapeHtml(rowKey)}" role="listitem">
                        <button type="button" 
                                class="list-row-header two-line-header" 
                                id="survey-header-${escapeHtml(rowKey)}"
                                data-id="${escapeHtml(rowKey)}"
                                aria-expanded="${isOpen ? 'true' : 'false'}"
                                aria-controls="survey-body-${escapeHtml(rowKey)}">
                            <div class="list-row-content">
                                <div class="list-row-line1">
                                    <span class="list-row-name break-anywhere">${escapeHtml(cfg?.configName || 'Virtual Solar Survey')}</span>
                                </div>
                                <div class="list-row-line2">
                                    <span class="list-row-date break-anywhere"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${escapeHtml(shortSchedule)}</span>
                                    <span class="status ${statusInfo.statusClass} list-row-status">${escapeHtml(statusInfo.label)}</span>
                                </div>
                            </div>
                            <div class="list-row-chevron-wrapper">
                                <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                            </div>
                        </button>
                        <div class="list-row-body" 
                             id="survey-body-${escapeHtml(rowKey)}" 
                             role="region" 
                             aria-labelledby="survey-header-${escapeHtml(rowKey)}"
                             aria-hidden="${isOpen ? 'false' : 'true'}">
                            <div class="list-row-details">
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Scheduled Date & Time</span>
                                    <span class="list-row-detail-value break-anywhere">${escapeHtml(fullFormattedDate)}</span>
                                </div>
                                ${cfg?.customerPhone ? `
                                <div class="list-row-detail-item">
                                    <span class="list-row-detail-label">Phone Contact</span>
                                    <span class="list-row-detail-value break-anywhere list-row-phone">${escapeHtml(cfg.customerPhone)}</span>
                                </div>` : ''}
                            </div>
                            ${calloutBoxHtml}
                            ${cfg?.notes ? `
                            <div class="list-row-detail-item" style="margin-top: 0.65rem;">
                                <span class="list-row-detail-label">Survey Notes</span>
                                <span class="list-row-detail-value list-row-notes notes-text break-anywhere" style="white-space: pre-wrap;">${escapeHtml(cfg.notes)}</span>
                            </div>` : ''}
                            ${pvKw ? `
                            <div class="break-anywhere" style="font-size: 0.85rem; color: var(--muted); margin-top: 0.65rem;">
                                This virtual technical survey is associated with your ${escapeHtml(pvKw)} kWp Solar Configuration.
                            </div>` : ''}
                            <div class="list-row-config-id break-anywhere" style="font-size: 0.75rem; color: var(--muted); margin-top: 0.65rem; font-family: monospace;">
                                Reference ID: ${escapeHtml(cfg?.configId || 'N/A')}
                            </div>
                        </div>
                    </div>
                `;
            } catch (rowErr) {
                console.error('[SurveysList] Failed to render survey row:', rowErr, cfg);
                html += '<div class="list-row" style="padding: 0.75rem 1rem; color: var(--muted); font-size: 0.85rem; font-style: italic;"><i class="fas fa-exclamation-circle"></i> This item couldn\'t be displayed</div>';
            }
        });
        html += '</div>';

        listContainer.innerHTML = html;

        // Wire up accordion toggle on list-row-header
        listContainer.querySelectorAll('.list-row-header').forEach(btn => {
            const toggle = () => {
                const rowKey = btn.getAttribute('data-id');
                const row = document.getElementById(`list-row-survey-${rowKey}`);
                const body = document.getElementById(`survey-body-${rowKey}`);
                if (!row || !body) return;
                customerSurveyInteractionTracked.add(rowKey);
                const willOpen = !row.classList.contains('is-open');
                row.classList.toggle('is-open', willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                body.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
                if (willOpen) {
                    openCustomerSurveyKeys.add(rowKey);
                } else {
                    openCustomerSurveyKeys.delete(rowKey);
                }
            };

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggle();
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    toggle();
                }
            });
        });

        // Add event listeners to calendar status buttons for pending survey appointments
        listContainer.querySelectorAll('.btn-check-calendar').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                const config = await getCustomerConfigById(configId);
                if (config) await checkCalendarStatus(config.configId);
            });
        });
    };

    window.renderSavedConfigsList = renderSavedConfigsList;
    window.renderSurveysList = renderSurveysList;
    window.renderInvestorDashboard = renderInvestorDashboard;

    let adminTabState = {};

    const isNewer = (itemTime, lastSeenTime) => {
        if (!itemTime) return false;
        if (!lastSeenTime) return true;
        return new Date(itemTime) > new Date(lastSeenTime);
    };

    const toggleTabBadge = (tabKey, show) => {
        const map = {
            slots: 'admin-tab-slots',
            configs: 'admin-tab-configs',
            approvals: 'admin-tab-approvals',
            investors: 'admin-tab-investors',
            giftPower: 'admin-tab-gift-power'
        };
        const elId = map[tabKey];
        if (!elId) return;

        const el = document.getElementById(elId);
        if (!el) return;

        let badge = el.querySelector('.tab-badge-dot');
        if (show) {
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'tab-badge-dot';
                el.appendChild(badge);
            }
        } else {
            if (badge) {
                badge.remove();
            }
        }
    };

    const markTabAsSeen = async (tabName) => {
        try {
            await adminFetch(`/api/admin/tab-state/${tabName}`, { method: 'POST' });
            toggleTabBadge(tabName, false);
            adminTabState[tabName] = new Date().toISOString();
        } catch (err) {
            console.error(`Failed to mark tab ${tabName} as seen:`, err);
        }
    };

    const checkUnseenBadges = async () => {
        try {
            const stateRes = await adminFetch('/api/admin/tab-state');
            if (stateRes.ok) {
                adminTabState = await stateRes.json();
            }
        } catch (err) {
            console.error('Failed to load tab state:', err);
        }

        const configs = state.loadedAdminConfigs || [];
        
        // 1. Slots Tab
        const slots = configs.filter(c => c.surveyAppointment && c.surveyAppointment.dateTimeWAT);
        let newestSlot = null;
        slots.forEach(c => {
            const t = c.updatedAt || c.createdAt;
            if (t && (!newestSlot || new Date(t) > new Date(newestSlot))) newestSlot = t;
        });
        toggleTabBadge('slots', isNewer(newestSlot, adminTabState.slots));

        // 2. Configs Tab
        let newestConfig = null;
        configs.forEach(c => {
            const t = c.updatedAt || c.createdAt;
            if (t && (!newestConfig || new Date(t) > new Date(newestConfig))) newestConfig = t;
        });
        toggleTabBadge('configs', isNewer(newestConfig, adminTabState.configs));

        // 3. Approvals Tab
        const approvals = configs.filter(c => c.status === 'PENDING_APPROVAL');
        let newestApproval = null;
        approvals.forEach(c => {
            const t = c.updatedAt || c.createdAt;
            if (t && (!newestApproval || new Date(t) > new Date(newestApproval))) newestApproval = t;
        });
        toggleTabBadge('approvals', isNewer(newestApproval, adminTabState.approvals));

        // 4. Investors Tab
        try {
            const invRes = await adminFetch('/api/admin/investors');
            if (invRes.ok) {
                const invData = await invRes.json();
                let newestInvestor = null;
                if (invData.registrations) {
                    invData.registrations.forEach(r => {
                        const t = r.Timestamp || r.timestamp;
                        if (t && (!newestInvestor || new Date(t) > new Date(newestInvestor))) {
                            newestInvestor = t;
                        }
                    });
                }
                if (invData.breakdowns) {
                    invData.breakdowns.forEach(b => {
                        const t = b.Timestamp || b.timestamp;
                        if (t && (!newestInvestor || new Date(t) > new Date(newestInvestor))) {
                            newestInvestor = t;
                        }
                    });
                }
                toggleTabBadge('investors', isNewer(newestInvestor, adminTabState.investors));
            }
        } catch (err) {
            console.error('Failed to check investor badges:', err);
        }

        // 5. Gift Power Tab
        try {
            const gpRes = await adminFetch('/api/admin/gift-power-submissions');
            if (gpRes.ok) {
                const gpData = await gpRes.json();
                const submissions = gpData.submissions || [];
                let newestGP = null;
                submissions.forEach(lead => {
                    const t = lead.submittedAt || lead.updatedAt;
                    if (t && (!newestGP || new Date(t) > new Date(newestGP))) {
                        newestGP = t;
                    }
                });
                toggleTabBadge('giftPower', isNewer(newestGP, adminTabState.giftPower));
            }
        } catch (err) {
            console.error('Failed to check gift power badges:', err);
        }
    };

    const loadAdminPortal = async () => {
        try {
            const response = await adminFetch('/api/admin/configs');
            if (!response.ok) throw new Error('Failed to fetch admin configurations.');
            const data = await response.json();
            const configs = data.configs || [];

            // Store configs globally for search filtering
            state.loadedAdminConfigs = configs;

            // Calculate stats
            const userConfigsCount = configs.filter(c => c.createdBy !== 'ADMIN').length;
            const adminConfigsCount = configs.filter(c => c.createdBy === 'ADMIN').length;
            const issuedInvoicesCount = configs.filter(c => c.status === 'INVOICED').length;
            const receiptsIssuedCount = configs.filter(c => c.status === 'RECEIPT_ISSUED').length;
            
            const totalRevenueNgn = configs
                .filter(c => c.status === 'RECEIPT_ISSUED' && c.receiptDetails && c.receiptDetails.amountPaid)
                .reduce((sum, c) => sum + c.receiptDetails.amountPaid, 0);

            // Populate stat elements if they exist
            const elStatUserConfigs = document.getElementById('stat-user-configs');
            const elStatAdminConfigs = document.getElementById('stat-admin-configs');
            const elStatIssuedInvoices = document.getElementById('stat-issued-invoices');
            const elStatReceiptsIssued = document.getElementById('stat-receipts-issued');
            const elStatTotalRevenue = document.getElementById('stat-total-revenue');

            if (elStatUserConfigs) elStatUserConfigs.textContent = userConfigsCount;
            if (elStatAdminConfigs) elStatAdminConfigs.textContent = adminConfigsCount;
            if (elStatIssuedInvoices) elStatIssuedInvoices.textContent = issuedInvoicesCount;
            if (elStatReceiptsIssued) elStatReceiptsIssued.textContent = receiptsIssuedCount;
            if (elStatTotalRevenue) elStatTotalRevenue.textContent = '₦' + Math.round(totalRevenueNgn).toLocaleString('en-NG');

            renderAdminSlotsList(configs);
            renderAdminConfigsList(configs);
            renderAdminApprovalsList(configs);

            await checkUnseenBadges();
        } catch (err) {
            console.error('[Admin] Error loading configurations:', err);
        }
    };

    const getAdminConfigById = async (configId) => {
        const findConfig = configs => (configs || [])
            .find(config => String(config.configId || config.id) === String(configId));

        let config = findConfig(state.loadedAdminConfigs);
        if (config) return config;

        const response = await adminFetch('/api/admin/configs');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to fetch admin configurations.');
        state.loadedAdminConfigs = data.configs || [];
        config = findConfig(state.loadedAdminConfigs);
        return config || null;
    };

    const filterAdminData = () => {
        const query = document.getElementById('admin-search-input').value.toLowerCase().trim();
        const configs = state.loadedAdminConfigs || [];
        
        if (!query) {
            renderAdminSlotsList(configs);
            renderAdminConfigsList(configs);
            renderAdminApprovalsList(configs);
            return;
        }

        const filtered = configs.filter(cfg => {
            const name = (cfg.customerName || '').toLowerCase();
            const email = (cfg.customerEmail || '').toLowerCase();
            const phone = (cfg.customerPhone || '').toLowerCase();
            return name.includes(query) || email.includes(query) || phone.includes(query);
        });

        renderAdminSlotsList(filtered);
        renderAdminConfigsList(filtered);
        renderAdminApprovalsList(filtered);
    };

    const renderAdminSlotsList = (configs) => {
        const listContainer = document.getElementById('admin-slots-list');
        if (!listContainer) return;

        // Filter only those configs that have survey appointments
        const slots = configs.filter(c => c.surveyAppointment && c.surveyAppointment.dateTimeWAT);

        if (slots.length === 0) {
            listContainer.innerHTML = '<p style="font-size: 0.9rem; color: var(--muted); padding: 0.5rem 0;">No virtual slots found.</p>';
            return;
        }

        // Sort by slot appointment date ascending
        slots.sort((a, b) => new Date(a.surveyAppointment.dateTimeWAT) - new Date(b.surveyAppointment.dateTimeWAT));

        listContainer.innerHTML = '';
        slots.forEach(cfg => {
            const card = document.createElement('div');
            card.className = 'history-card';

            const apptDate = new Date(cfg.surveyAppointment.dateTimeWAT);
            const isUpcoming = apptDate > new Date();

            const formattedDate = apptDate.toLocaleDateString('en-US', {
                weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
            }) + ' WAT';

            const customerDisplayName = cfg.customerName ? `${cfg.customerName} (${cfg.customerEmail})` : cfg.customerEmail;
            
            const rsvpStatus = cfg.surveyAppointment && cfg.surveyAppointment.rsvpStatus ? cfg.surveyAppointment.rsvpStatus : null;
            let rsvpBadge = '';
            if (cfg.status === 'RECEIPT_ISSUED' || cfg.status === 'CONFIRMED' || rsvpStatus === 'accepted') {
                rsvpBadge = `<span style="font-size: 0.75rem; padding: 0.15rem 0.45rem; border-radius: 4px; background: #fafbfb; border: 1px solid #16a34a; color: #16a34a; font-weight: 600; margin-left: 0.5rem;"><i class="fas fa-check"></i> RSVP: Confirmed</span>`;
            } else if (rsvpStatus) {
                const rsvpColor = rsvpStatus === 'declined' ? '#dc2626' : '#d97706';
                rsvpBadge = `<span style="font-size: 0.75rem; padding: 0.15rem 0.45rem; border-radius: 4px; background: #fafbfb; border: 1px solid ${rsvpColor}; color: ${rsvpColor}; font-weight: 600; margin-left: 0.5rem;">RSVP: ${escapeHtml(rsvpStatus)}</span>`;
            }

            let actionButtons = '';
            if (cfg.status === 'PENDING_APPROVAL' || cfg.status === 'SURVEY_REQUESTED') {
                actionButtons = `
                    <div class="history-card-actions" style="margin-top: 0.5rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
                        <button class="btn btn-primary btn-approve-survey" data-id="${escapeHtml(cfg.configId)}" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;">Approve & Send Invite</button>
                        <button class="btn btn-outline btn-danger btn-decline-survey" data-id="${escapeHtml(cfg.configId)}" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;">Decline</button>
                    </div>`;
            } else if (cfg.status === 'AWAITING_RSVP') {
                actionButtons = `
                    <div class="history-card-actions" style="margin-top: 0.5rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
                        <button class="btn btn-outline btn-check-rsvp" data-id="${escapeHtml(cfg.configId)}" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;"><i class="fas fa-sync-alt"></i> Check RSVP</button>
                        <button class="btn btn-outline btn-confirm-rsvp" data-id="${escapeHtml(cfg.configId)}" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;"><i class="fas fa-check"></i> Mark Confirmed</button>
                    </div>`;
            }

            card.innerHTML = `
                <div class="history-card-header">
                    <span class="date">${escapeHtml(formattedDate)} ${rsvpBadge}</span>
                    <span class="status ${cfg.status === 'CONFIRMED' ? 'status-confirmed' : 'status-submitted'}">${escapeHtml(cfg.status)}</span>
                </div>
                <div class="history-card-body">
                    <div><strong>Customer:</strong> ${escapeHtml(customerDisplayName)}</div>
                    <div><strong>Phone Number:</strong> ${escapeHtml(cfg.customerPhone || 'N/A')}</div>
                    <div><strong>Config Specs:</strong> ${escapeHtml(cfg.specs.panelCount)} panels, ${escapeHtml(cfg.specs.inverterCount)} inverter, ${escapeHtml(((cfg.specs.battery5kwhCount || 0)*5)+((cfg.specs.battery15kwhCount || 0)*15))}kWh storage</div>
                    ${cfg.surveyAppointment && cfg.surveyAppointment.hangoutLink ? `<div style="margin-top: 0.35rem;"><strong>Google Meet:</strong> <a href="${escapeHtml(cfg.surveyAppointment.hangoutLink)}" target="_blank" style="color: var(--primary); text-decoration: underline; font-weight: 700;"><i class="fas fa-video"></i> Join Meet Call</a></div>` : ''}
                    ${cfg.notes ? `<div style="font-style: italic; font-size: 0.85rem; color: var(--muted); margin-top: 0.25rem; white-space: pre-wrap;">Note: "${escapeHtml(cfg.notes)}"</div>` : ''}
                </div>
                ${actionButtons}
            `;
            listContainer.appendChild(card);
        });

        // Add Listeners
        listContainer.querySelectorAll('.btn-check-rsvp').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                const origHtml = btn.innerHTML;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Checking...';
                try {
                    const response = await fetch(`/api/configs/calendar-status?configId=${encodeURIComponent(configId)}`);
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to check RSVP status.');
                    await loadAdminPortal();
                    alert(`RSVP status: ${data.rsvpStatus || 'needsAction'}\nBooking status: ${data.status}`);
                } catch (err) {
                    alert('Could not verify RSVP: ' + err.message);
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            });
        });
        listContainer.querySelectorAll('.btn-approve-survey').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                btn.textContent = 'Approving...';
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/approve-survey', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error);
                    await loadAdminPortal();
                    alert('Survey request approved and invite sent.');
                } catch (err) {
                    alert('Approval failed: ' + err.message);
                    btn.disabled = false;
                    btn.textContent = 'Approve & Send Invite';
                }
            });
        });

        listContainer.querySelectorAll('.btn-decline-survey').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                btn.textContent = 'Declining...';
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/decline-survey', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error);
                    await loadAdminPortal();
                    alert('Survey request declined.');
                } catch (err) {
                    alert('Declination failed: ' + err.message);
                    btn.disabled = false;
                    btn.textContent = 'Decline';
                }
            });
        });

        listContainer.querySelectorAll('.btn-confirm-rsvp').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                btn.textContent = 'Confirming...';
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/confirm', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error);
                    await loadAdminPortal();
                    alert('RSVP Confirmed.');
                } catch (err) {
                    alert('Confirmation failed: ' + err.message);
                    btn.disabled = false;
                    btn.textContent = 'Mark as Confirmed';
                }
            });
        });
    };

    const renderAdminConfigsList = (configs) => {
        const listContainer = document.getElementById('admin-configs-list');
        if (!listContainer) return;

        if (configs.length === 0) {
            listContainer.innerHTML = '<p style="font-size: 0.9rem; color: var(--muted); padding: 0.5rem 0;">No client configurations found.</p>';
            return;
        }

        let html = '<div class="list-row-container" role="list">';
        configs.forEach((cfg, index) => {
            const rowKey = cfg.configId || cfg.id || `cfg-${index}`;
            const isOpen = openAdminConfigKeys.has(rowKey);

            const clientName = (cfg.customerName || '').trim() || (cfg.customerEmail || 'Unnamed Client');
            const configId = cfg.configId || cfg.id || rowKey;
            let formattedDate = '';
            if (cfg.createdAt) {
                const d = new Date(cfg.createdAt);
                if (!isNaN(d.getTime())) {
                    formattedDate = d.toLocaleDateString('en-US', {
                        month: 'short', day: 'numeric', year: 'numeric'
                    });
                }
            }

            const totalNgn = Math.round((cfg.pricing && cfg.pricing.totalCapExNgn) || 0);
            const displayTotal = totalNgn > 0 ? `₦${totalNgn.toLocaleString('en-NG')}` : '₦0';

            const { label: statusLabel, statusClass } = getStatusBadgeInfo(cfg.status);

            const canEditNotes = state.currentUser && (
                state.currentUser.role === 'ADMIN' || 
                state.currentUser.role === 'SURVEYOR' || 
                state.currentUser.role === 'SALES'
            );

            // Surcharge collaborative notes widget inset
            const notesWidgetHtml = `
                <div class="audit-notes-inset">
                    <div class="audit-notes-title">
                        <i class="fas fa-sticky-note" style="color: var(--primary-accent, #049f82);"></i> Collaborative Auditing Notes
                    </div>
                    <div class="audit-notes-row">
                        <span class="audit-notes-label">Client/Design Notes:</span>
                        <span class="audit-notes-content" style="white-space: pre-wrap;">"${escapeHtml(cfg.notes || 'No design notes.')}"</span>
                    </div>
                    <div class="audit-notes-row">
                        <span class="audit-notes-label">Admin Receipt Notes:</span>
                        <span class="audit-notes-content" style="white-space: pre-wrap;">"${escapeHtml((cfg.receiptDetails && cfg.receiptDetails.notes) || 'No receipt notes.')}"</span>
                    </div>
                    <div class="audit-notes-row">
                        <span class="audit-notes-label">Surveyor/Sales Comments:</span>
                        <span class="audit-notes-content" style="white-space: pre-wrap;">"${escapeHtml(cfg.surveyorNotes || 'No comments yet.')}"</span>
                    </div>
                    ${canEditNotes ? `
                        <div class="audit-notes-form">
                            <textarea class="form-input note-input" data-id="${escapeHtml(configId)}" rows="2" placeholder="Append surveyor/sales comment..."></textarea>
                            <button type="button" class="btn btn-primary btn-save-surveyor-note" data-id="${escapeHtml(configId)}">
                                <i class="fas fa-save"></i> Save Comment
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;

            let actionButtons = `
                <button type="button" class="btn btn-outline btn-edit-invoice" data-id="${escapeHtml(configId)}">
                    <i class="fas fa-file-invoice-dollar"></i> Edit & Send Invoice
                </button>
            `;
            const canIssueReceipt = state.currentUser && state.currentUser.role === 'ADMIN' && (
                cfg.status === 'INVOICED' || 
                ((cfg.isDeal || cfg.dealId) && cfg.status !== 'RECEIPT_ISSUED')
            );

            if (canIssueReceipt) {
                actionButtons += `
                    <button type="button" class="btn btn-primary btn-issue-receipt" data-id="${escapeHtml(configId)}">
                        <i class="fas fa-receipt"></i> Issue Receipt
                    </button>
                `;
            }

            if (cfg.status === 'RECEIPT_ISSUED') {
                actionButtons += `
                    <button type="button" class="btn btn-download-cfg-receipt" data-id="proj_${escapeHtml(configId)}" style="width: auto; padding: 0.4rem 0.8rem; font-size: 0.8rem; color: #ffffff; background: #16a34a; border: 1px solid #15803d; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;">
                        <i class="fas fa-file-pdf"></i> Download Receipt
                    </button>
                `;
            }

            if (cfg.invoiceEmailSent === false || cfg.receiptEmailSent === false) {
                actionButtons += `
                    <button type="button" class="btn btn-secondary btn-resend-email" data-id="${escapeHtml(configId)}" style="color: #dc2626; border-color: #dc2626;">
                        <i class="fas fa-paper-plane"></i> Resend Email Failures
                    </button>
                `;
            }

            if (cfg.surveyAppointment && cfg.status === 'PENDING_APPROVAL') {
                actionButtons += `
                    <button type="button" class="btn btn-primary btn-approve-survey" data-id="${escapeHtml(configId)}">
                        <i class="fas fa-calendar-check"></i> Approve Survey
                    </button>
                `;
            }

            html += `
                <div class="list-row ${isOpen ? 'is-open' : ''}" id="list-row-${escapeHtml(rowKey)}" role="listitem">
                    <button type="button" 
                            class="list-row-header two-line-header" 
                            id="config-header-${escapeHtml(rowKey)}"
                            aria-expanded="${isOpen ? 'true' : 'false'}" 
                            aria-controls="config-body-${escapeHtml(rowKey)}"
                            data-id="${escapeHtml(rowKey)}">
                        <div class="list-row-content">
                            <div class="list-row-line1">
                                <span class="list-row-client">${escapeHtml(clientName)}</span>
                                ${formattedDate ? `<span class="list-row-date">· ${escapeHtml(formattedDate)}</span>` : ''}
                            </div>
                            <div class="list-row-line2">
                                <span class="list-row-amount"><span class="list-row-amount-label">Total Investment: </span>${displayTotal}</span>
                                <span class="status ${statusClass}">${escapeHtml(statusLabel)}</span>
                            </div>
                        </div>
                        <div class="list-row-chevron-wrapper">
                            <i class="fas fa-chevron-down list-row-chevron" aria-hidden="true"></i>
                        </div>
                    </button>
                    <div class="list-row-body" 
                         id="config-body-${escapeHtml(rowKey)}"
                         role="region" 
                         aria-labelledby="config-header-${escapeHtml(rowKey)}"
                         aria-hidden="${isOpen ? 'false' : 'true'}">
                        <div class="list-row-details">
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Config ID:</span>
                                <span class="list-row-detail-value config-id-value">${escapeHtml(configId)}</span>
                            </div>
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Client Email:</span>
                                <span class="list-row-detail-value">${escapeHtml(cfg.customerEmail || 'N/A')}</span>
                            </div>
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Phone:</span>
                                <span class="list-row-detail-value">${escapeHtml(cfg.customerPhone || 'N/A')}</span>
                            </div>
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Specs:</span>
                                <span class="list-row-detail-value">${cfg.specs ? `${escapeHtml(cfg.specs.panelCount)} x ${escapeHtml(cfg.specs.panelWattage)}W Panel | ${escapeHtml(cfg.specs.inverterCount)} x ${escapeHtml(cfg.specs.inverterModel)} Inverter` : 'N/A'}</span>
                            </div>
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Batteries:</span>
                                <span class="list-row-detail-value">${cfg.specs ? `5kWh Count: ${escapeHtml(cfg.specs.battery5kwhCount || 0)} | 15kWh Count: ${escapeHtml(cfg.specs.battery15kwhCount || 0)} (${escapeHtml(((cfg.specs.battery5kwhCount || 0) * 5) + ((cfg.specs.battery15kwhCount || 0) * 15))} kWh total)` : 'N/A'}</span>
                            </div>
                            ${cfg.customerName ? `
                            <div class="list-row-detail-item">
                                <span class="list-row-detail-label">Client Name:</span>
                                <span class="list-row-detail-value">${escapeHtml(cfg.customerName)}</span>
                            </div>` : ''}
                        </div>

                        ${notesWidgetHtml}

                        <div class="list-row-actions config-actions">
                            ${actionButtons}
                        </div>
                    </div>
                </div>
            `;
        });
        html += '</div>';

        listContainer.innerHTML = html;

        // Wire up accordion toggle on list-row-header
        listContainer.querySelectorAll('.list-row-header').forEach(btn => {
            const toggle = () => {
                const rowKey = btn.getAttribute('data-id');
                const row = document.getElementById(`list-row-${rowKey}`);
                const body = document.getElementById(`config-body-${rowKey}`);
                if (!row || !body) return;
                const willOpen = !row.classList.contains('is-open');
                row.classList.toggle('is-open', willOpen);
                btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                body.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
                if (willOpen) {
                    openAdminConfigKeys.add(rowKey);
                } else {
                    openAdminConfigKeys.delete(rowKey);
                }
            };

            btn.addEventListener('click', (e) => {
                e.preventDefault();
                toggle();
            });

            btn.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault();
                    toggle();
                }
            });
        });

        // Add event listeners to Save Comment buttons
        listContainer.querySelectorAll('.btn-save-surveyor-note').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                const inputEl = findByDataId(listContainer, '.note-input', configId);
                const noteText = inputEl ? inputEl.value.trim() : '';
                if (!noteText) {
                    alert('Please enter a comment before saving.');
                    return;
                }
                btn.disabled = true;
                btn.textContent = 'Saving...';
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/append-surveyor-note', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id, noteText })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to save comment.');
                    await loadAdminPortal();
                    alert('Comment successfully saved!');
                } catch (err) {
                    alert('Error saving comment: ' + err.message);
                } finally {
                    btn.disabled = false;
                    btn.textContent = 'Save Comment';
                }
            });
        });

        // Add event listeners to Edit & Send Invoice buttons
        listContainer.querySelectorAll('.btn-edit-invoice').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                try {
                    const cfg = await getAdminConfigById(btn.getAttribute('data-id'));
                    if (!cfg) throw new Error('This configuration is no longer available.');
                    openInvoiceEditor(cfg);
                } catch (err) {
                    alert('Could not load configuration: ' + err.message);
                }
            });
        });

        // Add event listeners to Issue Receipt buttons
        listContainer.querySelectorAll('.btn-issue-receipt').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                try {
                    const cfg = await getAdminConfigById(btn.getAttribute('data-id'));
                    if (!cfg) throw new Error('This configuration is no longer available.');
                    openReceiptModal(cfg.configId || cfg.id, cfg.customerEmail, cfg.pricing ? cfg.pricing.totalCapExNgn : 0);
                } catch (err) {
                    alert('Could not load configuration: ' + err.message);
                }
            });
        });

        // Add event listeners to Download Receipt buttons
        listContainer.querySelectorAll('.btn-download-cfg-receipt').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const id = btn.getAttribute('data-id');
                const origHtml = btn.innerHTML;
                btn.disabled = true;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Downloading...`;
                try {
                    await downloadProjectReceipt(id);
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            });
        });

        // Add event listeners to Resend Email buttons
        listContainer.querySelectorAll('.btn-resend-email').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                const originalText = btn.innerHTML;
                btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Resending...`;
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/resend-email', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to resend email.');
                    await loadAdminPortal();
                    alert('Email resent successfully!');
                } catch (err) {
                    alert('Error resending email: ' + err.message);
                } finally {
                    btn.disabled = false;
                    btn.innerHTML = originalText;
                }
            });
        });

        // Add event listeners to Approve Survey buttons
        listContainer.querySelectorAll('.btn-approve-survey').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const configId = btn.getAttribute('data-id');
                btn.disabled = true;
                btn.textContent = 'Approving...';
                try {
                    const config = await getAdminConfigById(configId);
                    if (!config) throw new Error('This configuration is no longer available.');
                    const response = await adminFetch('/api/admin/configs/approve-survey', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ configId: config.configId || config.id })
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || 'Failed to approve survey.');
                    await loadAdminPortal();
                    alert('Survey request approved and invite sent!');
                } catch (err) {
                    alert('Error approving survey: ' + err.message);
                } finally {
                    btn.disabled = false;
                    btn.textContent = 'Approve Survey';
                }
            });
        });
    };

    window.renderAdminConfigsList = renderAdminConfigsList;

    const renderAdminApprovalsList = (configs) => {
        const listContainer = document.getElementById('admin-approvals-list');
        if (!listContainer) return;

        const approvals = configs.filter(c => c.status === 'PENDING_APPROVAL');

        if (approvals.length === 0) {
            listContainer.innerHTML = '<p style="font-size: 0.9rem; color: var(--muted); padding: 0.5rem 0;">No proposals pending approval.</p>';
            return;
        }

        listContainer.innerHTML = '';
        approvals.forEach(cfg => {
            const card = document.createElement('div');
            card.className = 'history-card';
            card.style.borderLeft = '4px solid #f59e0b';

            const formattedDate = new Date(cfg.createdAt).toLocaleDateString('en-US', {
                year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
            });

            const clientDisplayName = cfg.customerName ? `${cfg.customerName} (${cfg.customerEmail})` : cfg.customerEmail;

            card.innerHTML = `
                <div class="history-card-header">
                    <span class="date">${escapeHtml(formattedDate)} (ID: ${escapeHtml(cfg.configId)})</span>
                    <span class="status status-pending">PENDING APPROVAL</span>
                </div>
                <div class="history-card-body">
                    <div><strong>Client:</strong> ${escapeHtml(clientDisplayName)}</div>
                    <div><strong>Phone Number:</strong> ${escapeHtml(cfg.customerPhone || 'N/A')}</div>
                    <div><strong>Proposal Edited By:</strong> ${escapeHtml(cfg.editedBy || 'N/A')}</div>
                    <div><strong>Specs:</strong> ${escapeHtml(cfg.specs.panelCount)} x ${escapeHtml(cfg.specs.panelWattage)}W Panel | ${escapeHtml(cfg.specs.inverterCount)} x ${escapeHtml(cfg.specs.inverterModel)} Inverter</div>
                    <div style="font-weight: 600; color: var(--primary); margin-top: 0.25rem;">Proposed Total: ₦${escapeHtml(Math.round(cfg.pricing.totalCapExNgn).toLocaleString('en-NG'))}</div>
                </div>
                <div class="history-card-actions">
                    <button class="btn btn-outline btn-review-approval" data-id="${escapeHtml(cfg.configId || cfg.id)}" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; width: auto;"><i class="fas fa-search"></i> Review Proposal</button>
                </div>
            `;
            listContainer.appendChild(card);
        });

        // Add event listeners to Review Proposal buttons
        listContainer.querySelectorAll('.btn-review-approval').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                try {
                    const cfg = await getAdminConfigById(btn.getAttribute('data-id'));
                    if (!cfg) throw new Error('This configuration is no longer available.');
                    openInvoiceEditor(cfg, true);
                } catch (err) {
                    alert('Could not load proposal: ' + err.message);
                }
            });
        });
    };

    const getInvoiceEditorSpecs = () => ({
        panelCount: parseInt(document.getElementById('edit-panel-count').value, 10) || 0,
        panelWattage: parseInt(document.getElementById('edit-panel-wattage').value, 10) || 530,
        inverterCount: parseInt(document.getElementById('edit-inverter-count').value, 10) || 0,
        inverterModel: document.getElementById('edit-inverter-model').value,
        battery5kwhCount: parseInt(document.getElementById('edit-bat5-count').value, 10) || 0,
        battery15kwhCount: parseInt(document.getElementById('edit-bat15-count').value, 10) || 0
    });

    const readInvoiceEditorCustomItems = () => {
        const rows = Array.from(document.querySelectorAll('#edit-custom-items-container .invoice-custom-item-row'));
        const items = [];
        for (const row of rows) {
            const name = row.querySelector('.invoice-item-name').value.trim();
            const rawCost = row.querySelector('.invoice-item-cost').value.trim();
            if (!name && !rawCost) continue;

            const cost = Number(rawCost);
            if (!name || !Number.isFinite(cost) || cost <= 0) {
                throw new Error('Each additional line item needs a name and a positive amount.');
            }
            items.push({ name, cost });
        }
        return items;
    };

    const updateInvoiceEditorPricingSummary = () => {
        const section = document.getElementById('edit-deal-pricing-section');
        const breakdown = document.getElementById('edit-deal-breakdown');
        const finalTotalRow = document.getElementById('edit-deal-final-total-row');
        const totalLabel = document.getElementById('edit-total-price-label');
        if (!section || !breakdown || !finalTotalRow || !totalLabel) return;

        const hardware = Number(document.getElementById('edit-hw-price').value) || 0;
        const service = Number(document.getElementById('edit-service-price').value) || 0;
        const targetTotal = Number(document.getElementById('edit-total-price').value) || 0;
        const normalTotal = hardware + service;
        const itemsTotal = Array.from(document.querySelectorAll('#edit-custom-items-container .invoice-item-cost'))
            .reduce((sum, input) => sum + (parseFloat(input.value) || 0), 0);

        const discount = Math.max(0, normalTotal - targetTotal);
        const discountPct = normalTotal > 0 ? ((discount / normalTotal) * 100).toFixed(1) : '0';

        document.getElementById('edit-standard-total').value = Number.isFinite(normalTotal) ? Math.round(normalTotal) : '';
        document.getElementById('edit-deal-discount').value = Number.isFinite(discount) && discount > 0 ? `${Math.round(discount).toLocaleString('en-NG')} (${discountPct}%)` : '0';
        document.getElementById('edit-final-invoice-total').value =
            Number.isFinite(targetTotal + itemsTotal) ? Math.round(targetTotal + itemsTotal) : '';

        // Display universally across all flows
        section.style.display = 'block';
        breakdown.style.display = 'grid';
        finalTotalRow.style.display = 'block';
        totalLabel.textContent = invoiceEditorDeal ? 'Deal Total (before additional items) (₦)' : 'Target Subtotal (before custom items) (₦)';
    };

    const addInvoiceEditorCustomItem = (item = {}) => {
        const container = document.getElementById('edit-custom-items-container');
        if (!container) return;

        const row = document.createElement('div');
        row.className = 'invoice-custom-item-row';
        row.style.cssText = 'display:grid;grid-template-columns:1.5fr 1.2fr auto;gap:0.5rem;align-items:center;margin-bottom:0.4rem;';
        row.innerHTML = `
            <input type="text" class="form-input invoice-item-name" placeholder="Item description" required style="padding:0.4rem 0.5rem;">
            <input type="number" class="form-input invoice-item-cost" placeholder="Amount (₦)" min="1" step="1" required style="padding:0.4rem 0.5rem;">
            <button type="button" class="btn btn-outline btn-remove-invoice-item" aria-label="Remove line item" style="width:auto;padding:0.4rem 0.55rem;color:#ef4444;border-color:#ef4444;"><i class="fas fa-trash"></i></button>
        `;
        row.querySelector('.invoice-item-name').value = item.name || '';
        row.querySelector('.invoice-item-cost').value = item.cost || '';
        row.querySelector('.invoice-item-name').addEventListener('input', updateInvoiceEditorPricingSummary);
        row.querySelector('.invoice-item-cost').addEventListener('input', updateInvoiceEditorPricingSummary);
        row.querySelector('.btn-remove-invoice-item').addEventListener('click', () => {
            row.remove();
            updateInvoiceEditorPricingSummary();
        });
        container.appendChild(row);
    };

    const openInvoiceEditor = (cfg, isApprovalReview = false) => {
        const modal = document.getElementById('invoice-editor-modal');
        if (!modal) return;

        invoiceEditorWasDeal = Boolean(cfg.isDeal || cfg.pricing?.isDeal);
        invoiceEditorOriginalSpecs = { ...cfg.specs };
        invoiceEditorDeal = invoiceEditorWasDeal ? {
            dealId: cfg.dealId || null,
            dealName: cfg.dealName || cfg.pricing.dealName || null,
            dealPriceUsd: cfg.dealPriceUsd || null,
            termsNotice: cfg.termsNotice || null
        } : null;
        invoicePricingRequestVersion += 1;

        document.getElementById('edit-config-id').value = cfg.configId;
        document.getElementById('edit-customer-email').value = cfg.customerEmail;
        document.getElementById('edit-customer-name').value = cfg.customerName || '';
        document.getElementById('edit-panel-count').value = cfg.specs.panelCount;
        document.getElementById('edit-panel-wattage').value = cfg.specs.panelWattage;
        document.getElementById('edit-inverter-count').value = cfg.specs.inverterCount;
        document.getElementById('edit-inverter-model').value = cfg.specs.inverterModel || '5KVA';
        document.getElementById('edit-bat5-count').value = cfg.specs.battery5kwhCount || 0;
        document.getElementById('edit-bat15-count').value = cfg.specs.battery15kwhCount || 0;

        const itemsContainer = document.getElementById('edit-custom-items-container');
        if (itemsContainer) itemsContainer.replaceChildren();
        (invoiceEditorWasDeal && Array.isArray(cfg.customItems) ? cfg.customItems : [])
            .forEach(addInvoiceEditorCustomItem);
        const existingItemsTotal = (cfg.customItems || []).reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
        const dealTotal = Number(cfg.dealPriceNgn ?? (cfg.pricing.totalCapExNgn - existingItemsTotal));
        if (invoiceEditorDeal) invoiceEditorDeal.dealPriceNgn = dealTotal;

        document.getElementById('edit-hw-price').value = Math.round(cfg.pricing.hardwareTotalNgn);
        document.getElementById('edit-service-price').value = Math.round(cfg.pricing.serviceChargeNgn);
        document.getElementById('edit-total-price').value =
            Math.round(invoiceEditorDeal ? dealTotal : cfg.pricing.totalCapExNgn);
        updateInvoiceEditorPricingSummary();

        const customerName = cfg.customerName ? cfg.customerName.trim() : '';
        const greetingName = customerName || 'there';
        const defaultEmailMessage = `Hi ${greetingName},\n\nHere is your updated SwiphtGreen solar system invoice containing your customized design details and breakdown. Please review the attached PDF for the full invoice details and instructions on completing your payment.\n\nWarm regards,\nThe SwiphtGreen Team`;
        document.getElementById('edit-email-message').value = defaultEmailMessage;

        const btnSubmit = document.getElementById('btn-submit-invoice-edit');
        const approvalActions = document.getElementById('approval-actions-container');

        if (isApprovalReview) {
            if (btnSubmit) btnSubmit.style.display = 'none';
            if (approvalActions) {
                approvalActions.style.display = 'flex';
                document.getElementById('edit-denial-reason').value = '';
            }
        } else {
            if (btnSubmit) {
                btnSubmit.style.display = 'block';
                if (state.currentUser && (state.currentUser.role === 'SURVEYOR' || state.currentUser.role === 'SALES')) {
                    btnSubmit.textContent = 'Submit Proposal for Approval';
                } else {
                    btnSubmit.textContent = 'Update & Email Invoice';
                }
            }
            if (approvalActions) approvalActions.style.display = 'none';
        }

        modal.style.display = 'flex';
    };

    // Attach real-time name replacement to update the greeting line inside the email body text container
    setTimeout(() => {
        const editCustomerNameInput = document.getElementById('edit-customer-name');
        if (editCustomerNameInput) {
            editCustomerNameInput.addEventListener('input', () => {
                const currentName = editCustomerNameInput.value.trim();
                const greetingName = currentName || 'there';
                const emailMsgTextarea = document.getElementById('edit-email-message');
                if (emailMsgTextarea) {
                    const currentText = emailMsgTextarea.value;
                    if (currentText.startsWith('Hi ')) {
                        const lines = currentText.split('\n');
                        lines[0] = `Hi ${greetingName},`;
                        emailMsgTextarea.value = lines.join('\n');
                    }
                }
            });
        }
    }, 500);

    const recalculateInvoiceInModal = async () => {
        const specs = getInvoiceEditorSpecs();
        const specsChanged = invoiceEditorOriginalSpecs &&
            Object.keys(invoiceEditorOriginalSpecs).some(key => String(specs[key]) !== String(invoiceEditorOriginalSpecs[key]));
        if (invoiceEditorDeal && specsChanged) {
            invoiceEditorDeal = null;
            updateInvoiceEditorPricingSummary();
        }

        const requestVersion = ++invoicePricingRequestVersion;
        try {
            const response = await fetch('/api/calculate-custom', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ specs })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to recalculate invoice pricing.');
            if (requestVersion !== invoicePricingRequestVersion) return;

            document.getElementById('edit-hw-price').value = Math.round(data.pricing.hardwareTotalNgn);
            document.getElementById('edit-service-price').value = Math.round(data.pricing.serviceChargeNgn);
            if (!invoiceEditorDeal) {
                const itemsTotal = Array.from(document.querySelectorAll('#edit-custom-items-container .invoice-item-cost'))
                    .reduce((sum, input) => sum + (parseFloat(input.value) || 0), 0);
                document.getElementById('edit-total-price').value = Math.round(data.pricing.totalCapExNgn + itemsTotal);
            }
            updateInvoiceEditorPricingSummary();
        } catch (err) {
            console.error('[InvoiceEditor] Auto-recalculate failed:', err);
        }
    };

    const submitInvoiceEdit = async (e) => {
        e.preventDefault();
        
        const configId = document.getElementById('edit-config-id').value;
        const customerName = document.getElementById('edit-customer-name').value.trim();
        const emailMessage = document.getElementById('edit-email-message').value.trim();
        const specs = getInvoiceEditorSpecs();
        let customItems = [];
        try {
            if (invoiceEditorWasDeal) customItems = readInvoiceEditorCustomItems();
        } catch (err) {
            alert(err.message);
            return;
        }

        const customItemsTotal = customItems.reduce((sum, item) => sum + item.cost, 0);
        const dealBaseTotal = parseFloat(document.getElementById('edit-total-price').value) || 0;
        const hardwareTotalNgn = parseFloat(document.getElementById('edit-hw-price').value) || 0;
        const serviceChargeNgn = parseFloat(document.getElementById('edit-service-price').value) || 0;
        const standardTotal = hardwareTotalNgn + serviceChargeNgn;
        const discountNgn = Math.max(0, standardTotal - dealBaseTotal);

        const pricing = {
            hardwareTotalNgn,
            serviceChargeNgn,
            totalCapExNgn: dealBaseTotal + customItemsTotal,
            usdRate: pricingData.usdRate || 1500
        };
        if (discountNgn > 0) {
            pricing.originalCapExNgn = standardTotal + customItemsTotal;
            pricing.discountNgn = discountNgn;
        }

        const dealFields = invoiceEditorWasDeal ? {
            isDeal: Boolean(invoiceEditorDeal),
            dealId: invoiceEditorDeal ? invoiceEditorDeal.dealId : null,
            dealName: invoiceEditorDeal ? invoiceEditorDeal.dealName : null,
            dealPriceNgn: invoiceEditorDeal ? dealBaseTotal : null,
            dealPriceUsd: invoiceEditorDeal
                ? (invoiceEditorDeal.dealPriceUsd && dealBaseTotal === invoiceEditorDeal.dealPriceNgn
                    ? invoiceEditorDeal.dealPriceUsd
                    : Math.round(dealBaseTotal / pricing.usdRate))
                : null,
            termsNotice: invoiceEditorDeal ? invoiceEditorDeal.termsNotice : null,
            originalPriceNgn: invoiceEditorDeal ? standardTotal : null,
            customItems
        } : { customItems };
        if (invoiceEditorDeal) {
            pricing.isDeal = true;
            pricing.dealName = invoiceEditorDeal.dealName;
            pricing.originalCapExNgn = standardTotal;
        }

        const totalStorage = (specs.battery5kwhCount * 5) + (specs.battery15kwhCount * 15);
        const pv_kWp = (specs.panelCount * specs.panelWattage) / 1000;
        const daily_kWh = pv_kWp * 4.5 * 0.82;

        const systemMetrics = {
            pv_kWp,
            daily_generation_kWh: daily_kWh
        };

        const btnSubmit = document.getElementById('btn-submit-invoice-edit');
        btnSubmit.disabled = true;
        btnSubmit.textContent = 'Updating & Sending Invoice...';

        try {
            const response = await adminFetch('/api/admin/update-config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    configId,
                    specs,
                    pricing,
                    systemMetrics,
                    customerName,
                    emailMessage,
                    ...dealFields,
                    status: 'INVOICED'
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to update invoice.');

            // Refresh admin lists
            await loadAdminPortal();

            alert('Invoice updated and successfully sent to client email!');
            
            // Close modal
            document.getElementById('invoice-editor-modal').style.display = 'none';
        } catch (err) {
            alert('Error updating invoice: ' + err.message);
        } finally {
            btnSubmit.disabled = false;
            btnSubmit.textContent = 'Update & Email Invoice';
        }
    };

    const openReceiptModal = (configId, email, amount) => {
        const modal = document.getElementById('receipt-modal');
        if (!modal) return;

        document.getElementById('receipt-config-id').value = configId;
        document.getElementById('receipt-customer-email').value = email;
        document.getElementById('receipt-amount-paid').value = Math.round(amount);

        // Pre-fill dates
        const todayStr = new Date().toISOString().split('T')[0];
        document.getElementById('receipt-payment-date').value = todayStr;
        
        // Commencement prefill: 1 week from today
        const nextWeek = new Date();
        nextWeek.setDate(nextWeek.getDate() + 7);
        const nextWeekStr = nextWeek.toISOString().split('T')[0];
        document.getElementById('receipt-commencement-date').value = nextWeekStr;
        const timeEl = document.getElementById('receipt-commencement-time');
        if (timeEl) timeEl.value = '09:00';

        modal.style.display = 'flex';
    };

    const submitReceipt = async (e) => {
        e.preventDefault();

        const configId = document.getElementById('receipt-config-id').value;
        const paymentDate = document.getElementById('receipt-payment-date').value;
        const amountPaid = document.getElementById('receipt-amount-paid').value;
        const commencementDate = document.getElementById('receipt-commencement-date').value;
        const commencementTime = document.getElementById('receipt-commencement-time')?.value || '09:00';
        const receiptNotes = document.getElementById('receipt-notes')?.value || '';

        const btnSubmit = document.getElementById('btn-submit-receipt');
        btnSubmit.disabled = true;
        btnSubmit.textContent = 'Issuing & Sending...';

        try {
            const response = await adminFetch('/api/admin/configs/issue-receipt', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    configId,
                    paymentDate,
                    amountPaid: parseFloat(amountPaid),
                    commencementDate,
                    commencementTime,
                    receiptNotes
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to issue receipt.');

            await loadAdminPortal();
            if (typeof loadAdminProjectsList === 'function') {
                await loadAdminProjectsList();
            }
            alert('Receipt successfully issued, project created, and calendar kickoff event scheduled!');
            document.getElementById('receipt-modal').style.display = 'none';
        } catch (err) {
            alert('Error issuing receipt: ' + err.message);
        } finally {
            btnSubmit.disabled = false;
            btnSubmit.textContent = 'Issue & Send Receipt';
        }
    };

    const recalculateCustomProposal = async () => {
        const pCount = parseInt(document.getElementById('prop-panel-count').value, 10) || 0;
        const pWattage = parseInt(document.getElementById('prop-panel-wattage').value, 10) || 530;
        const iCount = parseInt(document.getElementById('prop-inverter-count').value, 10) || 0;
        const iModel = document.getElementById('prop-inverter-model').value || '5KVA';
        const b5Count = parseInt(document.getElementById('prop-bat5-count').value, 10) || 0;
        const b15Count = parseInt(document.getElementById('prop-bat15-count').value, 10) || 0;
        const customPriceOverride = parseFloat(document.getElementById('prop-total-price').value) || 0;

        const specs = {
            panelCount: pCount,
            panelWattage: pWattage,
            inverterCount: iCount,
            inverterModel: iModel,
            battery5kwhCount: b5Count,
            battery15kwhCount: b15Count
        };

        try {
            const response = await fetch('/api/calculate-custom', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ specs })
            });

            if (response.ok) {
                const data = await response.json();
                
                // Calculate dynamic surcharges from the DOM
                let surchargesSum = 0;
                const rows = document.querySelectorAll('.prop-custom-row');
                rows.forEach(row => {
                    const costVal = parseFloat(row.querySelector('.prop-item-cost').value) || 0;
                    surchargesSum += costVal;
                });

                const standardCatalogPrice = data.pricing.totalCapExNgn + surchargesSum;
                const usdRate = data.pricing.usdRate || 1500;

                const finalPrice = customPriceOverride > 0 ? customPriceOverride : standardCatalogPrice;
                const usdPrice = finalPrice / usdRate;

                // Update USD Display
                const elUsdDisplay = document.getElementById('prop-usd-price-display');
                if (elUsdDisplay) {
                    elUsdDisplay.textContent = `(≈ $${Math.round(usdPrice).toLocaleString('en-US')})`;
                }

                // Show/Hide Discount calculation panel
                const elDiscountPanel = document.getElementById('prop-discount-panel');
                if (elDiscountPanel) {
                    if (customPriceOverride > 0 && customPriceOverride < standardCatalogPrice) {
                        elDiscountPanel.style.display = 'block';
                        document.getElementById('prop-std-price-lbl').textContent = `₦${Math.round(standardCatalogPrice).toLocaleString('en-NG')}`;
                        document.getElementById('prop-custom-price-lbl').textContent = `₦${Math.round(finalPrice).toLocaleString('en-NG')}`;
                        
                        const discountAmt = standardCatalogPrice - finalPrice;
                        const discountPct = (discountAmt / standardCatalogPrice) * 100;
                        document.getElementById('prop-discount-lbl').textContent = `₦${Math.round(discountAmt).toLocaleString('en-NG')} (${discountPct.toFixed(1)}%)`;
                    } else {
                        elDiscountPanel.style.display = 'none';
                    }
                }
            }
        } catch (err) {
            console.error('[CreateProposal] Auto-recalculate failed:', err);
        }
    };

    const addCustomProposalItemRow = () => {
        const container = document.getElementById('prop-custom-items-container');
        if (!container) return;

        const row = document.createElement('div');
        row.className = 'prop-custom-row';
        row.style.display = 'grid';
        row.style.gridTemplateColumns = '1.5fr 1.2fr auto';
        row.style.gap = '0.5rem';
        row.style.alignItems = 'center';
        row.style.marginBottom = '0.25rem';

        row.innerHTML = `
            <input type="text" class="form-input prop-item-name" placeholder="e.g. Solar Rack Mounts" style="padding: 0.35rem 0.5rem; font-size: 0.8rem;" required>
            <input type="number" class="form-input prop-item-cost" placeholder="Cost (₦)" min="0" style="padding: 0.35rem 0.5rem; font-size: 0.8rem;" required>
            <button type="button" class="btn btn-outline btn-prop-remove-row" style="padding: 0.35rem 0.5rem; font-size: 0.8rem; border-color: #ef4444; color: #ef4444; width: auto; height: auto; display: flex; align-items: center; justify-content: center;"><i class="fas fa-trash"></i></button>
        `;

        container.appendChild(row);

        // Add event listeners to input fields of this row to update calculations dynamically
        row.querySelector('.prop-item-name').addEventListener('input', recalculateCustomProposal);
        row.querySelector('.prop-item-cost').addEventListener('input', recalculateCustomProposal);

        // Remove row click listener
        row.querySelector('.btn-prop-remove-row').addEventListener('click', (e) => {
            e.preventDefault();
            row.remove();
            recalculateCustomProposal();
        });

        recalculateCustomProposal();
    };

    const submitCreateProposal = async (e) => {
        e.preventDefault();

        const customerEmail = document.getElementById('prop-customer-email').value.trim();
        const customerName = document.getElementById('prop-customer-name').value.trim();
        const customerPhone = document.getElementById('prop-customer-phone').value.trim();
        
        const panelCount = parseInt(document.getElementById('prop-panel-count').value, 10);
        const panelWattage = parseInt(document.getElementById('prop-panel-wattage').value, 10);
        const inverterCount = parseInt(document.getElementById('prop-inverter-count').value, 10);
        const inverterModel = document.getElementById('prop-inverter-model').value;
        const battery5kwhCount = parseInt(document.getElementById('prop-bat5-count').value, 10) || 0;
        const battery15kwhCount = parseInt(document.getElementById('prop-bat15-count').value, 10) || 0;
        
        const customFinalPrice = parseFloat(document.getElementById('prop-total-price').value) || 0;
        const notes = document.getElementById('prop-notes').value.trim();

        // Gather dynamic custom accessory line-items
        const customItems = [];
        const rows = document.querySelectorAll('.prop-custom-row');
        rows.forEach(row => {
            const nameVal = row.querySelector('.prop-item-name').value.trim();
            const costVal = parseFloat(row.querySelector('.prop-item-cost').value) || 0;
            if (nameVal && costVal > 0) {
                customItems.push({ name: nameVal, cost: costVal });
            }
        });

        const btnSubmit = document.getElementById('btn-submit-create-proposal');
        btnSubmit.disabled = true;
        btnSubmit.textContent = 'Generating & Sending...';

        try {
            const response = await adminFetch('/api/admin/configs/create-custom', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    customerEmail,
                    customerPhone,
                    customerName,
                    panelCount,
                    panelWattage,
                    inverterCount,
                    inverterModel,
                    battery5kwhCount,
                    battery15kwhCount,
                    customFinalPrice,
                    customItems,
                    notes
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to create proposal.');

            await loadAdminPortal();

            alert('Custom proposal invoice successfully generated and emailed! Customer profile has been provisioned.');
            document.getElementById('create-proposal-modal').style.display = 'none';
            
            // Reset form
            document.getElementById('create-proposal-form').reset();
            const container = document.getElementById('prop-custom-items-container');
            if (container) container.innerHTML = '';
        } catch (err) {
            alert('Error generating custom proposal: ' + err.message);
        } finally {
            btnSubmit.disabled = false;
            btnSubmit.textContent = 'Create & Email Proposal';
        }
    };

    const saveActiveConfiguration = async (e) => {
        if (e) e.preventDefault();
        
        if (!state.currentUser) {
            alert('Please log in first to save your solar configurations.');
            return;
        }

        const configName = document.getElementById('save-config-name').value.trim();
        if (!configName) {
            alert('Please enter a custom name for your configuration (e.g. "My Home System") before saving.');
            return;
        }
        const notes = document.getElementById('save-config-notes').value.trim() || '';

        const btnSave = document.getElementById('btn-save-current-config');
        btnSave.disabled = true;
        btnSave.textContent = window.activeDeal ? 'Saving Deal...' : 'Saving Setup...';

        const isDealActive = Boolean(window.activeDeal);
        const activeDealObj = window.activeDeal;
        const pricingToSave = { ...state.calculatedResult.pricing };
        if (isDealActive && activeDealObj) {
            pricingToSave.originalCapExNgn = pricingToSave.totalCapExNgn;
            pricingToSave.totalCapExNgn = activeDealObj.deal_price_ngn;
            pricingToSave.isDeal = true;
            pricingToSave.dealName = activeDealObj.deal_name;
        }

        try {
            const response = await fetch('/api/configs/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    specs: {
                        panelCount: state.panelCount,
                        panelWattage: state.panelWattage,
                        inverterCount: state.inverterCount,
                        inverterModel: state.inverterModel,
                        battery5kwhCount: state.battery5kwhCount,
                        battery15kwhCount: state.battery15kwhCount
                    },
                    pricing: pricingToSave,
                    systemMetrics: state.calculatedResult.systemMetrics,
                    configName,
                    notes,
                    isDeal: isDealActive,
                    dealId: activeDealObj ? activeDealObj.deal_id : null,
                    dealName: activeDealObj ? activeDealObj.deal_name : null,
                    dealPriceNgn: activeDealObj ? activeDealObj.deal_price_ngn : null,
                    dealPriceUsd: activeDealObj ? activeDealObj.deal_price_usd : null,
                    originalPriceNgn: state.calculatedResult.pricing.totalCapExNgn,
                    termsNotice: "Deal pricing is available subject to hardware availability and stock verification."
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to save configuration.');

            // Update instructions text to confirm successful save
            const elSavePrompt = document.getElementById('save-prompt-instructions');
            if (elSavePrompt) {
                elSavePrompt.innerHTML = `<span style="color: #049f82; font-weight: 700;"><i class="fas fa-check-circle"></i> ${isDealActive ? 'Deal Saved Safely!' : 'Saved Safely!'}</span> Your solar design has been named, saved safely under your account profile, and your official quote PDF has been sent to your inbox successfully! You can come back and edit it anytime.`;
            }

            // Instead of an alert, show the survey prompt modal
            const promptModal = document.getElementById('survey-prompt-modal');
            if (promptModal) {
                promptModal.style.display = 'flex';
                // Store the saved config ID in a global state or data attribute for the prompt actions
                promptModal.setAttribute('data-config-id', data.configId);
            }
            
            // Reload historical list
            await loadCustomerHistory();
        } catch (err) {
            alert('Error saving configuration: ' + err.message);
        } finally {
            btnSave.disabled = false;
            btnSave.textContent = window.activeDeal ? 'Save Deal Setup' : 'Save Solar Setup';
        }
    };

    // Prompt Modal Listeners
    const elBtnPromptSkip = document.getElementById('btn-prompt-skip');
    if (elBtnPromptSkip) {
        elBtnPromptSkip.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('survey-prompt-modal').style.display = 'none';
        });
    }

    const elBtnPromptRequest = document.getElementById('btn-prompt-request');
    if (elBtnPromptRequest) {
        elBtnPromptRequest.addEventListener('click', (e) => {
            e.preventDefault();
            const configId = document.getElementById('survey-prompt-modal').getAttribute('data-config-id');
            document.getElementById('survey-prompt-modal').style.display = 'none';
            openSurveyRequestModal(configId);
        });
    }

    const openSurveyRequestModal = (configId) => {
        const modal = document.getElementById('survey-request-modal');
        if (modal) {
            modal.setAttribute('data-config-id', configId);
            document.getElementById('booking-date').value = '';
            document.getElementById('slots-container-wrapper').style.display = 'none';
            document.getElementById('available-slots-grid').innerHTML = '';
            document.getElementById('btn-confirm-booking').disabled = true;
            document.getElementById('booking-form-view').style.display = 'block';
            document.getElementById('booking-success-view').style.display = 'none';
            selectedBookingSlot = null;

            // Check if current user has phone number stored. If not, show phone wrapper
            const elPhoneWrapper = document.getElementById('booking-phone-wrapper');
            if (elPhoneWrapper) {
                if (state.currentUser && !state.currentUser.phone) {
                    elPhoneWrapper.style.display = 'block';
                    document.getElementById('booking-phone-input').value = '';
                } else {
                    elPhoneWrapper.style.display = 'none';
                }
            }

            modal.style.display = 'flex';
        }
    };

    const elBtnCancelSurveyRequest = document.getElementById('btn-cancel-survey-request');
    if (elBtnCancelSurveyRequest) {
        elBtnCancelSurveyRequest.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('survey-request-modal').style.display = 'none';
        });
    }

    const elBtnCloseSurveySuccess = document.getElementById('btn-close-survey-success');
    if (elBtnCloseSurveySuccess) {
        elBtnCloseSurveySuccess.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('survey-request-modal').style.display = 'none';
        });
    }

    const handleLogout = async (e) => {
        if (e) e.preventDefault();
        const btnLogout = document.getElementById('btn-logout');
        if (btnLogout) {
            btnLogout.disabled = true;
            btnLogout.textContent = 'Logging out...';
        }

        try {
            const response = await fetch('/api/auth/logout', { method: 'POST' });
            if (response.ok) {
                state.currentUser = null;
                
                // Update header login button
                updateHeaderLoginBtn(null);

                // Hide Dashboard and Admin sections
                const elDashboardSection = document.getElementById('dashboard-section');
                if (elDashboardSection) elDashboardSection.style.display = 'none';
                const elAdminSection = document.getElementById('admin-section');
                if (elAdminSection) elAdminSection.style.display = 'none';

                // Restore Configurator Panels and Sidebar
                toggleConfiguratorVisibility(true);

                // Re-lock booking section
                if (elBookingSection) {
                    elBookingSection.classList.remove('unlocked');
                    elBookingSection.classList.add('locked');

                    if (!document.getElementById('booking-lock-overlay')) {
                        const bookingOverlay = document.createElement('div');
                        bookingOverlay.className = 'step-lock-overlay';
                        bookingOverlay.id = 'booking-lock-overlay';
                        bookingOverlay.innerHTML = `
                            <i class="fas fa-calendar-times lock-icon"></i>
                            <h4>Booking Locked</h4>
                            <p>Verify your email address in Step 4 to unlock our live virtual survey calendar.</p>
                        `;
                        elBookingSection.appendChild(bookingOverlay);
                    }
                }

                // Restore Auth inputs
                elAuthEmailView.style.display = 'block';
                elAuthOtpView.style.display = 'none';
                elAuthSuccessView.style.display = 'none';
                elAuthEmailInput.value = '';
                elOtpFields.forEach(field => { field.value = ''; });

                // Reset booking view
                elBookingFormView.style.display = 'block';
                elBookingSuccessView.style.display = 'none';
                elBookingDate.value = '';
                elSlotsContainerWrapper.style.display = 'none';
                elAvailableSlotsGrid.innerHTML = '';
                selectedBookingSlot = null;
                elBtnConfirmBooking.disabled = true;

                window.scrollTo({ top: 0, behavior: 'smooth' });
                alert('Successfully logged out.');
            }
        } catch (err) {
            console.error('[Logout] Failed to log out:', err);
        } finally {
            if (btnLogout) {
                btnLogout.disabled = false;
                btnLogout.textContent = 'Log Out';
            }
        }
    };

    // Wire up listeners for modal, forms, and tabs
    // Wire up listeners for modal, forms, and tabs
    const btnSavedConfigs = document.getElementById('tab-saved-configs');
    const btnSurveys = document.getElementById('tab-surveys');
    const btnInvestments = document.getElementById('tab-investments');
    const viewSavedConfigs = document.getElementById('dashboard-configs-view');
    const viewSurveys = document.getElementById('dashboard-surveys-view');
    const viewInvestments = document.getElementById('dashboard-investments-view');

    if (btnSavedConfigs && btnSurveys && btnInvestments) {
        btnSavedConfigs.addEventListener('click', (e) => {
            e.preventDefault();
            btnSavedConfigs.classList.add('active');
            btnSurveys.classList.remove('active');
            btnInvestments.classList.remove('active');
            viewSavedConfigs.style.display = 'block';
            viewSurveys.style.display = 'none';
            viewInvestments.style.display = 'none';
        });

        btnSurveys.addEventListener('click', (e) => {
            e.preventDefault();
            btnSavedConfigs.classList.remove('active');
            btnSurveys.classList.add('active');
            btnInvestments.classList.remove('active');
            viewSavedConfigs.style.display = 'none';
            viewSurveys.style.display = 'block';
            viewInvestments.style.display = 'none';
        });

        btnInvestments.addEventListener('click', (e) => {
            e.preventDefault();
            btnSavedConfigs.classList.remove('active');
            btnSurveys.classList.remove('active');
            btnInvestments.classList.add('active');
            viewSavedConfigs.style.display = 'none';
            viewSurveys.style.display = 'none';
            viewInvestments.style.display = 'block';
        });
    }

    const adminTabSlots = document.getElementById('admin-tab-slots');
    const adminTabConfigs = document.getElementById('admin-tab-configs');
    const adminTabApprovals = document.getElementById('admin-tab-approvals');
    const adminTabInvestors = document.getElementById('admin-tab-investors');
    const adminTabLinks = document.getElementById('admin-tab-links');
    const adminTabGiftPower = document.getElementById('admin-tab-gift-power');
    const adminViewSlots = document.getElementById('admin-slots-view');
    const adminViewConfigs = document.getElementById('admin-configs-view');
    const adminViewApprovals = document.getElementById('admin-approvals-view');
    const adminViewInvestors = document.getElementById('admin-investors-view');
    const adminViewLinks = document.getElementById('admin-links-view');
    const adminViewGiftPower = document.getElementById('admin-gift-power-view');

    if (adminTabSlots && adminTabConfigs && adminTabApprovals && adminTabInvestors) {
        const adminTabProjects = document.getElementById('admin-tab-projects');
        const adminViewProjects = document.getElementById('admin-projects-view');

        const deactivateProjectsTab = () => {
            if (adminTabProjects) adminTabProjects.classList.remove('active');
            if (adminViewProjects) adminViewProjects.style.display = 'none';
        };

        adminTabSlots.addEventListener('click', (e) => {
            e.preventDefault();
            adminTabSlots.classList.add('active');
            adminTabConfigs.classList.remove('active');
            adminTabApprovals.classList.remove('active');
            adminTabInvestors.classList.remove('active');
            if (adminTabLinks) adminTabLinks.classList.remove('active');
            if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
            deactivateProjectsTab();
            adminViewSlots.style.display = 'block';
            adminViewConfigs.style.display = 'none';
            adminViewApprovals.style.display = 'none';
            adminViewInvestors.style.display = 'none';
            if (adminViewLinks) adminViewLinks.style.display = 'none';
            if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';

            markTabAsSeen('slots');
        });

        adminTabConfigs.addEventListener('click', (e) => {
            e.preventDefault();
            adminTabSlots.classList.remove('active');
            adminTabConfigs.classList.add('active');
            adminTabApprovals.classList.remove('active');
            adminTabInvestors.classList.remove('active');
            if (adminTabLinks) adminTabLinks.classList.remove('active');
            if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
            deactivateProjectsTab();
            adminViewSlots.style.display = 'none';
            adminViewConfigs.style.display = 'block';
            adminViewApprovals.style.display = 'none';
            adminViewInvestors.style.display = 'none';
            if (adminViewLinks) adminViewLinks.style.display = 'none';
            if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';

            markTabAsSeen('configs');
        });

        adminTabApprovals.addEventListener('click', (e) => {
            e.preventDefault();
            adminTabSlots.classList.remove('active');
            adminTabConfigs.classList.remove('active');
            adminTabApprovals.classList.add('active');
            adminTabInvestors.classList.remove('active');
            if (adminTabLinks) adminTabLinks.classList.remove('active');
            if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
            deactivateProjectsTab();
            adminViewSlots.style.display = 'none';
            adminViewConfigs.style.display = 'none';
            adminViewApprovals.style.display = 'block';
            adminViewInvestors.style.display = 'none';
            if (adminViewLinks) adminViewLinks.style.display = 'none';
            if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';

            markTabAsSeen('approvals');
        });

        adminTabInvestors.addEventListener('click', (e) => {
            e.preventDefault();
            adminTabSlots.classList.remove('active');
            adminTabConfigs.classList.remove('active');
            adminTabApprovals.classList.remove('active');
            adminTabInvestors.classList.add('active');
            if (adminTabLinks) adminTabLinks.classList.remove('active');
            if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
            deactivateProjectsTab();
            adminViewSlots.style.display = 'none';
            adminViewConfigs.style.display = 'none';
            adminViewApprovals.style.display = 'none';
            adminViewInvestors.style.display = 'block';
            if (adminViewLinks) adminViewLinks.style.display = 'none';
            if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';
            loadAdminInvestorLists();

            markTabAsSeen('investors');
        });

        if (adminTabLinks) {
            adminTabLinks.addEventListener('click', (e) => {
                e.preventDefault();
                adminTabSlots.classList.remove('active');
                adminTabConfigs.classList.remove('active');
                adminTabApprovals.classList.remove('active');
                adminTabInvestors.classList.remove('active');
                adminTabLinks.classList.add('active');
                if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
                deactivateProjectsTab();
                adminViewSlots.style.display = 'none';
                adminViewConfigs.style.display = 'none';
                adminViewApprovals.style.display = 'none';
                adminViewInvestors.style.display = 'none';
                if (adminViewLinks) adminViewLinks.style.display = 'block';
                if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';
            });
        }

        if (adminTabGiftPower) {
            adminTabGiftPower.addEventListener('click', (e) => {
                e.preventDefault();
                adminTabSlots.classList.remove('active');
                adminTabConfigs.classList.remove('active');
                adminTabApprovals.classList.remove('active');
                adminTabInvestors.classList.remove('active');
                if (adminTabLinks) adminTabLinks.classList.remove('active');
                adminTabGiftPower.classList.add('active');
                deactivateProjectsTab();
                adminViewSlots.style.display = 'none';
                adminViewConfigs.style.display = 'none';
                adminViewApprovals.style.display = 'none';
                adminViewInvestors.style.display = 'none';
                if (adminViewLinks) adminViewLinks.style.display = 'none';
                if (adminViewGiftPower) adminViewGiftPower.style.display = 'block';
                loadAdminGiftPowerList();

                markTabAsSeen('giftPower');
            });
        }

        if (adminTabProjects && adminViewProjects) {
            adminTabProjects.addEventListener('click', (e) => {
                e.preventDefault();
                adminTabSlots.classList.remove('active');
                adminTabConfigs.classList.remove('active');
                adminTabApprovals.classList.remove('active');
                adminTabInvestors.classList.remove('active');
                if (adminTabLinks) adminTabLinks.classList.remove('active');
                if (adminTabGiftPower) adminTabGiftPower.classList.remove('active');
                adminTabProjects.classList.add('active');

                adminViewSlots.style.display = 'none';
                adminViewConfigs.style.display = 'none';
                adminViewApprovals.style.display = 'none';
                adminViewInvestors.style.display = 'none';
                if (adminViewLinks) adminViewLinks.style.display = 'none';
                if (adminViewGiftPower) adminViewGiftPower.style.display = 'none';
                adminViewProjects.style.display = 'block';

                loadAdminProjectsList();
            });

            // Filter chips listeners
            document.querySelectorAll('.project-filter-chip').forEach(chip => {
                chip.addEventListener('click', (e) => {
                    e.preventDefault();
                    document.querySelectorAll('.project-filter-chip').forEach(c => c.classList.remove('active'));
                    chip.classList.add('active');
                    activeProjectFilter = chip.getAttribute('data-status') || 'ALL';
                    renderAdminProjectsList(state.loadedProjects, activeProjectFilter);
                });
            });

            // Refresh & Sync Calendar button
            const btnRefreshProjects = document.getElementById('btn-refresh-projects');
            if (btnRefreshProjects) {
                btnRefreshProjects.addEventListener('click', async (e) => {
                    e.preventDefault();
                    btnRefreshProjects.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Syncing...`;
                    btnRefreshProjects.disabled = true;
                    try {
                        await loadAdminProjectsList();
                    } finally {
                        btnRefreshProjects.innerHTML = `<i class="fas fa-sync-alt"></i> Refresh & Sync Calendar`;
                        btnRefreshProjects.disabled = false;
                    }
                });
            }

            // Project status modal listeners
            const btnCancelProjStatus = document.getElementById('btn-cancel-project-status');
            if (btnCancelProjStatus) {
                btnCancelProjStatus.addEventListener('click', (e) => {
                    e.preventDefault();
                    document.getElementById('project-status-modal').style.display = 'none';
                });
            }

            const btnModalAddCalendar = document.getElementById('btn-project-add-calendar');
            if (btnModalAddCalendar) {
                btnModalAddCalendar.addEventListener('click', async (e) => {
                    e.preventDefault();
                    const projectId = document.getElementById('modal-project-id').value;
                    if (!projectId) return;

                    const status = document.getElementById('modal-project-status').value;
                    const dateVal = document.getElementById('modal-planned-start-at').value;
                    const note = document.getElementById('modal-pending-reason').value;

                    let plannedStartAt = null;
                    if (dateVal) {
                        plannedStartAt = parseWatDatetimeLocalToUtcIso(dateVal);
                    }

                    if (status === 'SCHEDULED' && (!plannedStartAt || new Date(plannedStartAt) <= new Date())) {
                        alert('Setting a project to SCHEDULED requires a planned date and time in the future.');
                        return;
                    }

                    if (status || plannedStartAt) {
                        try {
                            await updateProjectStatus(projectId, { status, plannedStartAt, note }, false);
                        } catch (err) {
                            return;
                        }
                    }

                    await sendProjectCalendarInvite(projectId);
                });
            }

            const btnModalDownloadReceipt = document.getElementById('btn-modal-download-receipt');
            if (btnModalDownloadReceipt) {
                btnModalDownloadReceipt.addEventListener('click', async (e) => {
                    e.preventDefault();
                    const projectId = document.getElementById('modal-project-id').value;
                    if (!projectId) return;
                    const origHtml = btnModalDownloadReceipt.innerHTML;
                    btnModalDownloadReceipt.disabled = true;
                    btnModalDownloadReceipt.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Downloading...`;
                    try {
                        await downloadProjectReceipt(projectId);
                    } finally {
                        btnModalDownloadReceipt.disabled = false;
                        btnModalDownloadReceipt.innerHTML = origHtml;
                    }
                });
            }

            const formProjStatus = document.getElementById('project-status-form');
            if (formProjStatus) {
                formProjStatus.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    const projectId = document.getElementById('modal-project-id').value;
                    const status = document.getElementById('modal-project-status').value;
                    const dateVal = document.getElementById('modal-planned-start-at').value;
                    const note = document.getElementById('modal-pending-reason').value;

                    let plannedStartAt = null;
                    if (dateVal) {
                        plannedStartAt = parseWatDatetimeLocalToUtcIso(dateVal);
                    }

                    if (status === 'SCHEDULED') {
                        if (!plannedStartAt || new Date(plannedStartAt) <= new Date()) {
                            alert('Setting a project to SCHEDULED requires a planned date and time in the future.');
                            return;
                        }
                    }

                    await updateProjectStatus(projectId, { status, plannedStartAt, note });
                });
            }
        }
    }

    // Modal listeners
    const elBtnCancelInvoiceEdit = document.getElementById('btn-cancel-invoice-edit');
    if (elBtnCancelInvoiceEdit) {
        elBtnCancelInvoiceEdit.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('invoice-editor-modal').style.display = 'none';
        });
    }

    const elInvoiceEditForm = document.getElementById('invoice-edit-form');
    if (elInvoiceEditForm) {
        elInvoiceEditForm.addEventListener('submit', submitInvoiceEdit);
    }

    const btnAddInvoiceItem = document.getElementById('btn-add-invoice-item');
    if (btnAddInvoiceItem) {
        btnAddInvoiceItem.addEventListener('click', () => {
            addInvoiceEditorCustomItem();
            updateInvoiceEditorPricingSummary();
        });
    }

    ['edit-hw-price', 'edit-service-price', 'edit-total-price'].forEach(id => {
        const input = document.getElementById(id);
        if (input) input.addEventListener('input', updateInvoiceEditorPricingSummary);
    });

    // Save Active configuration click listener
    const elBtnSaveCurrentConfig = document.getElementById('btn-save-current-config');
    if (elBtnSaveCurrentConfig) {
        elBtnSaveCurrentConfig.addEventListener('click', saveActiveConfiguration);
    }

    // Auto calculate modal invoice pricing on edit
    const modalInputIds = ['edit-panel-count', 'edit-panel-wattage', 'edit-inverter-count', 'edit-inverter-model', 'edit-bat5-count', 'edit-bat15-count'];
    modalInputIds.forEach(id => {
        const inputEl = document.getElementById(id);
        if (inputEl) {
            inputEl.addEventListener('input', recalculateInvoiceInModal);
            inputEl.addEventListener('change', recalculateInvoiceInModal);
        }
    });

    // Close modal on click outside
    window.addEventListener('click', (e) => {
        const modal = document.getElementById('invoice-editor-modal');
        if (e.target === modal) {
            modal.style.display = 'none';
        }
        const receiptModal = document.getElementById('receipt-modal');
        if (e.target === receiptModal) {
            receiptModal.style.display = 'none';
        }
        const createProposalModal = document.getElementById('create-proposal-modal');
        if (e.target === createProposalModal) {
            createProposalModal.style.display = 'none';
        }
        const investmentModal = document.getElementById('investment-breakdown-modal');
        if (e.target === investmentModal) {
            investmentModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
    });

    // Investment Breakdown Modal Listeners
    const btnCloseBreakdown = document.getElementById('btn-close-breakdown-modal');
    if (btnCloseBreakdown) {
        btnCloseBreakdown.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('investment-breakdown-modal').style.display = 'none';
            document.body.style.overflow = 'auto';
        });
    }

    const breakdownTabLedger = document.getElementById('breakdown-tab-ledger');
    const breakdownTabRules = document.getElementById('breakdown-tab-rules');
    const breakdownViewLedger = document.getElementById('breakdown-ledger-view');
    const breakdownViewRules = document.getElementById('breakdown-rules-view');

    if (breakdownTabLedger && breakdownTabRules && breakdownViewLedger && breakdownViewRules) {
        breakdownTabLedger.addEventListener('click', (e) => {
            e.preventDefault();
            breakdownTabLedger.classList.add('active');
            breakdownTabRules.classList.remove('active');
            breakdownViewLedger.style.display = 'block';
            breakdownViewRules.style.display = 'none';
        });

        breakdownTabRules.addEventListener('click', (e) => {
            e.preventDefault();
            breakdownTabLedger.classList.remove('active');
            breakdownTabRules.classList.add('active');
            breakdownViewLedger.style.display = 'none';
            breakdownViewRules.style.display = 'block';
        });
    }

    // Receipt Modal listeners
    const elBtnCancelReceipt = document.getElementById('btn-cancel-receipt');
    if (elBtnCancelReceipt) {
        elBtnCancelReceipt.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('receipt-modal').style.display = 'none';
        });
    }

    const elReceiptForm = document.getElementById('receipt-form');
    if (elReceiptForm) {
        elReceiptForm.addEventListener('submit', submitReceipt);
    }

    // Create Proposal Modal listeners
    // Create Proposal Modal listeners
    const elBtnOpenCreateProposal = document.getElementById('btn-open-create-proposal');
    if (elBtnOpenCreateProposal) {
        elBtnOpenCreateProposal.addEventListener('click', (e) => {
            e.preventDefault();
            
            // Reset the form first to clear old data
            document.getElementById('create-proposal-form').reset();
            
            // Clear dynamic custom accessories container
            const container = document.getElementById('prop-custom-items-container');
            if (container) container.innerHTML = '';

            // Hide discount panel and reset USD displays
            const elDiscountPanel = document.getElementById('prop-discount-panel');
            if (elDiscountPanel) elDiscountPanel.style.display = 'none';
            const elUsdDisplay = document.getElementById('prop-usd-price-display');
            if (elUsdDisplay) elUsdDisplay.textContent = '(≈ $0)';

            // Repopulate dynamic inverter options
            const elPropInverterModel = document.getElementById('prop-inverter-model');
            if (elPropInverterModel && Object.keys(pricingData).length > 0) {
                elPropInverterModel.innerHTML = '';
                
                const inverterOptions = [];
                Object.keys(pricingData).forEach(key => {
                    const item = pricingData[key];
                    if (key.includes('KVA')) {
                        const match = key.match(/(\d+)\s*KVA/i);
                        const kvaSize = match ? parseInt(match[1], 10) : 0;
                        inverterOptions.push({
                            val: key,
                            kva: kvaSize,
                            label: item.Description || item.description || item.component_name || `${key} Hybrid Smart Inverter`,
                            key: key
                        });
                    }
                });

                inverterOptions.sort((a, b) => a.kva - b.kva);
                inverterOptions.forEach(inv => {
                    const qty = getStockQty(inv.val);
                    const opt = document.createElement('option');
                    opt.value = inv.val;

                    if (qty === 0) {
                        opt.textContent = `${inv.label} [Out of Stock]`;
                        opt.disabled = true;
                    } else if (qty <= 10) {
                        opt.textContent = `${inv.label} [Limited Stock]`;
                    } else {
                        opt.textContent = inv.label;
                    }
                    elPropInverterModel.appendChild(opt);
                });
            }

            document.getElementById('create-proposal-modal').style.display = 'flex';
            
            // Run initial calculations
            recalculateCustomProposal();
        });
    }

    const elBtnCancelCreateProposal = document.getElementById('btn-cancel-create-proposal');
    if (elBtnCancelCreateProposal) {
        elBtnCancelCreateProposal.addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('create-proposal-modal').style.display = 'none';
        });
    }

    const elCreateProposalForm = document.getElementById('create-proposal-form');
    if (elCreateProposalForm) {
        elCreateProposalForm.addEventListener('submit', submitCreateProposal);
    }

    // Attach real-time recalculation event listeners to custom proposal inputs
    const propInputIds = ['prop-panel-count', 'prop-panel-wattage', 'prop-inverter-count', 'prop-inverter-model', 'prop-total-price'];
    propInputIds.forEach(id => {
        const inputEl = document.getElementById(id);
        if (inputEl) {
            inputEl.addEventListener('input', recalculateCustomProposal);
            inputEl.addEventListener('change', recalculateCustomProposal);
        }
    });

    // Battery Mutual Exclusivity for custom proposal form
    const elPropBat5 = document.getElementById('prop-bat5-count');
    const elPropBat15 = document.getElementById('prop-bat15-count');
    if (elPropBat5 && elPropBat15) {
        elPropBat5.addEventListener('input', () => {
            const b5 = parseInt(elPropBat5.value, 10) || 0;
            if (b5 > 0) {
                elPropBat15.value = 0;
            }
            recalculateCustomProposal();
        });

        elPropBat15.addEventListener('input', () => {
            const b15 = parseInt(elPropBat15.value, 10) || 0;
            if (b15 > 0) {
                elPropBat5.value = 0;
            }
            recalculateCustomProposal();
        });
    }

    // Add Custom Accessory Line Item Button Listener
    const elBtnPropAddCustomItem = document.getElementById('btn-prop-add-custom-item');
    if (elBtnPropAddCustomItem) {
        elBtnPropAddCustomItem.addEventListener('click', (e) => {
            e.preventDefault();
            addCustomProposalItemRow();
        });
    }

    // Header Login/Logout click handler
    const elHeaderLoginBtn = document.getElementById('header-login-btn');
    if (elHeaderLoginBtn) {
        elHeaderLoginBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (state.currentUser) {
                handleLogout();
            } else {
                openLoginModal();
            }
        });
    }

    // Delegate Logout click
    document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-logout') {
            e.preventDefault();
            handleLogout();
        }
    });

    // Admin Approval & Search Event Listeners
    const elAdminSearchInput = document.getElementById('admin-search-input');
    if (elAdminSearchInput) {
        elAdminSearchInput.addEventListener('input', filterAdminData);
    }

    const elBtnCopyShareInvest = document.getElementById('btn-copy-share-invest');
    if (elBtnCopyShareInvest) {
        elBtnCopyShareInvest.addEventListener('click', (e) => {
            e.preventDefault();
            const input = document.getElementById('share-link-invest');
            if (input) {
                const fullUrl = new URL(input.value, window.location.origin).href;
                navigator.clipboard.writeText(fullUrl).then(() => {
                    const originalText = elBtnCopyShareInvest.innerText;
                    elBtnCopyShareInvest.innerText = 'Copied!';
                    setTimeout(() => {
                        elBtnCopyShareInvest.innerText = originalText;
                    }, 2000);
                }).catch(err => {
                    console.error('Failed to copy text: ', err);
                });
            }
        });
    }

    const elBtnApproveProposal = document.getElementById('btn-approve-proposal');
    if (elBtnApproveProposal) {
        elBtnApproveProposal.addEventListener('click', async (e) => {
            e.preventDefault();
            const configId = document.getElementById('edit-config-id').value;
            const customerName = document.getElementById('edit-customer-name').value.trim();
            const emailMessage = document.getElementById('edit-email-message').value.trim();
            
            elBtnApproveProposal.disabled = true;
            elBtnApproveProposal.textContent = 'Approving...';
            try {
                const response = await adminFetch('/api/admin/configs/approve', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ configId, customerName, emailMessage })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Approval failed.');

                await loadAdminPortal();

                alert('Proposal successfully approved and emailed to client!');
                document.getElementById('invoice-editor-modal').style.display = 'none';
            } catch (err) {
                alert('Error approving: ' + err.message);
            } finally {
                elBtnApproveProposal.disabled = false;
                elBtnApproveProposal.textContent = 'Approve Proposal';
            }
        });
    }

    const elBtnDenyProposal = document.getElementById('btn-deny-proposal');
    if (elBtnDenyProposal) {
        elBtnDenyProposal.addEventListener('click', async (e) => {
            e.preventDefault();
            const configId = document.getElementById('edit-config-id').value;
            const denialReason = document.getElementById('edit-denial-reason').value.trim();
            if (!denialReason) {
                alert('Please enter a denial reason before continuing.');
                return;
            }
            elBtnDenyProposal.disabled = true;
            elBtnDenyProposal.textContent = 'Denying...';
            try {
                const response = await adminFetch('/api/admin/configs/deny', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ configId, denialReason })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Denial failed.');

                await loadAdminPortal();

                alert('Proposal successfully denied and client notified!');
                document.getElementById('invoice-editor-modal').style.display = 'none';
            } catch (err) {
                alert('Error denying: ' + err.message);
            } finally {
                elBtnDenyProposal.disabled = false;
                elBtnDenyProposal.textContent = 'Deny Proposal';
            }
        });
    }

    // --- Execution Onload ---
    parseUrlParams();
    setupControls();
    setBookingDateConstraints();
    
    // Sequence loadConfig to get dynamic catalog inventory first, then trigger custom calculations
    loadConfig().then(async () => {
        await checkAndApplyDealParam();
        recalculateCustom();
    });
    
    checkSession();
});