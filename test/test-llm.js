/**
 * LLM integration tests for processor.js
 *
 * These tests call the real Anthropic API to verify the model correctly
 * extracts dates and schedule changes from Hebrew WhatsApp messages.
 *
 * Reference date: 2026-02-17 (Tuesday) — chosen so tomorrow is 2026-02-18 (Wednesday).
 * Run with: node --test test/test-llm.js
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { processMessage } = require('../src/processor');

// Fixed reference date for all tests: Tuesday 2026-02-17
const REF_DATE = new Date('2026-02-17T10:00:00Z');
const TODAY = '2026-02-17';
const TOMORROW = '2026-02-18';

// Give the API some time between calls to avoid rate limits
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Ensure a clean state before tests
const STATE_FILE = path.join(__dirname, '..', 'state.json');
let stateBackup;
before(() => {
    stateBackup = fs.existsSync(STATE_FILE) ? fs.readFileSync(STATE_FILE, 'utf8') : null;
    fs.writeFileSync(STATE_FILE, JSON.stringify({
        lastUpdated: null,
        defaultSchedule: {
            sunday: 'emek', monday: 'mivneh', tuesday: 'emek',
            wednesday: 'emek', thursday: 'mivneh', friday: 'emek', saturday: 'emek'
        },
        exceptions: [],
        reminders: [],
        lastMessage: null
    }, null, 2));
});

after(() => {
    if (stateBackup) fs.writeFileSync(STATE_FILE, stateBackup);
    else if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
});

describe('processor LLM — date extraction', () => {

    it('"מחר ניפגש במבנה" → tomorrow schedule change', async () => {
        // The original bug: "tomorrow" was stored as today's date
        const { result } = await processMessage(
            'בשל האובך והרוחות מחר, ניפגש במבנה 🏫',
            'Teacher',
            REF_DATE
        );
        assert.ok(result.hasScheduleChange, 'should detect schedule change');
        assert.strictEqual(result.scheduleChanges.length, 1);
        assert.strictEqual(result.scheduleChanges[0].date, TOMORROW,
            `Expected date ${TOMORROW} but got ${result.scheduleChanges[0].date}`);
        assert.strictEqual(result.scheduleChanges[0].location, 'mivneh');
        await delay(500);
    });

    it('"ציוד להיום" → today reminder', async () => {
        // The second bug: "today" was stored as tomorrow's date
        const { result } = await processMessage(
            'ציוד להיום:\n- בקבוק מים\n- ארוחת בוקר\n- קלמר',
            'Teacher',
            REF_DATE
        );
        assert.ok(result.hasReminder, 'should detect reminder');
        assert.strictEqual(result.reminders.length, 1);
        assert.strictEqual(result.reminders[0].date, TODAY,
            `Expected date ${TODAY} but got ${result.reminders[0].date}`);
        await delay(500);
    });

    it('"היום בעמק" → today schedule (no change since Tuesday default is emek)', async () => {
        const { result } = await processMessage(
            'בוקר טוב. היום בעמק 🫎',
            'Teacher',
            REF_DATE
        );
        // Either no change (correct default) or change to emek for today — either is acceptable
        // What must NOT happen: a change for tomorrow or any other date
        if (result.hasScheduleChange) {
            for (const change of result.scheduleChanges) {
                assert.strictEqual(change.date, TODAY,
                    `Schedule change date should be today (${TODAY}), got ${change.date}`);
            }
        }
        await delay(500);
    });

    it('"מחר יוצאים להצגה" → tomorrow reminder', async () => {
        const { result } = await processMessage(
            'תזכורת 📝\nמחר יוצאים להצגה.\nאין צורך בציוד לימודי.',
            'Teacher',
            REF_DATE
        );
        assert.ok(result.hasReminder, 'should detect reminder');
        assert.strictEqual(result.reminders.length, 1);
        assert.strictEqual(result.reminders[0].date, TOMORROW,
            `Expected date ${TOMORROW} but got ${result.reminders[0].date}`);
        await delay(500);
    });

    it('question "היכן היום?" → not a schedule change', async () => {
        const { result } = await processMessage(
            'היכן היום? מישהו יודע?',
            'Parent',
            REF_DATE
        );
        assert.ok(!result.hasScheduleChange, 'question should not be treated as schedule change');
        assert.ok(!result.hasReminder, 'question should not be treated as reminder');
        await delay(500);
    });

    it('greeting message → not relevant', async () => {
        const { result } = await processMessage(
            'בוקר טוב לכולם! 🌞',
            'Parent',
            REF_DATE
        );
        assert.strictEqual(result.relevant, false, 'greeting should not be relevant');
        await delay(500);
    });

    it('explicit location change "מחר במבנה" → tomorrow + mivneh', async () => {
        const { result } = await processMessage(
            'הורים יקרים, מחר ניפגש במבנה בגלל מזג אוויר',
            'Teacher',
            REF_DATE
        );
        assert.ok(result.hasScheduleChange, 'should detect schedule change');
        const change = result.scheduleChanges[0];
        assert.strictEqual(change.date, TOMORROW,
            `Expected ${TOMORROW}, got ${change.date}`);
        assert.strictEqual(change.location, 'mivneh');
        await delay(500);
    });

});
