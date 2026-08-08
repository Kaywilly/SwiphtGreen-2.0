require('dotenv').config();
const { google } = require('googleapis');

async function readHeaders() {
    const keyPath = process.env.GCS_KEY_PATH;
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    const auth = new google.auth.GoogleAuth({
        keyFile: keyPath,
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });

    const sheets = google.sheets({ version: 'v4', auth });
    
    const tabsToQuery = ['Registration', 'Investment_Portal', 'Investment_Brkdwn', 'Payout'];
    
    console.log('\n--- Live Spreadsheet Tab Headers ---');
    for (const tab of tabsToQuery) {
        try {
            const response = await sheets.spreadsheets.values.get({
                spreadsheetId,
                range: `${tab}!A1:Z5`, // Read first 5 rows to get headers and sample values
            });
            const rows = response.data.values;
            console.log(`\nTab: ${tab}`);
            if (rows && rows.length > 0) {
                console.log('Headers:', rows[0].join(', '));
                if (rows.length > 1) {
                    console.log('Sample Row 1:', rows[1].join(', '));
                } else {
                    console.log('No data rows.');
                }
            } else {
                console.log('Sheet is empty.');
            }
        } catch (err) {
            console.error(`Error reading ${tab}:`, err.message);
        }
    }
    console.log('\n------------------------------------\n');
}

readHeaders();