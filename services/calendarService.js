const { google } = require('googleapis');
const fs = require('fs');
const crypto = require('crypto');

let calendarClient = null;
let lastRefreshToken = null;

function getCalendarClient() {
    if (process.env.CALENDAR_MOCK === 'true') {
        return null;
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_CALENDAR_REFRESH_TOKEN;

    if (calendarClient && lastRefreshToken === refreshToken) return calendarClient;

    if (clientId && clientSecret && refreshToken) {
        try {
            console.log('[CalendarService] Initializing Google Calendar client using user OAuth2 credentials...');
            const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
            oauth2Client.setCredentials({ refresh_token: refreshToken });
            calendarClient = google.calendar({ version: 'v3', auth: oauth2Client });
            lastRefreshToken = refreshToken;
            return calendarClient;
        } catch (err) {
            console.error('[CalendarService] Failed to initialize OAuth2 Calendar client:', err);
        }
    }

    console.warn('[CalendarService] OAuth2 credentials not found (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALENDAR_REFRESH_TOKEN). Calendar functions will operate in simulated mode.');
    return null;
}

/**
 * Gets list of 1-hour available slots for a given date.
 * Business hours: Monday to Saturday, 9:00 AM to 9:00 PM WAT.
 * WAT is UTC+1.
 * @param {string} dateStr - Date formatted as YYYY-MM-DD
 * @returns {Promise<Array<string>>} List of available slot start times in ISO format (UTC)
 */
async function getAvailableSlots(dateStr) {
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'swiphtgreen@gmail.com';
    const calendar = getCalendarClient();
    console.log(`[CalendarService] Listing slots from calendar: ${calendarId}`);

    // Parse date into local boundaries
    const [year, month, day] = dateStr.split('-').map(Number);
    // WAT Day starts at 9:00 AM (8:00 AM UTC) and ends at 9:00 PM (8:00 PM UTC)
    const startUtc = new Date(Date.UTC(year, month - 1, day, 8, 0, 0));
    const endUtc = new Date(Date.UTC(year, month - 1, day, 20, 0, 0));

    // Ensure it's not a Sunday (0 = Sunday)
    if (startUtc.getUTCDay() === 0) {
        return [];
    }

    // Generate possible 1-hour slots: 9am-10am WAT, 10am-11am WAT, ... 8pm-9pm WAT (12 slots)
    const slots = [];
    for (let hour = 8; hour < 20; hour++) {
        slots.push(new Date(Date.UTC(year, month - 1, day, hour, 0, 0)));
    }

    if (!calendar) {
        // Simulated Mode: Return all slots
        return slots.map(d => d.toISOString());
    }

    try {
        const response = await calendar.events.list({
            calendarId,
            timeMin: startUtc.toISOString(),
            timeMax: endUtc.toISOString(),
            singleEvents: true,
            orderBy: 'startTime',
        });

        const existingEvents = response.data.items || [];

        // Filter slots that overlap with existing events
        return slots.filter(slot => {
            const slotStart = slot.getTime();
            const slotEnd = slotStart + 60 * 60 * 1000; // 1 hour later

            const isBusy = existingEvents.some(event => {
                const eventStart = new Date(event.start.dateTime || event.start.date).getTime();
                const eventEnd = new Date(event.end.dateTime || event.end.date).getTime();
                // Overlap condition
                return (slotStart < eventEnd && slotEnd > eventStart);
            });

            return !isBusy;
        }).map(d => d.toISOString());
    } catch (error) {
        console.warn('[CalendarService] Error listing calendar events. Falling back to simulated slot list:', error);
        return slots.map(d => d.toISOString());
    }
}

/**
 * Creates a survey appointment event in Google Calendar.
 * @param {string} email - Customer email
 * @param {string} startIso - Start time in ISO format (UTC)
 * @returns {Promise<object>} Event details or mock details
 */
async function createSurveyEvent(email, startIso) {
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'swiphtgreen@gmail.com';
    const calendar = getCalendarClient();

    const startTime = new Date(startIso);
    const endTime = new Date(startTime.getTime() + 60 * 60 * 1000); // 1 hour duration
    const conferenceRequestId = `sg-meet-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;

    const eventDetails = {
        summary: `SwiphtGreen Virtual Solar Survey: ${email}`,
        description: `Virtual technical survey and negotiation session for SwiphtGreen Solar installation. Customer: ${email}`,
        start: {
            dateTime: startTime.toISOString(),
            timeZone: 'Africa/Lagos',
        },
        end: {
            dateTime: endTime.toISOString(),
            timeZone: 'Africa/Lagos',
        },
        attendees: [
            { email }
        ],
        conferenceData: {
            createRequest: {
                requestId: conferenceRequestId,
                conferenceSolutionKey: {
                    type: 'hangoutsMeet'
                }
            }
        },
        reminders: {
            useDefault: true
        }
    };

    if (!calendar) {
        console.log('[CalendarService] Simulated creating Google Calendar Event with Meet link:', eventDetails);
        return {
            id: 'mock-event-id',
            htmlLink: 'https://calendar.google.com',
            hangoutLink: 'https://meet.google.com/mock-meet-link',
            invitesSent: false
        };
    }

    const insertOptions = {
        calendarId,
        conferenceDataVersion: 1,
        resource: eventDetails,
        sendUpdates: 'all' // Unconditionally send updates to attendees using OAuth2
    };

    try {
        const response = await calendar.events.insert(insertOptions);
        const hangoutLink = response.data.hangoutLink ||
            (response.data.conferenceData && response.data.conferenceData.entryPoints ?
                response.data.conferenceData.entryPoints.find(e => e.entryPointType === 'video')?.uri : null) || null;

        return {
            ...response.data,
            hangoutLink,
            invitesSent: true
        };
    } catch (error) {
        console.error('[CalendarService] Failed to insert Google Calendar event:', error);
        if (error.response && error.response.data) {
            console.error('[CalendarService] Google API response body:', JSON.stringify(error.response.data, null, 2));
        }
        if (error.errors) {
            console.error('[CalendarService] Google API errors:', JSON.stringify(error.errors, null, 2));
        }
        console.error('[CalendarService] Calendar ID:', calendarId);
        console.error('[CalendarService] Event payload summary:', {
            summary: eventDetails.summary,
            start: eventDetails.start,
            end: eventDetails.end,
            attendees: eventDetails.attendees || []
        });
        
        const isAuthError = (
            (error.status === 401 || error.status === 403) ||
            (error.response && (error.response.status === 401 || error.response.status === 403)) ||
            (error.message && (error.message.includes('invalid_grant') || error.message.includes('token') || error.message.includes('auth') || error.message.includes('credentials')))
        );

        const isNetworkError = (
            error.code === 'ENOTFOUND' ||
            error.code === 'ETIMEDOUT' ||
            error.code === 'ECONNRESET' ||
            error.code === 'EAI_AGAIN' ||
            error.code === 'ECONNREFUSED' ||
            (error.message && (error.message.includes('ENOTFOUND') || error.message.includes('ETIMEDOUT') || error.message.includes('ECONNRESET') || error.message.includes('ECONNREFUSED')))
        );

        if (isNetworkError) {
            throw new Error('Could not reach Google Calendar — check network connectivity and try again.');
        }

        if (isAuthError) {
            throw new Error('Google Calendar OAuth2 credentials or refresh token invalid/expired — please re-run authorizeCalendar.js to reauthorize.');
        }
        
        throw new Error('Google Calendar scheduling failed');
    }
}

async function getCalendarEvent(eventId) {
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'swiphtgreen@gmail.com';
    const calendar = getCalendarClient();
    if (!calendar) {
        console.warn('[CalendarService] Operating in simulated mode — returning mock event details.');
        return {
            id: eventId,
            status: 'confirmed',
            hangoutLink: 'https://meet.google.com/mock-meet-link',
            attendees: [
                { email: 'mock-customer@example.com', responseStatus: 'accepted' }
            ]
        };
    }

    const response = await calendar.events.get({
        calendarId,
        eventId
    });

    return response.data;
}

async function deleteCalendarEvent(eventId) {
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'swiphtgreen@gmail.com';
    const calendar = getCalendarClient();
    if (!calendar) {
        console.warn('[CalendarService] Operating in simulated mode — calendar event deletion bypassed.');
        return;
    }

    try {
        await calendar.events.delete({
            calendarId,
            eventId
        });
        console.log(`[CalendarService] Successfully deleted Google Calendar event: ${eventId}`);
    } catch (error) {
        console.error(`[CalendarService] Failed to delete Google Calendar event: ${eventId}`, error);
        throw error;
    }
}

/**
 * Creates a project installation kickoff appointment event in Google Calendar.
 * @param {object} params
 * @param {string} params.email - Customer email
 * @param {string} params.customerName - Customer name
 * @param {string} params.configName - Configuration name
 * @param {string} params.startIso - Start time in ISO format (UTC)
 * @param {string} [params.customerPhone] - Customer phone
 * @returns {Promise<object|null>}
 */
async function createInstallationKickoffEvent({ email, customerName, configName, startIso, customerPhone }) {
    const calendarId = process.env.GOOGLE_CALENDAR_ID || 'swiphtgreen@gmail.com';
    const calendar = getCalendarClient();

    const startTime = new Date(startIso);
    const endTime = new Date(startTime.getTime() + 2 * 60 * 60 * 1000); // 2 hour duration

    const eventDetails = {
        summary: `SwiphtGreen Installation Kickoff: ${customerName || email}`,
        description: `Project installation commencement for ${configName || 'Solar System'}.\nCustomer: ${customerName || 'Customer'} (${email})\nPhone: ${customerPhone || 'N/A'}\nScheduled Start: ${startIso}`,
        start: {
            dateTime: startTime.toISOString(),
            timeZone: 'Africa/Lagos',
        },
        end: {
            dateTime: endTime.toISOString(),
            timeZone: 'Africa/Lagos',
        },
        attendees: [
            { email }
        ],
        reminders: {
            useDefault: true
        }
    };

    if (!calendar) {
        console.log('[CalendarService] Operating in simulated/mock mode. Simulated installation kickoff event:', eventDetails);
        return {
            id: `mock-install-${Date.now()}`,
            htmlLink: 'https://calendar.google.com',
            invitesSent: false
        };
    }

    try {
        const response = await calendar.events.insert({
            calendarId,
            resource: eventDetails,
            sendUpdates: 'all'
        });
        console.log(`[CalendarService] Successfully created installation kickoff event: ${response.data.id}`);
        return {
            ...response.data,
            invitesSent: true
        };
    } catch (error) {
        console.error('[CalendarService] Failed to create installation kickoff event:', error.message || error);
        return null;
    }
}

module.exports = {
    getAvailableSlots,
    createSurveyEvent,
    getCalendarEvent,
    deleteCalendarEvent,
    createInstallationKickoffEvent
};