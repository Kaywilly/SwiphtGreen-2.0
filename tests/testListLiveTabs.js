require('dotenv').config();
const fs = require('fs');
const { google } = require('googleapis');

async function listTabs() {
    const keyPath = process.env.GCS_KEY_PATH;
    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    console.log('GCS_KEY_PATH:', keyPath);
    console.log('GOOGLE_SPREADSHEET_ID:', spreadsheetId);

    const auth = new google.auth.GoogleAuth({
        keyFile: keyPath,
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });

    const sheets = google.sheets({ version: 'v4', auth });
    
    try {
        const response = await sheets.spreadsheets.get({
            spreadsheetId: spreadsheetId
        });
        
        const sheetList = response.data.sheets.map(s => s.properties.title);
        console.log('\n--- Live Google Spreadsheet Tabs ---');
        sheetList.forEach((title, idx) => {
            console.log(`${idx + 1}. ${title}`);
        });
        console.log('-------------------------------------\n');
    } catch (err) {
        console.error('Error fetching sheets:', err);
    }
}

listTabs();