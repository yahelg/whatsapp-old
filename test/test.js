const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const STATE_FILE = path.join(__dirname, '..', 'state.json');
const HISTORY_FILE = path.join(__dirname, '..', 'conversation_history.json');

let stateBackup, historyBackup;

before(() => {
    stateBackup = fs.existsSync(STATE_FILE) ? fs.readFileSync(STATE_FILE, 'utf8') : null;
    historyBackup = fs.existsSync(HISTORY_FILE) ? fs.readFileSync(HISTORY_FILE, 'utf8') : null;
});

after(() => {
    if (stateBackup) fs.writeFileSync(STATE_FILE, stateBackup);
    else if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
    if (historyBackup) fs.writeFileSync(HISTORY_FILE, historyBackup);
    else if (fs.existsSync(HISTORY_FILE)) fs.unlinkSync(HISTORY_FILE);
});

function writeTestState(state) {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function writeTestHistory(history) {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
}

// --- state.js tests ---

describe('state.js', () => {
    const { getLocationForDate, addException, addReminder, getRemindersForDate, loadState } = require('../src/state');

    beforeEach(() => {
        writeTestState({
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
        });
    });

    describe('getLocationForDate', () => {
        it('returns default location for Monday (mivneh)', () => {
            const monday = new Date('2026-02-02T10:00:00Z'); // Monday
            const result = getLocationForDate(monday);
            assert.strictEqual(result.location, 'mivneh');
            assert.strictEqual(result.isException, false);
        });

        it('returns default location for Tuesday (emek)', () => {
            const tuesday = new Date('2026-02-03T10:00:00Z'); // Tuesday
            const result = getLocationForDate(tuesday);
            assert.strictEqual(result.location, 'emek');
            assert.strictEqual(result.isException, false);
        });

        it('returns default location for Thursday (mivneh)', () => {
            const thursday = new Date('2026-02-05T10:00:00Z'); // Thursday
            const result = getLocationForDate(thursday);
            assert.strictEqual(result.location, 'mivneh');
            assert.strictEqual(result.isException, false);
        });

        it('returns exception location when different from default', () => {
            writeTestState({
                lastUpdated: null,
                defaultSchedule: {
                    sunday: 'emek', monday: 'mivneh', tuesday: 'emek',
                    wednesday: 'emek', thursday: 'mivneh', friday: 'emek', saturday: 'emek'
                },
                exceptions: [{ date: '2026-02-03', location: 'mivneh', reason: 'Changed' }],
                reminders: [],
                lastMessage: null
            });

            const tuesday = new Date('2026-02-03T10:00:00Z');
            const result = getLocationForDate(tuesday);
            assert.strictEqual(result.location, 'mivneh');
            assert.strictEqual(result.isException, true);
            assert.strictEqual(result.reason, 'Changed');
        });

        it('does NOT mark as exception when exception matches default', () => {
            // Monday default is mivneh, exception also says mivneh
            writeTestState({
                lastUpdated: null,
                defaultSchedule: {
                    sunday: 'emek', monday: 'mivneh', tuesday: 'emek',
                    wednesday: 'emek', thursday: 'mivneh', friday: 'emek', saturday: 'emek'
                },
                exceptions: [{ date: '2026-02-02', location: 'mivneh', reason: 'Same as default' }],
                reminders: [],
                lastMessage: null
            });

            const monday = new Date('2026-02-02T10:00:00Z');
            const result = getLocationForDate(monday);
            assert.strictEqual(result.location, 'mivneh');
            assert.strictEqual(result.isException, false);
        });

        it('returns "no school" for Saturday (Shabbat)', () => {
            const saturday = new Date('2026-02-07T10:00:00Z'); // Saturday
            const result = getLocationForDate(saturday);
            assert.strictEqual(result.location, 'no school');
            assert.strictEqual(result.isException, false);
        });
    });

    describe('addException', () => {
        it('adds an exception and persists it', () => {
            addException('2026-02-10', 'mivneh', 'Special day');
            const state = loadState();
            const exc = state.exceptions.find(e => e.date === '2026-02-10');
            assert.ok(exc);
            assert.strictEqual(exc.location, 'mivneh');
        });

        it('replaces existing exception for same date', () => {
            addException('2026-02-10', 'mivneh', 'First');
            addException('2026-02-10', 'emek', 'Second');
            const state = loadState();
            const excs = state.exceptions.filter(e => e.date === '2026-02-10');
            assert.strictEqual(excs.length, 1);
            assert.strictEqual(excs[0].location, 'emek');
        });
    });

    describe('addReminder', () => {
        it('adds a reminder', () => {
            addReminder('2026-02-10', 'Bring apples');
            const reminders = getRemindersForDate(new Date('2026-02-10T10:00:00Z'));
            assert.strictEqual(reminders.length, 1);
            assert.strictEqual(reminders[0].text, 'Bring apples');
        });

        it('prevents duplicate reminders', () => {
            addReminder('2026-02-10', 'Bring apples');
            addReminder('2026-02-10', 'Bring apples');
            const reminders = getRemindersForDate(new Date('2026-02-10T10:00:00Z'));
            assert.strictEqual(reminders.length, 1);
        });

        it('allows different reminders for same date', () => {
            addReminder('2026-02-10', 'Bring apples');
            addReminder('2026-02-10', 'Wear white shirt');
            const reminders = getRemindersForDate(new Date('2026-02-10T10:00:00Z'));
            assert.strictEqual(reminders.length, 2);
        });
    });
});

// --- weather.js tests ---

describe('weather.js', () => {
    const { formatDayWeather } = require('../src/weather');

    // Open-Meteo format: daily object with arrays
    const makeDaily = (min, max, code, rain) => ({
        temperature_2m_min: [min],
        temperature_2m_max: [max],
        weather_code: [code],
        precipitation_probability_max: [rain]
    });

    it('formats day weather with temp range', () => {
        const daily = makeDaily(10, 21, 2, 10); // code 2 = Partly cloudy
        const result = formatDayWeather(daily, 0);
        assert.strictEqual(result, '10-21°C, Partly cloudy');
    });

    it('includes rain chance when above 30%', () => {
        const daily = makeDaily(8, 15, 61, 75); // code 61 = Light rain
        const result = formatDayWeather(daily, 0);
        assert.strictEqual(result, '8-15°C, Light rain (75% rain)');
    });

    it('does not include rain chance when 30% or below', () => {
        const daily = makeDaily(12, 22, 0, 20); // code 0 = Clear
        const result = formatDayWeather(daily, 0);
        assert.strictEqual(result, '12-22°C, Clear');
    });
});

// --- scheduler.js tests ---

describe('scheduler.js', () => {
    const { buildDailyMessage, buildUpdateNotification } = require('../src/scheduler');

    it('builds basic message with location and weather', () => {
        const msg = buildDailyMessage(
            { location: 'emek', isException: false },
            '10-21°C, Partly cloudy',
            []
        );
        assert.ok(msg.includes('Emek'));
        assert.ok(msg.includes('10-21°C, Partly cloudy'));
        assert.ok(!msg.includes('changed from default'));
        assert.ok(!msg.includes('Reminders'));
    });

    it('shows "changed from default" for exceptions', () => {
        const msg = buildDailyMessage(
            { location: 'mivneh', isException: true, reason: 'Changed' },
            '10-21°C, Sunny',
            []
        );
        assert.ok(msg.includes('Mivneh'));
        assert.ok(msg.includes('changed from default'));
    });

    it('includes reminders when present', () => {
        const msg = buildDailyMessage(
            { location: 'emek', isException: false },
            '10-21°C, Clear',
            [{ text: 'Bring apples' }, { text: 'Wear white' }]
        );
        assert.ok(msg.includes('Bring apples'));
        assert.ok(msg.includes('Wear white'));
    });

    it('always includes weather line', () => {
        const msg = buildDailyMessage(
            { location: 'emek', isException: false },
            'Weather unavailable',
            []
        );
        assert.ok(msg.includes('Weather in Jerusalem: Weather unavailable'));
    });

    describe('buildUpdateNotification', () => {
        it('builds notification for schedule change', () => {
            const msg = buildUpdateNotification({
                hasScheduleChange: true,
                scheduleChanges: [{ date: '2026-02-06', location: 'emek', reason: 'Changed' }],
                hasReminder: false,
                reminders: []
            });
            assert.ok(msg.includes('Schedule update'));
            assert.ok(msg.includes('Emek'));
        });

        it('builds notification for new reminder', () => {
            const msg = buildUpdateNotification({
                hasScheduleChange: false,
                scheduleChanges: [],
                hasReminder: true,
                reminders: [{ date: '2026-02-06', text: 'Bring apples' }]
            });
            assert.ok(msg.includes('Reminder for'));
            assert.ok(msg.includes('Bring apples'));
        });

        it('combines schedule change and reminder', () => {
            const msg = buildUpdateNotification({
                hasScheduleChange: true,
                scheduleChanges: [{ date: '2026-02-06', location: 'emek', reason: 'Changed' }],
                hasReminder: true,
                reminders: [{ date: '2026-02-06', text: 'Bring apples' }]
            });
            assert.ok(msg.includes('Schedule update'));
            assert.ok(msg.includes('Reminder for'));
        });

        it('returns empty string when no changes', () => {
            const msg = buildUpdateNotification({
                hasScheduleChange: false,
                scheduleChanges: [],
                hasReminder: false,
                reminders: []
            });
            assert.strictEqual(msg, '');
        });
    });
});

// --- query.js tests ---

describe('query.js', () => {
    const { buildSystemPrompt } = require('../src/query');

    // Use a date that's always in the next 7 days for the test
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 1);
    const futureDateStr = futureDate.toISOString().split('T')[0];

    beforeEach(() => {
        writeTestState({
            lastUpdated: null,
            defaultSchedule: {
                sunday: 'emek', monday: 'mivneh', tuesday: 'emek',
                wednesday: 'emek', thursday: 'mivneh', friday: 'emek', saturday: 'emek'
            },
            exceptions: [{ date: futureDateStr, location: 'mivneh', reason: 'Changed' }],
            reminders: [{ date: futureDateStr, text: 'Bring fruits' }],
            lastMessage: null
        });
    });

    it('includes weather forecast when provided', () => {
        const prompt = buildSystemPrompt('2026-02-05 (Thu): 10-21°C, Sunny');
        assert.ok(prompt.includes('WEATHER FORECAST'));
        assert.ok(prompt.includes('10-21°C, Sunny'));
    });

    it('omits weather section when null', () => {
        const prompt = buildSystemPrompt(null);
        assert.ok(!prompt.includes('WEATHER FORECAST'));
    });

    it('includes short query instructions', () => {
        const prompt = buildSystemPrompt(null);
        assert.ok(prompt.includes('"?"'));
        assert.ok(prompt.includes('"today"'));
        assert.ok(prompt.includes('where are we today'));
    });

    it('includes schedule data', () => {
        const prompt = buildSystemPrompt(null);
        assert.ok(prompt.includes('SCHEDULE FOR THE NEXT 7 DAYS'));
        assert.ok(prompt.includes('MIVNEH'));
        assert.ok(prompt.includes('EMEK'));
    });

    it('includes reminders in schedule', () => {
        const prompt = buildSystemPrompt(null);
        assert.ok(prompt.includes('Bring fruits'));
    });
});

