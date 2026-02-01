const cron = require('node-cron');
const https = require('https');
const { getState, getLocationForDate, getRemindersForDate } = require('./state');

let whatsappClient = null;
let queryGroupId = null;
let lastScheduledMessage = null;  // Track scheduled messages to avoid replying to them

function getLastScheduledMessage() {
    return lastScheduledMessage;
}

function clearLastScheduledMessage() {
    lastScheduledMessage = null;
}

function fetchWeather() {
    return new Promise((resolve) => {
        https.get('https://wttr.in/Jerusalem?format=%t+%C', (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data.trim()));
        }).on('error', () => resolve('Weather unavailable'));
    });
}

async function sendDailyUpdate() {
    if (!whatsappClient || !queryGroupId) {
        console.log('[SCHEDULER] Client or group not ready');
        return;
    }

    try {
        const today = new Date();
        const locationInfo = getLocationForDate(today);
        const reminders = getRemindersForDate(today);
        const weather = await fetchWeather();

        // Build message
        let message = `Good morning! Today: ${locationInfo.location.charAt(0).toUpperCase() + locationInfo.location.slice(1)}`;

        if (locationInfo.isException) {
            message += ` (changed from default)`;
        }

        message += `\nWeather in Jerusalem: ${weather}`;

        if (reminders.length > 0) {
            message += `\nReminders: ${reminders.map(r => r.text).join(', ')}`;
        }

        console.log(`[SCHEDULER] Sending: ${message}`);
        lastScheduledMessage = message;  // Track so we don't reply to it
        await whatsappClient.sendMessage(queryGroupId, message);
        console.log('[SCHEDULER] Daily update sent!');

        // Clear after 30 seconds
        setTimeout(() => { lastScheduledMessage = null; }, 30000);

    } catch (err) {
        console.error('[SCHEDULER] Error:', err);
    }
}

function startScheduler(client, groupId, testCron = null) {
    whatsappClient = client;
    queryGroupId = groupId;

    // 6:30 AM Israel time = 4:30 AM UTC (winter, UTC+2)
    // Note: Israel switches to summer time (UTC+3) end of March
    const cronExpression = testCron || '30 4 * * *';

    cron.schedule(cronExpression, () => {
        console.log('[SCHEDULER] Triggered daily update at', new Date().toLocaleString());
        sendDailyUpdate();
    });

    console.log(`[SCHEDULER] Daily updates scheduled at: ${cronExpression} UTC (6:30 AM Israel)`);
}

module.exports = { startScheduler, sendDailyUpdate, getLastScheduledMessage };
