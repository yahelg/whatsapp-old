require('dotenv').config();

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');
const { processMessage } = require('./processor');
const { getState } = require('./state');
const { handleQuery } = require('./query');
const { startScheduler, getLastScheduledMessage, buildUpdateNotification } = require('./scheduler');

const LOG_FILE = path.join(__dirname, '..', 'monitor_log.json');

function loadLog() {
    try {
        if (fs.existsSync(LOG_FILE)) {
            return JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
        }
    } catch (err) {
        console.error('Error loading log:', err.message);
    }
    return [];
}

function appendLog(entry) {
    const log = loadLog();
    log.push(entry);
    // Keep last 500 messages
    if (log.length > 500) log.splice(0, log.length - 500);
    fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2));
}

// Check for API key
if (!process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY === 'your_api_key_here') {
    console.error('\nError: ANTHROPIC_API_KEY not set in .env file');
    console.error('Get your key from: https://console.anthropic.com\n');
    process.exit(1);
}

const client = new Client({
    authStrategy: new LocalAuth({
        dataPath: path.join(__dirname, '..', 'data')
    }),
    puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    }
});

let monitorGroupId = null;
let queryGroupId = null;
const recentBotReplies = new Set(); // Track bot's own messages to avoid loops

const monitorGroupName = process.env.WHATSAPP_GROUP_NAME || null;
const queryGroupName = process.env.WHATSAPP_QUERY_GROUP || null;

client.on('qr', (qr) => {
    console.log('\nScan this QR code with your phone:\n');
    qrcode.generate(qr, { small: true });
});

client.on('ready', async () => {
    console.log('\nWhatsApp client is ready!');

    // Show current state
    const state = getState();
    console.log('\nCurrent schedule state:');
    console.log('  Default: Mivneh on Mon/Thu, Emek other days');
    if (state.exceptions.length > 0) {
        console.log('  Exceptions:');
        state.exceptions.forEach(e => console.log(`    - ${e.date}: ${e.location} (${e.reason})`));
    }
    if (state.reminders && state.reminders.length > 0) {
        console.log('  Reminders:');
        state.reminders.forEach(r => console.log(`    - ${r.date}: ${r.text}`));
    }

    const chats = await client.getChats();
    const groups = chats.filter(c => c.isGroup);

    // Find monitor group (exact match only)
    if (monitorGroupName) {
        const searchName = monitorGroupName.trim().normalize('NFC');
        const group = groups.find(g => g.name.trim().normalize('NFC') === searchName);
        if (group) {
            monitorGroupId = group.id._serialized;
            console.log(`\nMonitor group: "${group.name}"`);
        } else {
            console.log(`\nWarning: Monitor group "${monitorGroupName}" not found (exact match required)`);
        }
    }

    // Find query group (exact match only)
    if (queryGroupName) {
        const searchName = queryGroupName.trim().normalize('NFC');
        console.log(`[DEBUG] Looking for query group: "${searchName}"`);

        const group = groups.find(g => g.name.trim().normalize('NFC') === searchName);

        if (group) {
            queryGroupId = group.id._serialized;
            console.log(`Query group: "${group.name}" (ID: ${queryGroupId})`);
        } else {
            console.log(`Warning: Query group "${queryGroupName}" not found (exact match required)`);
        }
    }

    if (!monitorGroupId && !queryGroupId) {
        console.log('\nNo groups configured. Available groups:');
        groups.forEach(c => console.log(`  - ${c.name}`));
        console.log('\nSet WHATSAPP_GROUP_NAME and/or WHATSAPP_QUERY_GROUP in .env');
        process.exit(1);
    }

    // Start daily scheduler if query group exists
    if (queryGroupId) {
        startScheduler(client, queryGroupId);
    }

    console.log('\nListening for messages...\n');
});

// Use message_create to catch ALL messages (including your own)
client.on('message_create', async (message) => {
    // For sent messages, use 'to' field; for received, use 'from'
    const chatId = message.fromMe ? message.to : message.from;

    // Handle query group - chat + process for updates
    if (chatId === queryGroupId) {
        // Skip bot's own replies to avoid infinite loop
        if (recentBotReplies.has(message.body)) {
            console.log(`[DEBUG] Skipping bot's own reply`);
            recentBotReplies.delete(message.body);
            return;
        }

        // Skip scheduled messages
        if (getLastScheduledMessage() && message.body === getLastScheduledMessage()) {
            console.log(`[DEBUG] Skipping scheduled message`);
            return;
        }

        // Get sender name - handle potential getContact() failure for lid@ format
        let senderName = 'Unknown';
        try {
            const contact = await message.getContact();
            senderName = contact.pushname || contact.name || 'Unknown';
        } catch (err) {
            console.log(`[DEBUG] getContact failed: ${err.message}`);
        }
        console.log(`[QUERY] ${senderName}: ${message.body}`);

        // First, check if this message contains schedule updates or reminders
        const processResult = await processMessage(message.body, senderName);
        if (processResult.updated) {
            console.log('[UPDATED] State changed from query group');
        }

        // Then respond to the user
        try {
            const answer = await handleQuery(chatId, message.body, senderName);
            console.log(`[REPLY] ${answer}`);
            recentBotReplies.add(answer); // Track this reply
            await client.sendMessage(chatId, answer);
            // Clean up after 10 seconds
            setTimeout(() => recentBotReplies.delete(answer), 10000);
        } catch (err) {
            console.error('[QUERY Error]', err.message);
            const errorMsg = 'Sorry, could not process that.';
            recentBotReplies.add(errorMsg);
            await client.sendMessage(chatId, errorMsg);
            setTimeout(() => recentBotReplies.delete(errorMsg), 10000);
        }
        return;
    }

    // Handle monitor group - only analyze for updates, no response
    if (chatId === monitorGroupId) {
        // Skip non-text messages (images, stickers, videos, etc.)
        if (message.hasMedia || message.type !== 'chat') {
            console.log(`[MSG] Skipping non-text message (type: ${message.type})`);
            return;
        }

        // Skip empty messages
        if (!message.body || message.body.trim() === '') {
            return;
        }

        // Get sender name - handle potential getContact() failure
        let senderName = 'Unknown';
        try {
            const contact = await message.getContact();
            senderName = contact.pushname || contact.name || 'Unknown';
        } catch (err) {
            console.log(`[DEBUG] getContact failed: ${err.message}`);
        }

        const msgText = message.body.substring(0, 100);
        console.log(`[MSG] ${senderName}: ${msgText}...`);

        // Log message for debugging
        const logEntry = {
            timestamp: new Date().toISOString(),
            sender: senderName,
            text: message.body
        };

        const result = await processMessage(message.body, senderName);

        // Add result to log entry
        logEntry.analyzed = result.result || null;
        logEntry.stateChanged = result.updated || false;
        appendLog(logEntry);

        if (result.updated && queryGroupId) {
            console.log('[UPDATED] Schedule/reminders changed! Notifying query group.');
            const notification = buildUpdateNotification(result.result);
            if (notification) {
                recentBotReplies.add(notification);
                await client.sendMessage(queryGroupId, notification);
                setTimeout(() => recentBotReplies.delete(notification), 10000);
            }
        }
        return;
    }
});

client.on('auth_failure', (msg) => {
    console.error('Authentication failed:', msg);
});

client.on('disconnected', (reason) => {
    console.log('Client disconnected:', reason);
});

console.log('Starting WhatsApp Kids Location Tracker...');
client.initialize();
