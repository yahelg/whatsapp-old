require('dotenv').config();

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');
const { processMessage } = require('./processor');
const { getState, addGroupMessage, getGroupHistory } = require('./state');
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

let monitorGroupSources = new Map(); // chatId → source label
let queryGroupId = null;
const recentBotReplies = new Set(); // Track bot's own messages to avoid loops

const monitorGroupName = process.env.WHATSAPP_GROUP_NAME || null;
const queryGroupName = process.env.WHATSAPP_QUERY_GROUP || null;
// Comma-separated list of additional groups to monitor (no response, just log)
const extraGroupNames = process.env.WHATSAPP_EXTRA_GROUPS
    ? process.env.WHATSAPP_EXTRA_GROUPS.split(',').map(s => s.trim()).filter(Boolean)
    : [];

function getSourceLabel(groupName) {
    if (!groupName || groupName === monitorGroupName) return 'Mabua';
    const n = groupName.toLowerCase();
    if (n.includes('פלג') || n.includes('peleg')) return 'Peleg';
    if (n.includes('shelanu') || n.includes('שלנו')) return 'Gan Shelanu';
    return groupName;
}

async function backfillGroupMessages(chat, groupName) {
    console.log(`[BACKFILL] Fetching recent messages from "${groupName}"...`);
    try {
        const source = getSourceLabel(groupName);
        const messages = await chat.fetchMessages({ limit: 500 });
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - 14);

        let stored = 0;
        let processed = 0;

        for (const message of messages) {
            if (message.hasMedia || message.type !== 'chat') continue;
            if (!message.body || !message.body.trim()) continue;

            const msgTime = new Date(message.timestamp * 1000);
            if (msgTime < cutoff) continue;

            let senderName = 'Unknown';
            try {
                const contact = await message.getContact();
                senderName = contact.pushname || contact.name || 'Unknown';
            } catch (err) {
                // silently skip — common for lid@ format
            }

            // Store ALL text messages from the last 14 days in group history (no LLM call)
            addGroupMessage(source, {
                timestamp: msgTime.toISOString(),
                sender: senderName,
                text: message.body
            });
            stored++;

            // Only LLM-process messages not already in monitor_log (existing behavior)
            const log = loadLog();
            const alreadyLogged = log.some(e =>
                e.text === message.body &&
                Math.abs(new Date(e.timestamp) - msgTime) < 60000
            );
            if (alreadyLogged) continue;

            console.log(`[BACKFILL] Processing: ${senderName}: ${message.body.substring(0, 80)}...`);
            const result = await processMessage(message.body, senderName, msgTime, source);
            processed++;

            appendLog({
                timestamp: msgTime.toISOString(),
                sender: senderName,
                group: groupName,
                text: message.body,
                analyzed: result.result || null,
                stateChanged: result.updated || false,
                backfilled: true
            });
        }
        console.log(`[BACKFILL] Done for "${groupName}": ${stored} messages stored in history, ${processed} newly processed`);
    } catch (err) {
        console.error(`[BACKFILL] Error for "${groupName}":`, err.message);
    }
}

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

    // Find primary monitor group (exact match only)
    if (monitorGroupName) {
        const searchName = monitorGroupName.trim().normalize('NFC');
        const group = groups.find(g => g.name.trim().normalize('NFC') === searchName);
        if (group) {
            monitorGroupSources.set(group.id._serialized, 'Mabua');
            console.log(`\nMonitor group: "${group.name}"`);
        } else {
            console.log(`\nWarning: Monitor group "${monitorGroupName}" not found (exact match required)`);
        }
    }

    // Find extra monitor groups and backfill recent messages
    for (const extraName of extraGroupNames) {
        const searchName = extraName.trim().normalize('NFC');
        const group = groups.find(g => g.name.trim().normalize('NFC') === searchName);
        if (group) {
            monitorGroupSources.set(group.id._serialized, getSourceLabel(group.name));
            console.log(`Extra monitor group: "${group.name}"`);
            await backfillGroupMessages(group, group.name);
        } else {
            console.log(`Warning: Extra monitor group "${extraName}" not found (exact match required)`);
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

    if (monitorGroupSources.size === 0 && !queryGroupId) {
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

    // Handle monitor groups - only analyze for updates, no response
    if (monitorGroupSources.has(chatId)) {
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

        const source = monitorGroupSources.get(chatId);
        const history = getGroupHistory(source);

        // Log message for debugging
        const logEntry = {
            timestamp: new Date().toISOString(),
            sender: senderName,
            text: message.body
        };

        const result = await processMessage(message.body, senderName, new Date(), source, history);

        // Add result to log entry
        logEntry.analyzed = result.result || null;
        logEntry.stateChanged = result.updated || false;
        appendLog(logEntry);

        // Store in group history after processing (so it's available as context for future messages)
        addGroupMessage(source, { timestamp: logEntry.timestamp, sender: senderName, text: message.body });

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
