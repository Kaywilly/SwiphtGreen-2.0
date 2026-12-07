/**
 * @file deals.js
 * @description Frontend script for rendering promotional solar bundle packages dynamically from /api/deals,
 * with deep-linking (ad direct targeting) and native/clipboard social sharing support.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loading-deals');
    const gridEl = document.getElementById('deals-grid');

    // Toast helper for user feedback
    let toastTimeout = null;
    const showToast = (message) => {
        const toastEl = document.getElementById('deals-toast');
        const toastMsgEl = document.getElementById('deals-toast-msg');
        if (!toastEl || !toastMsgEl) return;
        toastMsgEl.textContent = message;
        toastEl.classList.add('show');
        if (toastTimeout) clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toastEl.classList.remove('show');
        }, 3000);
    };

    try {
        const response = await fetch('/api/deals');
        if (!response.ok) {
            throw new Error(`Failed to load promotional deals (Status: ${response.status})`);
        }

        const data = await response.json();
        const deals = data.deals || [];

        if (deals.length === 0) {
            loadingEl.innerHTML = `
                <i class="fas fa-box-open" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                <p style="font-size: 1.1rem; color: #64748b;">There are currently no active promotional bundles. Check back soon or design a custom system!</p>
                <a href="configure.html" class="btn btn-primary" style="display: inline-block; margin-top: 1rem; text-decoration: none;">Configure Custom Solar</a>
            `;
            return;
        }

        // Render deal cards with unique IDs for deep linking and action buttons
        gridEl.innerHTML = deals.map(deal => {
            const badgeHtml = deal.badge_text 
                ? `<span class="deal-card-badge">${deal.badge_text}</span>` 
                : (deal.discount_percent > 0 ? `<span class="deal-card-badge">${deal.discount_percent}% OFF</span>` : '');

            // Format battery string
            const batteryDetails = [];
            if (deal.battery_5kwh_count > 0) batteryDetails.push(`${deal.battery_5kwh_count}x 5kWh`);
            if (deal.battery_15kwh_count > 0) batteryDetails.push(`${deal.battery_15kwh_count}x 15kWh`);
            const batteryDetailStr = batteryDetails.length > 0 ? ` (${batteryDetails.join(', ')})` : '';

            // Format details note if available
            const detailsHtml = deal.details 
                ? `<div class="deal-details-box"><i class="fas fa-info-circle" style="color: var(--primary-accent); margin-right: 0.35rem;"></i>${deal.details}</div>` 
                : '';

            return `
                <div class="deal-card" id="${deal.deal_id}" data-deal-id="${deal.deal_id}">
                    ${badgeHtml}
                    <div class="deal-card-header">
                        <h2 class="deal-title">${deal.deal_name}</h2>
                        <div class="deal-specs-pills">
                            <span class="spec-pill"><i class="fas fa-solar-panel"></i> ${deal.panel_count} Panels</span>
                            <span class="spec-pill"><i class="fas fa-bolt"></i> ${deal.inverter_size}</span>
                            <span class="spec-pill"><i class="fas fa-car-battery"></i> ${deal.total_battery_kwh}kWh Battery</span>
                        </div>
                    </div>

                    <div class="deal-card-body">
                        ${detailsHtml}

                        <ul class="deal-hardware-list">
                            <li>
                                <i class="fas fa-check-circle"></i>
                                <div><strong>Solar Array:</strong> ${deal.panel_count}x ${deal.panel_wattage}W Panels (${deal.pv_kwp} kWp rating)</div>
                            </li>
                            <li>
                                <i class="fas fa-check-circle"></i>
                                <div><strong>Inverter:</strong> 1x ${deal.inverter_size} Smart Hybrid Inverter</div>
                            </li>
                            <li>
                                <i class="fas fa-check-circle"></i>
                                <div><strong>Lithium Storage:</strong> ${deal.total_battery_kwh}kWh Total Capacity${batteryDetailStr}</div>
                            </li>
                            <li>
                                <i class="fas fa-check-circle"></i>
                                <div><strong>Estimated Yield:</strong> ~${deal.daily_generation_kwh} kWh/day clean generation</div>
                            </li>
                        </ul>
                    </div>

                    <div class="deal-pricing-section">
                        <div class="strikethrough-row">
                            <span>Standard CapEx:</span>
                            <del>₦${deal.standard_price_ngn.toLocaleString('en-NG')}</del>
                            <del style="color: #94a3b8; font-size: 0.8rem;">(≈ $${deal.standard_price_usd.toLocaleString('en-US')})</del>
                        </div>

                        <div class="deal-price-row">
                            <span class="deal-price-ngn">₦${deal.deal_price_ngn.toLocaleString('en-NG')}</span>
                            <span class="deal-price-usd">(≈ $${deal.deal_price_usd.toLocaleString('en-US')})</span>
                        </div>

                        ${deal.discount_percent > 0 ? `
                            <div class="discount-badge-bar">
                                <i class="fas fa-tags"></i>
                                <span>Save ${deal.discount_percent}% (₦${deal.discount_ngn.toLocaleString('en-NG')} off standard price)</span>
                            </div>
                        ` : ''}

                        <div class="deal-card-actions">
                            <a href="configure.html?deal=${encodeURIComponent(deal.deal_id)}" class="btn-get-deal">
                                <i class="fas fa-arrow-right"></i> Get This Deal
                            </a>
                            <button type="button" class="btn-share-deal" data-deal-id="${deal.deal_id}" data-deal-name="${encodeURIComponent(deal.deal_name)}" aria-label="Share ${deal.deal_name} Deal">
                                <i class="fas fa-share-nodes"></i> Share
                            </button>
                        </div>

                        <div class="deal-terms-footnote">
                            <i class="fas fa-info-circle"></i> Available subject to hardware availability and stock verification.
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        loadingEl.style.display = 'none';
        gridEl.style.display = 'grid';

        // --- Social Share Handler (Web Share API + Clipboard Fallback) ---
        gridEl.addEventListener('click', async (e) => {
            const shareBtn = e.target.closest('.btn-share-deal');
            if (!shareBtn) return;

            const dealId = shareBtn.getAttribute('data-deal-id');
            const rawDealName = decodeURIComponent(shareBtn.getAttribute('data-deal-name') || 'Solar Deal');
            const shareUrl = `${window.location.origin}/deals.html?deal=${encodeURIComponent(dealId)}`;

            // Check for native mobile share sheet (WhatsApp, Telegram, etc.)
            if (navigator.share) {
                try {
                    await navigator.share({
                        title: `${rawDealName} | SwiphtGreen Solar Deals`,
                        text: `Check out the ${rawDealName} solar bundle on SwiphtGreen (Tier-1 Panels + Hybrid Inverter + Lithium Battery):`,
                        url: shareUrl
                    });
                    return;
                } catch (shareErr) {
                    if (shareErr.name === 'AbortError') return; // User cancelled share sheet
                }
            }

            // Clipboard copy fallback
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(shareUrl);
                } else {
                    const textArea = document.createElement('textarea');
                    textArea.value = shareUrl;
                    textArea.style.position = 'fixed';
                    textArea.style.opacity = '0';
                    document.body.appendChild(textArea);
                    textArea.select();
                    document.execCommand('copy');
                    document.body.removeChild(textArea);
                }

                showToast(`Deal link copied to clipboard!`);
                const originalHtml = shareBtn.innerHTML;
                shareBtn.innerHTML = `<i class="fas fa-check"></i> Copied!`;
                setTimeout(() => {
                    shareBtn.innerHTML = originalHtml;
                }, 2000);
            } catch (err) {
                console.error('[Deals] Failed to copy deal link:', err);
                prompt('Copy this deal link:', shareUrl);
            }
        });

        // --- Deep-Linking Support for Ad Campaigns (?deal=... or #...) ---
        const urlParams = new URLSearchParams(window.location.search);
        const targetDealParam = (urlParams.get('deal') || window.location.hash.replace('#', '')).trim().toLowerCase();

        if (targetDealParam) {
            const cards = Array.from(gridEl.querySelectorAll('.deal-card'));
            const matchedCard = cards.find(card => {
                const cardId = (card.getAttribute('data-deal-id') || '').toLowerCase();
                const cardTitle = (card.querySelector('.deal-title')?.textContent || '').toLowerCase();
                return cardId === targetDealParam ||
                       cardTitle.includes(targetDealParam) ||
                       targetDealParam.includes(cardId);
            });

            if (matchedCard) {
                matchedCard.classList.add('deal-card-spotlight');

                // Inject visual spotlight tag to guide user focus immediately
                const headerEl = matchedCard.querySelector('.deal-card-header');
                if (headerEl && !matchedCard.querySelector('.deal-spotlight-tag')) {
                    const tag = document.createElement('div');
                    tag.className = 'deal-spotlight-tag';
                    tag.innerHTML = '<i class="fas fa-bolt"></i> Spotlighted Deal';
                    headerEl.insertBefore(tag, headerEl.firstChild);
                }

                // Smoothly scroll and center the target card into view
                setTimeout(() => {
                    matchedCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 250);
            }
        }

    } catch (err) {
        console.error('[DealsPage] Error loading deals:', err);
        loadingEl.innerHTML = `
            <i class="fas fa-exclamation-triangle" style="font-size: 2.5rem; color: #ef4444; margin-bottom: 1rem;"></i>
            <p style="color: #64748b; font-weight: 600;">Unable to load promotional deals at this moment. Please refresh or explore our custom designer.</p>
            <a href="configure.html" class="btn btn-primary" style="display: inline-block; margin-top: 1rem; text-decoration: none;">Configure Custom Solar</a>
        `;
    }
});