// --- conversation history tests ---

describe('conversation history', () => {
    const { getConversationHistory, addToHistory } = require('../src/state');

    beforeEach(() => {
        writeTestHistory({});
    });

    it('stores and retrieves conversation history', () => {
        addToHistory('test-chat', 'user', 'Where today?');
        addToHistory('test-chat', 'assistant', 'Emek today.');
        const history = getConversationHistory('test-chat', 4);
        assert.strictEqual(history.length, 2);
        assert.strictEqual(history[0].role, 'user');
        assert.strictEqual(history[1].role, 'assistant');
    });

    it('limits history retrieval', () => {
        for (let i = 0; i < 10; i++) {
            addToHistory('test-chat', 'user', `Message ${i}`);
        }
        const history = getConversationHistory('test-chat', 4);
        assert.strictEqual(history.length, 4);
    });

    it('separates history by chat ID', () => {
        addToHistory('chat-1', 'user', 'Hello from chat 1');
        addToHistory('chat-2', 'user', 'Hello from chat 2');
        const h1 = getConversationHistory('chat-1', 4);
        const h2 = getConversationHistory('chat-2', 4);
        assert.strictEqual(h1.length, 1);
        assert.strictEqual(h2.length, 1);
        assert.ok(h1[0].content.includes('chat 1'));
        assert.ok(h2[0].content.includes('chat 2'));
    });
});
