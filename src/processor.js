const OpenAI = require('openai');
const { addException, addReminder, removeReminder, getState } = require('./state');

const client = new OpenAI();

function toLocalDateStr(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function buildSystemPrompt(referenceDate = new Date(), source = null) {
    const todayDate = new Date(referenceDate);
    const today = toLocalDateStr(todayDate);
    const dayName = todayDate.toLocaleDateString('en-US', { weekday: 'long' });

    const tomorrowDate = new Date(todayDate);
    tomorrowDate.setDate(todayDate.getDate() + 1);
    const tomorrow = toLocalDateStr(tomorrowDate);
    const tomorrowDayName = tomorrowDate.toLocaleDateString('en-US', { weekday: 'long' });

    const state = getState();

    // Filter reminders to this group only (avoid cross-group date contamination)
    const sourceReminders = state.reminders.filter(r => !source || !r.source || r.source === source);
    // Tag reminders that were extracted without conversation context
    const remindersForPrompt = sourceReminders.map(r =>
        r.hadContext === false
            ? { ...r, SUSPECT: 'date may be wrong — was extracted without conversation history, please re-evaluate using the history below' }
            : r
    );

    return `You are a SILENT LISTENER analyzing messages from a parents' WhatsApp group about kids' school logistics in Israel.

IMPORTANT: These messages are NOT directed at you. You are passively monitoring a group chat between parents. Messages like "where are we today?" or "?" are parents asking OTHER PARENTS, not you. Do NOT interpret questions as commands to you.

YOUR ONLY JOB: Extract FACTUAL schedule changes or reminders when a parent ANNOUNCES something (e.g., "Tomorrow we're at Mivneh" or "Don't forget to bring hats").

DEFAULT SCHEDULE:
- Monday, Thursday & Friday: Mivneh (מבנה)
- Sunday, Tuesday, Wednesday: Emek (עמק)
- Saturday: No school

TODAY: ${today} (${dayName})
TOMORROW: ${tomorrow} (${tomorrowDayName})

CURRENT EXCEPTIONS: ${JSON.stringify(state.exceptions)}
CURRENT REMINDERS: ${JSON.stringify(remindersForPrompt)}

ONLY extract changes when a parent CLEARLY STATES a change or reminder. Do NOT:
- Interpret questions as schedule changes
- Make assumptions from unclear messages
- Change anything if the message is just chat/greetings/questions

For long messages (more than 1-2 sentences), extract only the key actionable information and write a brief summary in the reminder text — do not copy the full message. Do NOT use the words "today" or "tomorrow" in the reminder text — the date field already captures when it applies.

CRITICAL DATE RULES — apply these exactly when setting the "date" field:
1. "היום" / "today" / something happening now → "${today}"
2. "מחר" / "למחר" / "tomorrow" / next day → "${tomorrow}"
3. NEVER output ${today} as the date when the message uses "מחר" or "tomorrow".

REVISION CHECK: After analyzing the current message, also review whether the conversation history reveals that any CURRENT REMINDER or EXCEPTION listed above has the wrong date or incorrect details (e.g., a later message clarified the actual date or location). If a correction is needed, include the corrected entry normally in your response AND list the incorrect entry in "removeReminders" so it can be cleaned up.

Respond ONLY with valid JSON:
{
  "hasScheduleChange": true/false,
  "scheduleChanges": [{"date": "YYYY-MM-DD", "location": "mivneh" or "emek", "reason": "brief summary"}],
  "hasReminder": true/false,
  "reminders": [{"date": "YYYY-MM-DD", "text": "what to remember"}],
  "removeReminders": [{"date": "YYYY-MM-DD", "text": "exact text of reminder to remove"}],
  "relevant": true/false
}

Set relevant=false for: questions, greetings, thank you messages, unclear messages, images/media descriptions.`;
}

function formatHistoryBlock(entries, label) {
    const lines = entries.map(m => {
        const d = new Date(m.timestamp);
        const date = toLocalDateStr(d);
        const time = d.toTimeString().substring(0, 5);
        return `[${date} ${time}] ${m.sender}: ${m.text}`;
    });
    return `${label}:\n${lines.join('\n')}`;
}

async function processMessage(text, senderName, referenceDate = new Date(), source = null, messageHistory = []) {
    try {
        const hasContext = messageHistory.length > 0;

        // Build system prompt, appending history context if available
        let systemPrompt = buildSystemPrompt(referenceDate, source);

        if (messageHistory.length > 0) {
            const todayStr = toLocalDateStr(new Date());
            const olderMessages = messageHistory.filter(m => toLocalDateStr(new Date(m.timestamp)) < todayStr);
            const todayMessages = messageHistory.filter(m => toLocalDateStr(new Date(m.timestamp)) >= todayStr);

            if (olderMessages.length > 0) {
                systemPrompt += '\n\n' + formatHistoryBlock(olderMessages, 'RECENT GROUP CONVERSATION HISTORY (older messages, for context only — do NOT re-extract as new reminders)');
            }
            if (todayMessages.length > 0) {
                systemPrompt += '\n\n' + formatHistoryBlock(todayMessages, "TODAY'S GROUP CONVERSATION SO FAR (for context only — do NOT re-extract as new reminders)");
            }
        }

        console.log(`[CTX] History for ${source}: ${messageHistory.length} messages`);

        const response = await client.chat.completions.create({
            model: 'gpt-4o',
            max_tokens: 512,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `Message from ${senderName}:\n${text}` }
            ]
        });

        const raw = response.choices[0].message.content.trim();
        console.log(`[API] Response: ${raw}`);

        // Extract the JSON object, ignoring any surrounding markdown or prose
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error(`No JSON object found in response: ${raw}`);
        const result = JSON.parse(jsonMatch[0]);
        let updated = false;

        if (result.hasScheduleChange && result.scheduleChanges) {
            for (const change of result.scheduleChanges) {
                const { changed } = addException(change.date, change.location, change.reason, text);
                if (changed) {
                    console.log(`[STATE] Schedule: ${change.date} -> ${change.location}`);
                    updated = true;
                }
            }
        }

        if (result.hasReminder && result.reminders) {
            for (const reminder of result.reminders) {
                const { changed } = addReminder(reminder.date, reminder.text, text, source, hasContext);
                if (changed) {
                    console.log(`[STATE] Reminder: ${reminder.date} - ${reminder.text}`);
                    updated = true;
                }
            }
        }

        if (result.removeReminders && result.removeReminders.length > 0) {
            for (const r of result.removeReminders) {
                const removed = removeReminder(r.date, r.text);
                if (removed) {
                    console.log(`[STATE] Removed outdated reminder: ${r.date} - ${r.text}`);
                    updated = true;
                }
            }
        }

        return { updated, result };

    } catch (err) {
        console.error('[API Error]', err.message);
        return { updated: false, error: err.message };
    }
}

module.exports = { processMessage, buildSystemPrompt };
