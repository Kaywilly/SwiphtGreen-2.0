document.addEventListener('DOMContentLoaded', () => {
    const header = document.querySelector('.main-header, .config-header');
    if (!header) return;

    // Create the mobile menu container
    const mobileMenu = document.createElement('div');
    mobileMenu.className = 'mobile-menu';

    // Locate navigation and actions
    const nav = header.querySelector('.main-nav');
    const actions = header.querySelector('.header-actions');
    
    // Create the hamburger toggle button
    const toggle = document.createElement('button');
    toggle.className = 'nav-toggle';
    toggle.setAttribute('aria-label', 'Menu');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = `
        <span class="bar"></span>
        <span class="bar"></span>
        <span class="bar"></span>
    `;

    // Append to header
    header.appendChild(toggle);
    header.appendChild(mobileMenu);

    // Move existing menus inside the mobile-menu container
    if (nav) mobileMenu.appendChild(nav);
    if (actions) mobileMenu.appendChild(actions);

    const closeMenu = () => {
        toggle.classList.remove('open');
        mobileMenu.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
    };

    const toggleMenu = () => {
        const isOpen = toggle.classList.contains('open');
        if (isOpen) {
            closeMenu();
        } else {
            toggle.classList.add('open');
            mobileMenu.classList.add('open');
            toggle.setAttribute('aria-expanded', 'true');
        }
    };

    // Toggle menu click handler
    toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleMenu();
    });

    // Close on clicking a link inside mobile menu
    mobileMenu.addEventListener('click', (e) => {
        if (e.target.tagName === 'A') {
            closeMenu();
        }
    });

    // Close on clicking outside the menu and toggle
    document.addEventListener('click', (e) => {
        if (mobileMenu.classList.contains('open') && !mobileMenu.contains(e.target) && !toggle.contains(e.target)) {
            closeMenu();
        }
    });

    // Close on Escape key press
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeMenu();
        }
    });

    // --- Cookie Consent Banner (Informational Only) ---
    if (!localStorage.getItem('swipht_consent')) {
        const consentBanner = document.createElement('div');
        consentBanner.id = 'cookie-consent-banner';
        consentBanner.style.position = 'fixed';
        consentBanner.style.bottom = '20px';
        consentBanner.style.left = '20px';
        consentBanner.style.right = '20px';
        consentBanner.style.maxWidth = '450px';
        consentBanner.style.backgroundColor = '#131313'; // Rich Jet Black
        consentBanner.style.border = '1px solid #049f82'; // Deep Teal
        consentBanner.style.borderRadius = '8px';
        consentBanner.style.padding = '1rem 1.25rem';
        consentBanner.style.boxShadow = '0 10px 25px rgba(0, 0, 0, 0.3)';
        consentBanner.style.zIndex = '9999';
        consentBanner.style.display = 'flex';
        consentBanner.style.flexDirection = 'column';
        consentBanner.style.gap = '0.75rem';
        consentBanner.style.fontFamily = "'Plus Jakarta Sans', sans-serif";
        consentBanner.style.transition = 'opacity 0.4s ease, transform 0.4s ease';

        consentBanner.innerHTML = `
            <div style="font-size: 0.85rem; color: #fafbfb; line-height: 1.5; margin: 0;">
                We use cookies and basic analytics to understand how you navigate our solar platform. By choosing forward and continuing to use SwiphtGreen, you agree to our privacy policy.
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 0.5rem;">
                <button id="btn-dismiss-consent" style="background-color: #049f82; color: #fafbfb; border: none; font-size: 0.8rem; font-weight: 700; padding: 0.4rem 1rem; border-radius: 4px; cursor: pointer; transition: background-color 0.2s ease;">Got It</button>
            </div>
        `;

        document.body.appendChild(consentBanner);

        const btnDismiss = document.getElementById('btn-dismiss-consent');
        if (btnDismiss) {
            btnDismiss.addEventListener('click', () => {
                localStorage.setItem('swipht_consent', 'accepted');
                consentBanner.style.opacity = '0';
                consentBanner.style.transform = 'translateY(20px)';
                setTimeout(() => {
                    consentBanner.remove();
                }, 400);
            });
        }
    }
});
