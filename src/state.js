const fs = require('fs');
const path = require('path');

const STATE_FILE = path.join(__dirname, '..', 'state.json');
const HISTORY_FILE = path.join(__dirname, '..', 'conversation_history.json');

const DEFAULT_STATE = {
    lastUpdated: null,
    defaultSchedule: {
        sunday: 'emek',
        monday: 'mivneh',
        tuesday: 'emek',
        wednesday: 'emek',
        thursday: 'mivneh',
        friday: 'emek',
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

function addException(date, location, reason) {
    const state = loadState();
    state.exceptions = state.exceptions.filter(e => e.date !== date);
    state.exceptions.push({ date, location, reason });

    // Keep only future/recent exceptions
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    state.exceptions = state.exceptions.filter(e => new Date(e.date) >= cutoff);

    state.lastMessage = reason;
    saveState(state);
    return state;
}

function addReminder(date, text) {
    const state = loadState();

    // Check for duplicate (same date and text)
    const exists = state.reminders.some(r => r.date === date && r.text === text);
    if (exists) {
        console.log(`[STATE] Reminder already exists: ${date} - ${text}`);
        return state;
    }

    state.reminders.push({ date, text, addedAt: new Date().toISOString() });

    // Keep only future/recent reminders
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);
    state.reminders = state.reminders.filter(r => new Date(r.date) >= cutoff);

    saveState(state);
    return state;
}

function getRemindersForDate(date) {
    const state = loadState();
    const dateStr = date.toISOString().split('T')[0];
    return state.reminders.filter(r => r.date === dateStr);
}

function getLocationForDate(date) {
    const state = loadState();
    const dateStr = date.toISOString().split('T')[0];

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

// Initialize state file if it doesn't exist
if (!fs.existsSync(STATE_FILE)) {
    saveState(DEFAULT_STATE);
}

module.exports = {
    loadState, saveState, addException, addReminder,
    getRemindersForDate, getLocationForDate, getState,
    getConversationHistory, addToHistory
};
