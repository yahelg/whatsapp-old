const fs = require('fs');
const path = require('path');

const LOG_FILE = path.join(__dirname, '..', 'important_messages.log');

function logImportant(message) {
    const timestamp = new Date().toISOString();
    const entry = `[${timestamp}] ${message.sender}: ${message.content}\n`;

    fs.appendFileSync(LOG_FILE, entry);
    console.log(`[LOGGED] ${message.content}`);
}

module.exports = { logImportant };
