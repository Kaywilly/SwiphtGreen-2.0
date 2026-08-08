document.addEventListener('DOMContentLoaded', () => {
    // --- Sponsor Type Toggle Selector ---
    const optIndividual = document.getElementById('opt-individual');
    const optOrganization = document.getElementById('opt-organization');
    const orgNameWrapper = document.getElementById('org-name-wrapper');
    const orgNameInput = document.getElementById('org-name');
    let activeSponsorType = 'Individual';

    if (optIndividual && optOrganization && orgNameWrapper && orgNameInput) {
        optIndividual.addEventListener('click', () => {
            optIndividual.classList.add('active');
            optOrganization.classList.remove('active');
            activeSponsorType = 'Individual';
            
            // Smoothly collapse Organization Name block
            orgNameWrapper.classList.remove('show');
            orgNameInput.required = false;
            orgNameInput.value = '';
            clearFieldError(orgNameInput);
        });

        optOrganization.addEventListener('click', () => {
            optOrganization.classList.add('active');
            optIndividual.classList.remove('active');
            activeSponsorType = 'Organization';
            
            // Smoothly expand Organization Name block
            orgNameWrapper.classList.add('show');
            orgNameInput.required = true;
            orgNameInput.focus();
        });
    }

    // --- Inline Field Errors Helpers ---
    function showFieldError(inputEl, message) {
        // Remove any existing error-feedback elements in the same form-group
        clearFieldError(inputEl);

        // Highlight input border
        inputEl.style.borderColor = '#dc2626';
        inputEl.style.boxShadow = '0 0 0 3px rgba(220, 38, 38, 0.15)';

        // Append small error message span
        const parent = inputEl.parentElement;
        const errSpan = document.createElement('span');
        errSpan.className = 'invalid-feedback';
        errSpan.style.color = '#dc2626';
        errSpan.style.fontSize = '0.8rem';
        errSpan.style.fontWeight = '500';
        errSpan.style.marginTop = '0.25rem';
        errSpan.style.display = 'block';
        errSpan.textContent = message;
        parent.appendChild(errSpan);
    }

    function clearFieldError(inputEl) {
        inputEl.style.borderColor = '';
        inputEl.style.boxShadow = '';
        const parent = inputEl.parentElement;
        if (parent) {
            const feedback = parent.querySelector('.invalid-feedback');
            if (feedback) {
                feedback.remove();
            }
        }
    }

    // Bind real-time input listeners to clear errors on typing
    const formFields = document.querySelectorAll('.form-input');
    formFields.forEach(field => {
        field.addEventListener('input', () => {
            clearFieldError(field);
            // Hide generic submission error alert if visible
            const globalAlert = document.getElementById('generic-submit-error');
            if (globalAlert) globalAlert.style.display = 'none';
        });
    });

    // Temp cache to hold validated form details during slot selection phase
    let validatedSponsorData = null;

    // --- Gift Power Details Form Listener ---
    const giftPowerForm = document.getElementById('gift-power-form');
    const giftPowerSuccess = document.getElementById('gift-power-success');
    const btnSubmitGift = document.getElementById('btn-submit-gift');

    const bookingModal = document.getElementById('booking-modal');
    const btnCancelBooking = document.getElementById('btn-cancel-booking');
    const btnCloseBookingSuccess = document.getElementById('btn-close-booking-success');
    const bookingFormView = document.getElementById('booking-form-view');
    const bookingSuccessView = document.getElementById('booking-success-view');
    const bookingDateInput = document.getElementById('booking-date');
    const slotsWrapper = document.getElementById('slots-container-wrapper');
    const slotsGrid = document.getElementById('available-slots-grid');
    const btnConfirmBooking = document.getElementById('btn-confirm-booking');
    const bookingAlert = document.getElementById('booking-alert');
    let selectedSlot = null;

    if (giftPowerForm && bookingModal && btnSubmitGift) {
        giftPowerForm.addEventListener('submit', (e) => {
            e.preventDefault();

            // Retrieve fields
            const fullNameEl = document.getElementById('sponsor-name');
            const projectLocationEl = document.getElementById('project-location');
            const emailEl = document.getElementById('email-address');
            const projectSummaryEl = document.getElementById('project-summary');

            const fullName = fullNameEl.value.trim();
            const projectLocation = projectLocationEl.value.trim();
            const email = emailEl.value.trim();
            const projectSummary = projectSummaryEl.value.trim();
            const organizationName = orgNameInput ? orgNameInput.value.trim() : '';

            // Clean previous errors
            formFields.forEach(field => clearFieldError(field));
            
            let hasErrors = false;

            // Name validation
            if (!fullName) {
                showFieldError(fullNameEl, 'Full Name is required.');
                hasErrors = true;
            }

            // Organization Name validation
            if (activeSponsorType === 'Organization' && !organizationName) {
                showFieldError(orgNameInput, 'Organization Name is required.');
                hasErrors = true;
            }

            // Location validation
            if (!projectLocation) {
                showFieldError(projectLocationEl, 'Project Location is required.');
                hasErrors = true;
            }

            // Email validation (simple basic regex)
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!email) {
                showFieldError(emailEl, 'Email Address is required.');
                hasErrors = true;
            } else if (!emailRegex.test(email)) {
                showFieldError(emailEl, 'Please enter a valid email address.');
                hasErrors = true;
            }

            // Project Summary validation
            if (!projectSummary) {
                showFieldError(projectSummaryEl, 'Project Summary is required.');
                hasErrors = true;
            }

            // Stop if validation fails
            if (hasErrors) {
                const firstError = document.querySelector('.invalid-feedback');
                if (firstError) {
                    firstError.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                return;
            }

            // Lock details in memory
            validatedSponsorData = {
                fullName,
                sponsorType: activeSponsorType,
                organizationName,
                location: projectLocation,
                email,
                projectSummary
            };

            // Launch the Booking Calendar Modal directly
            openBookingModalForLead();
        });
    }

    // Helper to initialize and reveal the booking date picker overlay
    function openBookingModalForLead() {
        if (!bookingModal) return;

        // Initialize Date bounds constraints: Tomorrow to 30 days out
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

        bookingDateInput.min = formatDate(tomorrow);
        bookingDateInput.max = formatDate(maxDate);
        bookingDateInput.value = '';

        // Reset sub-elements
        slotsWrapper.style.display = 'none';
        slotsGrid.innerHTML = '';
        btnConfirmBooking.disabled = true;
        btnConfirmBooking.textContent = 'Confirm & Submit Details';
        selectedSlot = null;
        if (bookingAlert) bookingAlert.style.display = 'none';
        
        bookingFormView.style.display = 'block';
        bookingSuccessView.style.display = 'none';

        bookingModal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    }

    if (btnCancelBooking) {
        btnCancelBooking.addEventListener('click', (e) => {
            e.preventDefault();
            bookingModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        });
    }

    if (btnCloseBookingSuccess) {
        btnCloseBookingSuccess.addEventListener('click', (e) => {
            e.preventDefault();
            bookingModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        });
    }

    // Close on click outside modal content
    window.addEventListener('click', (e) => {
        if (e.target === bookingModal) {
            bookingModal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
    });

    // Check available slots dynamically on Date change
    if (bookingDateInput && slotsGrid && slotsWrapper) {
        bookingDateInput.addEventListener('change', async () => {
            const date = bookingDateInput.value;
            if (!date) return;

            slotsGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; font-size: 0.85rem; color: var(--text-muted); padding: 1.5rem 0;"><i class="fas fa-spinner fa-spin"></i> Checking slots...</div>';
            slotsWrapper.style.display = 'block';
            btnConfirmBooking.disabled = true;
            selectedSlot = null;
            if (bookingAlert) bookingAlert.style.display = 'none';

            try {
                const response = await fetch(`/api/booking/available-slots?date=${date}`);
                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || 'Failed to check slots.');
                }

                slotsGrid.innerHTML = '';
                const slots = data.slots || [];

                if (slots.length === 0) {
                    slotsGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; font-size: 0.85rem; color: #991b1b; font-weight: 600; padding: 1rem 0;">No open slots on this day. Please try another date.</div>';
                    return;
                }

                slots.forEach(slotIso => {
                    const dateObj = new Date(slotIso);
                    // Convert UTC start to WAT (Nigeria Time: UTC+1)
                    const hours = (dateObj.getUTCHours() + 1) % 24;
                    const formattedTime = `${hours > 12 ? hours - 12 : hours}:00 ${hours >= 12 ? 'PM' : 'AM'} WAT`;

                    const btn = document.createElement('button');
                    btn.className = 'slot-btn';
                    btn.type = 'button';
                    btn.textContent = formattedTime;
                    btn.addEventListener('click', (e) => {
                        e.preventDefault();
                        document.querySelectorAll('.slot-btn').forEach(b => b.classList.remove('selected'));
                        btn.classList.add('selected');
                        selectedSlot = slotIso;
                        btnConfirmBooking.disabled = false;
                    });
                    slotsGrid.appendChild(btn);
                });

            } catch (err) {
                slotsGrid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; font-size: 0.85rem; color: #991b1b; padding: 1rem 0;">${err.message}</div>`;
            }
        });
    }

    // Handle slot confirmation and combined submission inside Modal
    if (btnConfirmBooking) {
        btnConfirmBooking.addEventListener('click', async (e) => {
            e.preventDefault();
            if (!selectedSlot || !validatedSponsorData) return;

            btnConfirmBooking.disabled = true;
            const originalBtnText = btnConfirmBooking.textContent;
            btnConfirmBooking.textContent = 'Submitting Project...';
            if (bookingAlert) bookingAlert.style.display = 'none';

            try {
                const response = await fetch('/api/gift-power/submit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...validatedSponsorData,
                        requestedTimeSlot: selectedSlot
                    })
                });

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || 'Project submission failed.');
                }

                // Close booking modal overlay
                bookingModal.style.display = 'none';
                document.body.style.overflow = 'auto';

                // Transition form view to show success state
                giftPowerForm.style.display = 'none';
                giftPowerSuccess.style.display = 'block';
                giftPowerSuccess.scrollIntoView({ behavior: 'smooth' });

            } catch (err) {
                console.error('[GiftPowerSubmitBooking] Error:', err);
                btnConfirmBooking.disabled = false;
                btnConfirmBooking.textContent = originalBtnText;

                if (bookingAlert) {
                    bookingAlert.textContent = err.message || 'Submission failed. Please try again.';
                    bookingAlert.style.display = 'flex';
                }
            }
        });
    }
});