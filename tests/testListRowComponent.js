const { spawn } = require('child_process');

async function runTest() {
    console.log('--- Starting Multi-Viewport Visual Test for Refined List-Row Component ---');

    const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    const chrome = spawn(chromePath, [
        '--headless=new',
        '--remote-debugging-port=9222',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1200,800'
    ]);

    let wsUrl = null;
    for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 300));
        try {
            const res = await fetch('http://127.0.0.1:9222/json/version');
            const data = await res.json();
            wsUrl = data.webSocketDebuggerUrl;
            if (wsUrl) break;
        } catch (e) {}
    }

    if (!wsUrl) {
        console.error('Failed to connect to headless Chrome.');
        chrome.kill();
        process.exit(1);
    }

    const ws = new WebSocket(wsUrl);
    let msgId = 1;
    const callbacks = new Map();

    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && callbacks.has(msg.id)) {
            const cb = callbacks.get(msg.id);
            callbacks.delete(msg.id);
            cb(msg.result, msg.error);
        }
    };

    function send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = msgId++;
            callbacks.set(id, (res, err) => {
                if (err) reject(err);
                else resolve(res);
            });
            ws.send(JSON.stringify({ id, method, params }));
        });
    }

    await new Promise(r => ws.onopen = r);

    const { targetId } = await send('Target.createTarget', { url: 'http://localhost:8080/configure.html' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

    async function evaluate(expression) {
        const id = msgId++;
        const p = new Promise((resolve, reject) => {
            callbacks.set(id, (res, err) => {
                if (err) reject(err);
                else resolve(res ? res.result : null);
            });
        });

        ws.send(JSON.stringify({
            id,
            sessionId,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true, awaitPromise: true }
        }));

        return p;
    }

    async function setDeviceMetrics(width, height) {
        const id = msgId++;
        const p = new Promise((resolve, reject) => {
            callbacks.set(id, (res, err) => {
                if (err) reject(err);
                else resolve(res);
            });
        });

        ws.send(JSON.stringify({
            id,
            sessionId,
            method: 'Emulation.setDeviceMetricsOverride',
            params: {
                width,
                height,
                deviceScaleFactor: 1,
                mobile: width <= 600
            }
        }));

        return p;
    }

    await new Promise(r => setTimeout(r, 1500));

    // Real dataset from Google Sheets
    const realBreakdownData = {
        registrations: [],
        breakdowns: [
            {
                Inv_ID: 'SGBI1001',
                Name: 'Olakunle Williams',
                Email: 'olakunlewilliams@gmail.com',
                Pledged: '3500000',
                Invested: '3500000',
                Profit_Share: '43.8%',
                'Investment Name': 'Solar_Panel_Inventory_1002'
            },
            {
                Inv_ID: 'SGBI1007',
                Name: 'Tobiloba Oladejo',
                Email: 'keziayoma@gmail.com',
                Pledged: '1000000',
                Invested: '1000000',
                Profit_Share: '12.5%',
                'Investment Name': 'Solar_Panel_Inventory_1002'
            },
            {
                Inv_ID: 'SGBI1003',
                Name: 'Alex Attere',
                Email: 'alex.attere@gmail.com',
                Pledged: '1000000',
                Invested: '1000000',
                Profit_Share: '12.5%',
                'Investment Name': 'Solar_Panel_Inventory_1002'
            },
            {
                Inv_ID: 'SGBI1001',
                Name: 'Olakunle Williams',
                Email: 'olakunlewilliams@gmail.com',
                Pledged: '4450000',
                Invested: '4450000',
                Profit_Share: '55.6%',
                'Investment Name': 'Solar_Panel_Inventory_1001'
            },
            {
                Inv_ID: '',
                Name: '',
                Email: '',
                Pledged: '',
                Invested: '8000000',
                Profit_Share: '',
                'Investment Name': ''
            }
        ],
        payouts: []
    };

    // Render data onto configure.html
    await evaluate(`
        const view = document.getElementById('admin-investors-view');
        if (view) view.style.display = 'block';
        const adminSec = document.getElementById('admin-section');
        if (adminSec) adminSec.style.display = 'block';

        const data = ${JSON.stringify(realBreakdownData)};
        if (typeof window.renderAdminInvestorPortal === 'function') {
            window.renderAdminInvestorPortal(data);
        }
    `);

    await new Promise(r => setTimeout(r, 400));

    // DESKTOP VERIFICATION (1200px)
    console.log('\n========================================');
    console.log('DESKTOP VIEWPORT (1200px) - STAYS AS IT IS');
    console.log('========================================');
    await setDeviceMetrics(1200, 800);
    await new Promise(r => setTimeout(r, 200));

    const desktopResults = await evaluate(`(() => {
        const rows = document.querySelectorAll('.list-row');
        const r0 = rows[0];
        const header = r0.querySelector('.list-row-header');
        const content = r0.querySelector('.list-row-content');
        const line1 = r0.querySelector('.list-row-line1');
        const line2 = r0.querySelector('.list-row-line2');
        const idSep = r0.querySelector('.list-row-id-sep');
        const chevronWrap = r0.querySelector('.list-row-chevron-wrapper');

        const styleHeader = window.getComputedStyle(header);
        const styleContent = window.getComputedStyle(content);
        const styleIdSep = idSep ? window.getComputedStyle(idSep) : null;
        const styleLine2 = window.getComputedStyle(line2);
        const rect = r0.getBoundingClientRect();

        return {
            totalRows: rows.length,
            collapsedHeight: Math.round(rect.height),
            headerDisplay: styleHeader.display, // should be flex on desktop
            contentDisplay: styleContent.display,
            idSepDisplay: styleIdSep ? styleIdSep.display : 'none', // should be none on desktop
            line2MarginLeft: styleLine2.marginLeft, // auto on desktop
            row0Text: header.textContent.replace(/\\s+/g, ' ').trim()
        };
    })()`);
    console.log('Desktop 1200px:', JSON.stringify(desktopResults.value, null, 2));

    // MOBILE VIEWPORT TESTS (414px, 390px, 375px, 320px)
    const mobileWidths = [414, 390, 375, 320];

    for (const w of mobileWidths) {
        console.log('\n========================================');
        console.log('MOBILE VIEWPORT: ' + w + 'px');
        console.log('========================================');
        await setDeviceMetrics(w, 844);
        await new Promise(r => setTimeout(r, 250));

        const diag = await evaluate(`(() => {
            const r1 = document.querySelectorAll('.list-row')[1];
            const header = r1.querySelector('.list-row-header');
            const content = r1.querySelector('.list-row-content');
            const line1 = r1.querySelector('.list-row-line1');
            const line2 = r1.querySelector('.list-row-line2');
            const body = r1.querySelector('.list-row-body');
            const chevron = r1.querySelector('.list-row-chevron-wrapper');

            return {
                r1OffsetHeight: r1.offsetHeight,
                headerOffsetHeight: header.offsetHeight,
                contentOffsetHeight: content.offsetHeight,
                line1OffsetHeight: line1.offsetHeight,
                line2OffsetHeight: line2.offsetHeight,
                chevronOffsetHeight: chevron.offsetHeight,
                bodyOffsetHeight: body.offsetHeight,
                bodyComputedMaxHeight: window.getComputedStyle(body).maxHeight,
                bodyComputedPadding: window.getComputedStyle(body).padding
            };
        })()`);
        console.log('Element Breakdown Diagnostics (Row 1):', JSON.stringify(diag.value, null, 2));

        const res = await evaluate(`(() => {
            const rows = document.querySelectorAll('.list-row');
            const rowReports = [];

            let hasHorizontalScroll = document.body.scrollWidth > ${w};

            rows.forEach((r, idx) => {
                const header = r.querySelector('.list-row-header');
                const line1 = r.querySelector('.list-row-line1');
                const idEl = r.querySelector('.list-row-id');
                const sepEl = r.querySelector('.list-row-id-sep');
                const nameEl = r.querySelector('.list-row-name');
                const line2 = r.querySelector('.list-row-line2');
                const amtEl = r.querySelector('.list-row-amount');
                const pillEl = r.querySelector('.list-row-pill');
                const statusEl = r.querySelector('.list-row-status');
                const chevronWrap = r.querySelector('.list-row-chevron-wrapper');
                const chevron = r.querySelector('.list-row-chevron');

                const rect = r.getBoundingClientRect();
                const headerRect = header.getBoundingClientRect();
                const chevronRect = chevronWrap.getBoundingClientRect();
                const line2Rect = line2.getBoundingClientRect();
                const nameRect = nameEl.getBoundingClientRect();

                const styleHeader = window.getComputedStyle(header);
                const styleName = window.getComputedStyle(nameEl);
                const styleAmt = window.getComputedStyle(amtEl);
                const stylePill = window.getComputedStyle(pillEl);
                const styleStatus = window.getComputedStyle(statusEl);
                const styleLine2 = window.getComputedStyle(line2);

                const isNameTruncated = nameEl.scrollWidth > nameEl.clientWidth;
                const isLine2Wrapped = line2.scrollHeight > (line2Rect.height + 4);

                rowReports.push({
                    rowIndex: idx,
                    collapsedHeight: Math.round(rect.height),
                    line1Text: line1 ? line1.textContent.replace(/\\s+/g, ' ').trim() : '',
                    hasId: !!idEl,
                    idVisible: idEl ? window.getComputedStyle(idEl).display !== 'none' : false,
                    hasSep: !!sepEl,
                    nameText: nameEl ? nameEl.textContent.trim() : '',
                    nameWidth: Math.round(nameRect.width),
                    nameIsTruncated: isNameTruncated,
                    line2Text: line2 ? line2.textContent.replace(/\\s+/g, ' ').trim() : '',
                    amountText: amtEl ? amtEl.textContent.trim() : '',
                    amountFontSize: styleAmt.fontSize,
                    pillText: pillEl ? pillEl.textContent.trim() : '',
                    pillFontSize: stylePill.fontSize,
                    statusText: statusEl ? statusEl.textContent.trim() : '',
                    line2FlexWrap: styleLine2.flexWrap,
                    line2IsWrapped: isLine2Wrapped,
                    chevronTapWidth: Math.round(chevronRect.width),
                    chevronTapHeight: Math.round(chevronRect.height),
                    isChevronEasyToTap: chevronRect.width >= 44 && chevronRect.height >= 44
                });
            });

            // Test expanded state on first row at this width
            const firstRow = rows[0];
            const firstHeader = firstRow.querySelector('.list-row-header');
            const firstBody = firstRow.querySelector('.list-row-body');
            const wasOpen = firstRow.classList.contains('is-open');
            if (!wasOpen) firstHeader.click();

            const fullNameInBody = firstBody.querySelector('.list-row-detail-item:nth-child(1) .list-row-detail-value');
            const emailInBody = firstBody.querySelector('.list-row-detail-item:nth-child(2) .list-row-detail-value');
            const styleEmail = emailInBody ? window.getComputedStyle(emailInBody) : null;

            return {
                viewportWidth: ${w},
                bodyScrollWidth: document.body.scrollWidth,
                hasHorizontalScroll,
                rows: rowReports,
                expandedCheck: {
                    fullNameDisplayedInBody: fullNameInBody ? fullNameInBody.textContent.trim() : null,
                    emailOverflowWrap: styleEmail ? styleEmail.overflowWrap : null
                }
            };
        })()`);

        console.log(`Viewport ${w}px Summary:`, JSON.stringify(res.value, null, 2));
    }

    chrome.kill();
    console.log('\n--- All Viewport Tests Finished Successfully! ---');
}

runTest().catch(err => {
    console.error('Test run failed:', err);
    process.exit(1);
});
