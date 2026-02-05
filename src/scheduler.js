const cron = require('node-cron');
const { getLocationForDate, getRemindersForDate } = require('./state');
const { getTodayWeather } = require('./weather');

let whatsappClient = null;
let queryGroupId = null;
let lastScheduledMessage = null;

function getLastScheduledMessage() {
    return lastScheduledMessage;
}

function buildDailyMessage(locationInfo, weather, reminders) {
    let message = `Good morning! Today: ${locationInfo.location.charAt(0).toUpperCase() + locationInfo.location.slice(1)}`;

    if (locationInfo.isException) {
        message += ` (changed from default)`;
    }

    message += `\nWeather in Jerusalem: ${weather}`;

    if (reminders.length > 0) {
        message += `\nReminders: ${reminders.map(r => r.text).join(', ')}`;
    }

    return message;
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
        const weather = await getTodayWeather();

        const message = buildDailyMessage(locationInfo, weather, reminders);

        console.log(`[SCHEDULER] Sending: ${message}`);
        lastScheduledMessage = message;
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

    // 6:30 AM Israel time
    const cronExpression = testCron || '30 6 * * *';

    cron.schedule(cronExpression, () => {
        console.log('[SCHEDULER] Triggered daily update at', new Date().toLocaleString());
        sendDailyUpdate();
    }, { timezone: 'Asia/Jerusalem' });

    console.log(`[SCHEDULER] Daily updates scheduled at: ${cronExpression} (Israel time)`);
}

module.exports = { startScheduler, sendDailyUpdate, getLastScheduledMessage, buildDailyMessage };
