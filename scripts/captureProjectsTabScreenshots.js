const { spawn } = require('child_process');
const express = require('express');
const path = require('path');
const fs = require('fs');

const SCREENSHOTS_DIR = path.resolve(__dirname, '../screenshots');
if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const cdpPort = 9228;

async function captureScreenshots() {
    console.log('=== Capturing Projects Tab Screenshots at 414px and 1440px ===');

    // 1. Setup mock express server serving public assets and mock admin APIs
    const app = express();
    app.use(express.json());

    // Mock auth endpoint
    app.get('/api/auth/me', (req, res) => {
        res.json({
            user: {
                id: 'admin_1',
                email: 'admin@swiphtgreen.com',
                firstName: 'Olakunle',
                role: 'ADMIN'
            }
        });
    });

    // Mock admin configs
    app.get('/api/admin/configs', (req, res) => {
        res.json({ configs: [] });
    });

    // Mock customer configs
    app.get('/api/configs/mine', (req, res) => {
        res.json({ configs: [] });
    });

    // Mock admin projects with a PENDING (automatic) project
    app.get('/api/admin/projects', (req, res) => {
        res.json({
            success: true,
            projects: [
                {
                    id: 'proj_auto_101',
                    customerName: 'Amina Lawal',
                    customerEmail: 'amina.lawal@example.com',
                    customerPhone: '+2348012345678',
                    configName: '5KVA Basic Setup (8 Panels, 1x 5kWh Battery)',
                    configId: 'cfg_8829',
                    status: 'PENDING',
                    plannedStartAt: '2026-12-24T08:00:00.000Z',
                    pendingReason: 'Not started by the planned date and time (automatic)',
                    autoPendingAt: '2026-12-24T09:00:00.000Z',
                    statusHistory: [
                        { status: 'SCHEDULED', by: 'admin@swiphtgreen.com', timestamp: '2026-12-20T10:00:00.000Z' },
                        { status: 'PENDING', by: 'system', note: 'Not started by the planned date and time (automatic)', timestamp: '2026-12-24T09:00:00.000Z' }
                    ]
                },
                {
                    id: 'proj_sched_102',
                    customerName: 'Emeka Okafor',
                    customerEmail: 'emeka@example.com',
                    customerPhone: '+2348098765432',
                    configName: '10KVA Executive (16 Panels, 2x 15kWh Battery)',
                    configId: 'cfg_9941',
                    status: 'SCHEDULED',
                    plannedStartAt: '2026-12-30T09:00:00.000Z',
                    pendingReason: null,
                    autoPendingAt: null
                }
            ]
        });
    });

    // Serve public directory
    app.use(express.static(path.resolve(__dirname, '../public')));

    const server = await new Promise(resolve => {
        const s = app.listen(3045, () => resolve(s));
    });
    console.log('✓ Mock test server listening on http://127.0.0.1:3045');

    // 2. Launch Chrome Headless
    const chrome = spawn(chromePath, [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900'
    ]);

    let wsUrl = null;
    for (let i = 0; i < 30; i++) {
        await new Promise(r => setTimeout(r, 200));
        try {
            const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
            const data = await res.json();
            wsUrl = data.webSocketDebuggerUrl;
            break;
        } catch (e) {}
    }

    if (!wsUrl) {
        chrome.kill();
        server.close();
        throw new Error('Could not connect to Chrome CDP.');
    }
    console.log('✓ Chrome headless CDP connected');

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

    const sendCdp = (method, params = {}) => new Promise((resolve, reject) => {
        const id = msgId++;
        callbacks.set(id, (res, err) => err ? reject(err) : resolve(res));
        ws.send(JSON.stringify({ id, method, params }));
    });

    await new Promise(r => ws.onopen = r);

    // Create target page
    const { targetId } = await sendCdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await sendCdp('Target.attachToTarget', { targetId, flatten: true });

    const sendPage = (method, params = {}) => new Promise((resolve, reject) => {
        const id = msgId++;
        callbacks.set(id, (res, err) => err ? reject(err) : resolve(res));
        ws.send(JSON.stringify({ id, sessionId, method, params }));
    });

    await sendPage('Page.enable');
    await sendPage('DOM.enable');

    const viewports = [
        { width: 1440, height: 900, name: '1440px' },
        { width: 414, height: 896, name: '414px' }
    ];

    for (const vp of viewports) {
        console.log(`\nCapturing for ${vp.name}...`);

        await sendPage('Emulation.setDeviceMetricsOverride', {
            width: vp.width,
            height: vp.height,
            deviceScaleFactor: 1,
            mobile: vp.width < 768
        });

        await sendPage('Page.navigate', { url: 'http://127.0.0.1:3045/configure.html' });

        // Wait for page load and auth
        await new Promise(r => setTimeout(r, 1500));

        // Click on Admin Tab Projects
        await sendPage('Runtime.evaluate', {
            expression: `
                (function() {
                    const tab = document.getElementById('admin-tab-projects');
                    if (tab) {
                        tab.click();
                        return true;
                    }
                    return false;
                })()
            `
        });

        // Wait for projects list to load and render
        await new Promise(r => setTimeout(r, 1000));

        // Scroll to admin projects view
        await sendPage('Runtime.evaluate', {
            expression: `
                (function() {
                    const el = document.getElementById('admin-projects-view');
                    if (el) {
                        el.scrollIntoView({ behavior: 'instant', block: 'start' });
                    }
                })()
            `
        });

        await new Promise(r => setTimeout(r, 500));

        // Take screenshot
        const screenshotResult = await sendPage('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: false
        });

        const outPath = path.resolve(SCREENSHOTS_DIR, `projects-tab-${vp.name}.png`);
        fs.writeFileSync(outPath, Buffer.from(screenshotResult.data, 'base64'));
        console.log(`✓ Screenshot saved: ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
    }

    // Cleanup
    chrome.kill();
    server.close();
    console.log('\n✓ All screenshots captured successfully.');
}

captureScreenshots().catch(err => {
    console.error('Screenshot capture failed:', err);
    process.exit(1);
});
