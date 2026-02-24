const cron = require('node-cron');
const { getLocationForDate, getRemindersForDate } = require('./state');
const { getTodayWeather, fetchWeatherData } = require('./weather');

let whatsappClient = null;
let queryGroupId = null;
let lastScheduledMessage = null;

function getLastScheduledMessage() {
    return lastScheduledMessage;
}

function buildUpdateNotification(result) {
    const lines = [];

    if (result.hasScheduleChange && result.scheduleChanges) {
        for (const change of result.scheduleChanges) {
            const d = new Date(change.date + 'T12:00:00Z');
            const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
            const loc = change.location.charAt(0).toUpperCase() + change.location.slice(1);
            lines.push(`Schedule update: ${label} → ${loc}`);
        }
    }

    if (result.hasReminder && result.reminders) {
        for (const reminder of result.reminders) {
            const d = new Date(reminder.date + 'T12:00:00Z');
            const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
            const sourceTag = reminder.source ? ` [${reminder.source}]` : '';
            lines.push(`Reminder for ${label}:${sourceTag} ${reminder.text}`);
        }
    }

    return lines.join('\n');
}

function buildDailyMessage(locationInfo, weather, reminders) {
    let message = `Good morning! Today: ${locationInfo.location.charAt(0).toUpperCase() + locationInfo.location.slice(1)}`;

    if (locationInfo.isException) {
        message += ` (changed from default)`;
    }

    message += `\nWeather in Jerusalem: ${weather}`;

    if (reminders.length > 0) {
        message += `\nReminders: ${reminders.map(r => r.source ? `[${r.source}] ${r.text}` : r.text).join(' | ')}`;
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

    // 6:30 AM Israel time, every day
    const cronExpression = testCron || '30 6 * * *';

    cron.schedule(cronExpression, () => {
        console.log('[SCHEDULER] Triggered daily update at', new Date().toLocaleString());
        sendDailyUpdate();
    }, { timezone: 'Asia/Jerusalem' });

    // Refresh weather cache every hour
    cron.schedule('0 * * * *', () => {
        fetchWeatherData().then(() => console.log('[SCHEDULER] Weather cache refreshed'));
    }, { timezone: 'Asia/Jerusalem' });

    // Pre-fetch weather on startup
    fetchWeatherData().then(data => {
        console.log(`[SCHEDULER] Weather pre-fetch: ${data ? 'OK' : 'FAILED'}`);
    });

    console.log(`[SCHEDULER] Daily updates scheduled at: ${cronExpression} (Israel time)`);
}

module.exports = { startScheduler, sendDailyUpdate, getLastScheduledMessage, buildDailyMessage, buildUpdateNotification };
