const cron = require('node-cron');
const https = require('https');
const { getState, getLocationForDate, getRemindersForDate } = require('./state');

let whatsappClient = null;
let queryGroupId = null;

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

        console.log(`[SCHEDULER] Sending daily update: ${message}`);
        await whatsappClient.sendMessage(queryGroupId, message);
        console.log('[SCHEDULER] Daily update sent!');

    } catch (err) {
        console.error('[SCHEDULER] Error sending daily update:', err.message);
    }
}

function startScheduler(client, groupId, testCron = null) {
    whatsappClient = client;
    queryGroupId = groupId;

    // Default: 6:30 AM every day
    const cronExpression = testCron || '30 6 * * *';

    cron.schedule(cronExpression, () => {
        console.log('[SCHEDULER] Triggered daily update');
        sendDailyUpdate();
    });

    console.log(`[SCHEDULER] Scheduled daily updates at: ${cronExpression}`);
}

module.exports = { startScheduler, sendDailyUpdate };
