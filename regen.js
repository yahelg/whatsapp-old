#!/usr/bin/env node
// Regenerate and print today's daily message without sending it.
// Usage: node regen.js
require('dotenv').config();

const { getLocationForDate, getRemindersForDate } = require('./src/state');
const { buildDailyMessage } = require('./src/scheduler');
const { getTodayWeather } = require('./src/weather');

async function main() {
    const today = new Date();
    const label = today.toLocaleDateString('en-US', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
    console.log(`\nGenerating daily message for: ${label}\n`);

    const locationInfo = getLocationForDate(today);
    const reminders = getRemindersForDate(today);
    const weather = await getTodayWeather();

    const message = buildDailyMessage(locationInfo, weather, reminders);

    console.log('=== DAILY MESSAGE ===');
    console.log(message);
    console.log('====================\n');
}

main().catch(console.error);
