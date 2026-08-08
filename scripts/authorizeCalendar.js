const { google } = require('googleapis');
const http = require('http');
const url = require('url');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    console.error('Error: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in your .env file.');
    console.error('Get these from the Google Cloud Console (APIs & Services -> Credentials -> OAuth 2.0 Client IDs).');
    process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  'http://localhost:3001/oauth2callback'
);

const scopes = ['https://www.googleapis.com/auth/calendar.events'];

async function authenticate() {
  return new Promise((resolve, reject) => {
    const authorizeUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: scopes,
    });

    console.log(`\n=== SwiphtGreen Google Calendar OAuth2 Setup ===\n`);
    console.log(`Please open this URL in your browser and log in with swiphtgreen@gmail.com:\n\n${authorizeUrl}\n`);

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new url.URL(req.url, 'http://localhost:3001');
        if (reqUrl.pathname === '/oauth2callback') {
            const code = reqUrl.searchParams.get('code');
            if (code) {
                res.end('Authentication successful! You can close this tab and return to the terminal.');
                server.closeAllConnections();
                server.close();
                const { tokens } = await oauth2Client.getToken(code);
                console.log('\n--- SUCCESS ---');
                console.log('Your Refresh Token:\n' + tokens.refresh_token);
                console.log('\nPlease add the following line to your .env file:');
                console.log(`GOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}`);
                console.log('\n==============================================\n');
                resolve(tokens);
            }
        }
      } catch (e) {
        reject(e);
      }
    }).listen(3001, () => {
      console.log('Waiting for authorization (listening on http://localhost:3001/oauth2callback)...');
    });
  });
}

authenticate().catch(console.error);
