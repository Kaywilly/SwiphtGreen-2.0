const { createSurveyEvent } = require('../services/calendarService');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

async function testOAuth2Calendar() {
    console.log('--- Testing Google Calendar OAuth2 Creation ---');
    try {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setUTCHours(10, 0, 0, 0); // 10:00 AM UTC (11:00 AM WAT)

        console.log(`Attempting to create survey event at ${tomorrow.toISOString()}...`);
        
        const result = await createSurveyEvent('olakunlewilliams@gmail.com', tomorrow.toISOString());
        
        console.log('--- SUCCESS ---');
        console.log('Event created:', result.htmlLink || result);
        if (result.invitesSent) {
            console.log('Invites sent successfully to attendees!');
        } else {
            console.log('No invites were sent (simulated mode).');
        }
        process.exit(0);
    } catch (err) {
        console.error('--- FAILURE ---');
        console.error(err.message);
        process.exit(1);
    }
}

testOAuth2Calendar();
