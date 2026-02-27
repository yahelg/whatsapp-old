const fs = require('fs');
const path = require('path');

function toLocalDateStr(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

const STATE_FILE = path.join(__dirname, '..', 'state.json');
const HISTORY_FILE = path.join(__dirname, '..', 'conversation_history.json');
const GROUP_HISTORY_FILE = path.join(__dirname, '..', 'group_history.json');

const DEFAULT_STATE = {
    lastUpdated: null,
    defaultSchedule: {
        sunday: 'emek',
        monday: 'mivneh',
        tuesday: 'emek',
        wednesday: 'emek',
        thursday: 'mivneh',
        friday: 'mivneh',
        saturday: 'emek'
    },
    exceptions: [],
    reminders: [],
    lastMessage: null
};

function loadState() {
    try {
        if (fs.existsSync(STATE_FILE)) {
            const data = fs.readFileSync(STATE_FILE, 'utf8');
            const state = JSON.parse(data);
            // Ensure reminders array exists
            if (!state.reminders) state.reminders = [];
            return state;
        }
    } catch (err) {
        console.error('Error loading state:', err.message);
    }
    return { ...DEFAULT_STATE };
}

function saveState(state) {
    state.lastUpdated = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function addException(date, location, reason, originalMessage = null) {
    const state = loadState();

    // Check if this exact exception already exists (prevent duplicates)
    const existing = state.exceptions.find(e => e.date === date);
    if (existing && existing.location === location) {
        console.log(`[STATE] Exception already exists: ${date} -> ${location}`);
        return { state, changed: false };
    }

    state.exceptions = state.exceptions.filter(e => e.date !== date);
    state.exceptions.push({ date, location, reason, originalMessage, addedAt: new Date().toISOString() });

    // Keep only future/recent exceptions (compare date strings to avoid timezone issues)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffStr = toLocalDateStr(cutoff);
    state.exceptions = state.exceptions.filter(e => e.date >= cutoffStr);

    state.lastMessage = reason;
    saveState(state);
    return { state, changed: true };
}

function addReminder(date, text, originalMessage = null, source = null, hadContext = true) {
    const state = loadState();

    // Check for duplicate (same date and text)
    const exists = state.reminders.some(r => r.date === date && r.text === text);
    if (exists) {
        console.log(`[STATE] Reminder already exists: ${date} - ${text}`);
        return { state, changed: false };
    }

    state.reminders.push({ date, text, source, originalMessage, hadContext, addedAt: new Date().toISOString() });

    // Keep only future/recent reminders (compare date strings to avoid timezone issues)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);
    const cutoffStr = toLocalDateStr(cutoff);
    state.reminders = state.reminders.filter(r => r.date >= cutoffStr);

    saveState(state);
    return { state, changed: true };
}

function removeReminder(date, text) {
    const state = loadState();
    const before = state.reminders.length;
    state.reminders = state.reminders.filter(r => !(r.date === date && r.text === text));
    if (state.reminders.length < before) {
        saveState(state);
        return true;
    }
    return false;
}

function getRemindersForDate(date) {
    const state = loadState();
    const dateStr = toLocalDateStr(date);
    return state.reminders.filter(r => r.date === dateStr);
}

function getLocationForDate(date) {
    const state = loadState();
    const dateStr = toLocalDateStr(date);

    const dayName = date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();

    // No school on Saturday (Shabbat)
    if (dayName === 'saturday') {
        return { location: 'no school', isException: false };
    }

    const defaultLocation = state.defaultSchedule[dayName] || 'emek';

    const exception = state.exceptions.find(e => e.date === dateStr);
    if (exception && exception.location !== defaultLocation) {
        return { location: exception.location, isException: true, reason: exception.reason };
    }

    return { location: exception?.location || defaultLocation, isException: false };
}

function getState() {
    return loadState();
}

// Conversation history management
function loadHistory() {
    try {
        if (fs.existsSync(HISTORY_FILE)) {
            return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
        }
    } catch (err) {
        console.error('Error loading history:', err.message);
    }
    return {};
}

function saveHistory(history) {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
}

function getConversationHistory(chatId, limit = 10) {
    const history = loadHistory();
    return (history[chatId] || []).slice(-limit);
}

function addToHistory(chatId, role, content) {
    const history = loadHistory();
    if (!history[chatId]) history[chatId] = [];

    history[chatId].push({ role, content, timestamp: new Date().toISOString() });

    // Keep last 20 messages per chat
    if (history[chatId].length > 20) {
        history[chatId] = history[chatId].slice(-20);
    }

    saveHistory(history);
}

// Per-group raw message history (for LLM context)
function loadGroupHistory() {
    try {
        if (fs.existsSync(GROUP_HISTORY_FILE)) {
            return JSON.parse(fs.readFileSync(GROUP_HISTORY_FILE, 'utf8'));
        }
    } catch (err) {
        console.error('Error loading group history:', err.message);
    }
    return {};
}

function saveGroupHistory(history) {
    fs.writeFileSync(GROUP_HISTORY_FILE, JSON.stringify(history, null, 2));
}

function addGroupMessage(source, { timestamp, sender, text }) {
    const history = loadGroupHistory();
    if (!history[source]) history[source] = [];

    history[source].push({ timestamp, sender, text });

    // Prune entries older than 14 days
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 14);
    history[source] = history[source].filter(m => new Date(m.timestamp) >= cutoff);

    // Cap at 300 messages per group
    if (history[source].length > 300) {
        history[source] = history[source].slice(-300);
    }

    saveGroupHistory(history);
}

function getGroupHistory(source, days = 14) {
    const history = loadGroupHistory();
    const entries = history[source] || [];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    return entries.filter(m => new Date(m.timestamp) >= cutoff);
}

// Initialize state file if it doesn't exist
if (!fs.existsSync(STATE_FILE)) {
    saveState(DEFAULT_STATE);
}

module.exports = {
    loadState, saveState, addException, addReminder, removeReminder,
    getRemindersForDate, getLocationForDate, getState,
    getConversationHistory, addToHistory,
    addGroupMessage, getGroupHistory
};
