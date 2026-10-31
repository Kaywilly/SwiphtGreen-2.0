const { spawn } = require('child_process');

async function runTest() {
    console.log('--- Starting Multi-Viewport Visual Test for Client Configurations List-Row ---');

    const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    const chrome = spawn(chromePath, [
        '--headless=new',
        '--remote-debugging-port=9225',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1200,800'
    ]);

    let wsUrl = null;
    for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 300));
        try {
            const res = await fetch('http://127.0.0.1:9225/json/version');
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

    // Diverse dataset with real config + every single status + long email + long name
    const testConfigs = [
        {
            configId: 'cfg_a21829c97936d737',
            customerName: 'Olakunle Williams',
            customerEmail: 'olakunle.dbt@gmail.com',
            customerPhone: '+2348012345678',
            status: 'SURVEY_REQUESTED',
            createdAt: '2026-10-28T12:32:56.740Z',
            pricing: { totalCapExNgn: 3066928 },
            specs: { panelCount: 8, panelWattage: 530, inverterCount: 1, inverterModel: '5KVA', battery5kwhCount: 0, battery15kwhCount: 1 },
            notes: 'Looking for rooftop installation before December.',
            surveyorNotes: 'Feasible roof area verified via satellite.'
        },
        {
            configId: 'cfg_b82914101918a123',
            customerName: '', // Test email fallback in Line 1
            customerEmail: 'corporate.director.investments.africa@energy-transition-group-nigeria.com',
            customerPhone: '+2348098765432',
            status: 'SAVED',
            createdAt: '2026-10-27T09:15:00.000Z',
            pricing: { totalCapExNgn: 5622000 },
            specs: { panelCount: 10, panelWattage: 530, inverterCount: 1, inverterModel: '6KVA', battery5kwhCount: 2, battery15kwhCount: 0 },
            notes: 'Commercial branch office.'
        },
        {
            configId: 'cfg_c73910284716b456',
            customerName: 'Engr. Dr. Chukwuemeka Bartholomew Alexander-Okafor',
            customerEmail: 'c.alexander@university.edu.ng',
            customerPhone: '+2348022223333',
            status: 'PENDING_APPROVAL',
            createdAt: '2026-10-26T14:45:20.000Z',
            pricing: { totalCapExNgn: 12500000 },
            specs: { panelCount: 24, panelWattage: 590, inverterCount: 2, inverterModel: '12KVA', battery5kwhCount: 0, battery15kwhCount: 3 },
            notes: 'High capacity hospital backup.',
            surveyAppointment: { status: 'PENDING', dateTimeWAT: '2026-10-30T10:00:00.000Z' }
        },
        {
            configId: 'cfg_d64910284716c789',
            customerName: 'Alex Attere',
            customerEmail: 'alex.attere@gmail.com',
            customerPhone: '+2348033334444',
            status: 'INVOICED',
            createdAt: '2026-10-25T11:20:00.000Z',
            pricing: { totalCapExNgn: 4685000 },
            specs: { panelCount: 8, panelWattage: 530, inverterCount: 1, inverterModel: '5KVA', battery5kwhCount: 1, battery15kwhCount: 0 },
            notes: 'Invoice generated and dispatched.'
        },
        {
            configId: 'cfg_e55910284716d012',
            customerName: 'Tobiloba Oladejo',
            customerEmail: 'keziayoma@gmail.com',
            customerPhone: '+2348044445555',
            status: 'RECEIPT_ISSUED',
            createdAt: '2026-10-24T16:10:00.000Z',
            pricing: { totalCapExNgn: 5800000 },
            specs: { panelCount: 12, panelWattage: 530, inverterCount: 1, inverterModel: '6KVA', battery5kwhCount: 2, battery15kwhCount: 0 },
            receiptDetails: { notes: 'Paid in full via Bank Transfer.' }
        },
        {
            configId: 'cfg_f44910284716e345',
            customerName: 'Amina Bello',
            customerEmail: 'amina.bello@kuda.com',
            customerPhone: '+2348055556666',
            status: 'CONFIRMED',
            createdAt: '2026-10-23T08:05:00.000Z',
            pricing: { totalCapExNgn: 3850000 },
            specs: { panelCount: 6, panelWattage: 530, inverterCount: 1, inverterModel: '5KVA', battery5kwhCount: 1, battery15kwhCount: 0 }
        },
        {
            configId: 'cfg_g33910284716f678',
            customerName: 'Ibrahim Danjuma',
            customerEmail: 'i.danjuma@gmail.com',
            customerPhone: '+2348066667777',
            status: 'DENIED',
            createdAt: '2026-10-22T12:00:00.000Z',
            pricing: { totalCapExNgn: 2900000 },
            specs: { panelCount: 4, panelWattage: 530, inverterCount: 1, inverterModel: '5KVA', battery5kwhCount: 1, battery15kwhCount: 0 }
        },
        {
            configId: 'cfg_h22910284716g901',
            customerName: 'Ngozi Okonjo',
            customerEmail: 'ngozi@sample.org',
            customerPhone: '+2348077778888',
            status: 'AWAITING_PARTS', // Unknown status fallback
            createdAt: '2026-10-21T15:30:00.000Z',
            pricing: { totalCapExNgn: 6200000 },
            specs: { panelCount: 10, panelWattage: 530, inverterCount: 1, inverterModel: '6KVA', battery5kwhCount: 2, battery15kwhCount: 0 }
        }
    ];

    // Render into page
    await evaluate(`
        document.getElementById('admin-configs-view').style.display = 'block';
        document.getElementById('admin-section').style.display = 'block';

        if (typeof window.renderAdminConfigsList === 'function') {
            window.renderAdminConfigsList(${JSON.stringify(testConfigs)});
        }
    `);

    await new Promise(r => setTimeout(r, 400));

    // Test across viewports
    const viewports = [414, 390, 375, 320];

    for (const w of viewports) {
        console.log('\n========================================');
        console.log('TESTING VIEWPORT: ' + w + 'px');
        console.log('========================================');
        await setDeviceMetrics(w, 844);
        await new Promise(r => setTimeout(r, 250));

        const res = await evaluate(`(() => {
            const rows = document.querySelectorAll('#admin-configs-list .list-row');
            const rowReports = [];

            const hasHorizontalScroll = document.body.scrollWidth > ${w};

            rows.forEach((r, idx) => {
                const header = r.querySelector('.list-row-header');
                const line1 = r.querySelector('.list-row-line1');
                const clientEl = r.querySelector('.list-row-client');
                const dateEl = r.querySelector('.list-row-date');
                const line2 = r.querySelector('.list-row-line2');
                const amtEl = r.querySelector('.list-row-amount');
                const statusEl = r.querySelector('.status');
                const chevronWrap = r.querySelector('.list-row-chevron-wrapper');

                const rRect = r.getBoundingClientRect();
                const hRect = header.getBoundingClientRect();
                const chevronRect = chevronWrap.getBoundingClientRect();
                const clientRect = clientEl.getBoundingClientRect();
                const line2Rect = line2.getBoundingClientRect();

                const styleStatus = window.getComputedStyle(statusEl);
                const styleAmt = window.getComputedStyle(amtEl);
                const styleLine2 = window.getComputedStyle(line2);

                const isClientTruncated = clientEl.scrollWidth > clientEl.clientWidth;
                const isLine2Wrapped = line2.scrollHeight > (line2Rect.height + 4);

                rowReports.push({
                    index: idx,
                    collapsedHeight: Math.round(rRect.height),
                    clientText: clientEl.textContent.trim(),
                    isClientTruncated,
                    dateText: dateEl ? dateEl.textContent.trim() : '',
                    amountText: amtEl.textContent.replace(/\\s+/g, ' ').trim(),
                    statusText: statusEl.textContent.trim(),
                    statusClass: statusEl.className,
                    statusWhiteWrap: styleStatus.whiteSpace,
                    line2IsWrapped: isLine2Wrapped,
                    chevronWidth: Math.round(chevronRect.width),
                    chevronHeight: Math.round(chevronRect.height),
                    isChevronTapAreaOk: chevronRect.width >= 44 && chevronRect.height >= 44
                });
            });

            // Test expanded state on Row 0 and Row 2
            const r0 = rows[0];
            const r2 = rows[2];
            const h0 = r0.querySelector('.list-row-header');
            const h2 = r2.querySelector('.list-row-header');

            if (!r0.classList.contains('is-open')) h0.click();
            if (!r2.classList.contains('is-open')) h2.click();

            const b0 = r0.querySelector('.list-row-body');
            const b2 = r2.querySelector('.list-row-body');

            const idLabel = b0.querySelector('.list-row-details .list-row-detail-item:nth-child(1) .list-row-detail-label');
            const idVal = b0.querySelector('.list-row-details .list-row-detail-item:nth-child(1) .list-row-detail-value');
            const emailVal = b0.querySelector('.list-row-details .list-row-detail-item:nth-child(2) .list-row-detail-value');
            const notesInset = b0.querySelector('.audit-notes-inset');
            const notesTextarea = b0.querySelector('.audit-notes-form textarea');
            const notesBtn = b0.querySelector('.btn-save-surveyor-note');
            const actions = b0.querySelector('.list-row-actions');
            const actionBtns = b0.querySelectorAll('.list-row-actions .btn');

            return {
                viewport: ${w},
                bodyScrollWidth: document.body.scrollWidth,
                hasHorizontalScroll,
                rows: rowReports,
                expandedDetails: {
                    bothRowsOpen: r0.classList.contains('is-open') && r2.classList.contains('is-open'),
                    idLabelFontSize: idLabel ? window.getComputedStyle(idLabel).fontSize : null,
                    idLabelFontWeight: idLabel ? window.getComputedStyle(idLabel).fontWeight : null,
                    idValFontSize: idVal ? window.getComputedStyle(idVal).fontSize : null,
                    idValText: idVal ? idVal.textContent.trim() : null,
                    emailValWrap: emailVal ? window.getComputedStyle(emailVal).overflowWrap : null,
                    notesInsetPresent: !!notesInset,
                    notesTextareaRows: notesTextarea ? notesTextarea.getAttribute('rows') : null,
                    notesBtnHeight: notesBtn ? Math.round(notesBtn.getBoundingClientRect().height) : null,
                    actionsCount: actionBtns.length,
                    actionBtnMinHeight: actionBtns.length > 0 ? Math.round(actionBtns[0].getBoundingClientRect().height) : null
                }
            };
        })()`);

        console.log(`Viewport ${w}px Inspection Summary:`, JSON.stringify(res.value, null, 2));
    }

    // STATE RETENTION RE-RENDER TEST
    console.log('\n========================================');
    console.log('TESTING STATE RETENTION ACROSS RE-RENDER');
    console.log('========================================');
    const reRenderCheck = await evaluate(`(() => {
        // Re-render list with same configs
        window.renderAdminConfigsList(${JSON.stringify(testConfigs)});
        const rows = document.querySelectorAll('#admin-configs-list .list-row');
        return {
            row0StillOpen: rows[0].classList.contains('is-open'),
            row2StillOpen: rows[2].classList.contains('is-open'),
            row1StillClosed: !rows[1].classList.contains('is-open'),
            stateRetentionSuccess: rows[0].classList.contains('is-open') && rows[2].classList.contains('is-open') && !rows[1].classList.contains('is-open')
        };
    })()`);
    console.log('State Retention Result:', JSON.stringify(reRenderCheck.value, null, 2));

    chrome.kill();
    console.log('\n--- Client Configurations List-Row Tests Completed! ---');
}

runTest().catch(err => {
    console.error('Test run failed:', err);
    process.exit(1);
});
