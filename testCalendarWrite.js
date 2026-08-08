require('dotenv').config();
const { google } = require('googleapis');
const fs = require('fs');

async function main() {
    process.env.GOOGLE_CALENDAR_ID = 'swiphtgreen@gmail.com';
    const calendarId = process.env.GOOGLE_CALENDAR_ID;
    const keyPath = process.env.GCS_KEY_PATH;

    console.log('--- TESTING GOOGLE CALENDAR WRITE ACCESS ---');
    console.log('Calendar ID:', calendarId);
    console.log('GCS Key Path:', keyPath);

    if (!keyPath || !fs.existsSync(keyPath)) {
        console.error('Key file not found!');
        return;
    }

    try {
        const auth = new google.auth.GoogleAuth({
            keyFile: keyPath,
            scopes: ['https://www.googleapis.com/auth/calendar'],
        });
        const calendar = google.calendar({ version: 'v3', auth });

        // Tomorrow at 14:00 WAT (13:00 UTC)
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const startTime = new Date(Date.UTC(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 13, 0, 0));
        const endTime = new Date(startTime.getTime() + 60 * 60 * 1000); // 1 hour

        console.log(`Attempting to insert test event at ${startTime.toISOString()}...`);

        const response = await calendar.events.insert({
            calendarId,
            resource: {
                summary: 'SwiphtGreen Integration Connection Test',
                description: 'This is a test event generated to verify Google Calendar service account editor privileges.',
                start: { dateTime: startTime.toISOString(), timeZone: 'UTC' },
                end: { dateTime: endTime.toISOString(), timeZone: 'UTC' }
            }
        });

        console.log('\n✓ Success! Google Calendar accepted the write command.');
        console.log('Event Link:', response.data.htmlLink);
        
        // Clean up: delete the test event
        console.log('Cleaning up test event...');
        await calendar.events.delete({
            calendarId,
            eventId: response.data.id
        });
        console.log('✓ Successfully cleaned up and deleted test event.');

    } catch (err) {
        console.error('\n✗ Write failed! Google Calendar API returned an error:');
        console.error('Error Message:', err.message);
        if (err.errors) {
            console.error('Errors Array:', JSON.stringify(err.errors, null, 2));
        }
        console.log('\nDIAGNOSIS ACTION ITEMS:');
        console.log('1. Verify you shared the calendar "swiphtgreen@gmail.com" with:');
        console.log('   sheets-reader@project-6e14a5dd-d7a0-4c70-abf.iam.gserviceaccount.com');
        console.log('2. Verify the permissions are set to "Make changes to events" (Editor), NOT "See only free/busy".');
    }
}

main();