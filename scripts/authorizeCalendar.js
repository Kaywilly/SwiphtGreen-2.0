const { google } = require('googleapis');
const http = require('http');
const url = require('url');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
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

const scopes = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events'
];

async function authenticate() {
  return new Promise((resolve, reject) => {
    const authorizeUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: scopes,
    });

    console.log(`\n=== SwiphtGreen Google Calendar OAuth2 Setup ===\n`);
    console.log(`Please log in with your administrative Google Account (swiphtgreen@gmail.com).\n`);
    console.log(`Authorization URL:\n${authorizeUrl}\n`);

    // Attempt to open browser automatically
    const startCmd = process.platform === 'win32' ? `start "" "${authorizeUrl}"` : (process.platform === 'darwin' ? `open "${authorizeUrl}"` : `xdg-open "${authorizeUrl}"`);
    exec(startCmd, (err) => {
        if (!err) {
            console.log('Opened authorization page in your default browser automatically.');
        } else {
            console.log('Please copy and paste the URL above into your browser.');
        }
    });

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new url.URL(req.url, 'http://localhost:3001');
        if (reqUrl.pathname === '/oauth2callback') {
            const code = reqUrl.searchParams.get('code');
            if (code) {
                res.writeHead(200, { 'Content-Type': 'text/html' });
                res.end(`
                    <html>
                    <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
                        <h2 style="color: #049f82;">Authentication Successful!</h2>
                        <p>Google Calendar has been authorized for SwiphtGreen. You can close this window now.</p>
                    </body>
                    </html>
                `);
                server.closeAllConnections();
                server.close();
                const { tokens } = await oauth2Client.getToken(code);
                console.log('\n--- SUCCESS ---');
                console.log('Your New Refresh Token:\n' + tokens.refresh_token);

                // Automatically update .env file
                const envPath = path.resolve(__dirname, '../.env');
                if (fs.existsSync(envPath) && tokens.refresh_token) {
                    let envContent = fs.readFileSync(envPath, 'utf8');
                    if (envContent.includes('GOOGLE_CALENDAR_REFRESH_TOKEN=')) {
                        envContent = envContent.replace(/GOOGLE_CALENDAR_REFRESH_TOKEN=.*/, `GOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}`);
                    } else {
                        envContent += `\nGOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}\n`;
                    }
                    fs.writeFileSync(envPath, envContent, 'utf8');
                    console.log('\n[PASS] Successfully updated GOOGLE_CALENDAR_REFRESH_TOKEN in your .env file!');
                } else if (tokens.refresh_token) {
                    console.log('\nPlease add the following line to your .env file:');
                    console.log(`GOOGLE_CALENDAR_REFRESH_TOKEN=${tokens.refresh_token}`);
                }

                console.log('\n==============================================\n');
                resolve(tokens);
            }
        }
      } catch (e) {
        reject(e);
      }
    }).listen(3001, () => {
      console.log('Waiting for authorization callback (listening on http://localhost:3001/oauth2callback)...');
    });
  });
}

authenticate().catch(console.error);
