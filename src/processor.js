const Anthropic = require('@anthropic-ai/sdk');
const { addException, addReminder, getState } = require('./state');

const client = new Anthropic();

function buildSystemPrompt(referenceDate = new Date()) {
    const todayDate = new Date(referenceDate);
    const today = todayDate.toISOString().split('T')[0];
    const dayName = todayDate.toLocaleDateString('en-US', { weekday: 'long' });

    const tomorrowDate = new Date(todayDate);
    tomorrowDate.setDate(todayDate.getDate() + 1);
    const tomorrow = tomorrowDate.toISOString().split('T')[0];
    const tomorrowDayName = tomorrowDate.toLocaleDateString('en-US', { weekday: 'long' });

    const state = getState();

    return `You are a SILENT LISTENER analyzing messages from a parents' WhatsApp group about kids' school logistics in Israel.

IMPORTANT: These messages are NOT directed at you. You are passively monitoring a group chat between parents. Messages like "where are we today?" or "?" are parents asking OTHER PARENTS, not you. Do NOT interpret questions as commands to you.

YOUR ONLY JOB: Extract FACTUAL schedule changes or reminders when a parent ANNOUNCES something (e.g., "Tomorrow we're at Mivneh" or "Don't forget to bring hats").

DEFAULT SCHEDULE:
- Monday & Thursday: Mivneh (מבנה)
- Sunday, Tuesday, Wednesday, Friday: Emek (עמק)
- Saturday: No school

TODAY: ${today} (${dayName})
TOMORROW: ${tomorrow} (${tomorrowDayName})

CURRENT EXCEPTIONS: ${JSON.stringify(state.exceptions)}
CURRENT REMINDERS: ${JSON.stringify(state.reminders)}

ONLY extract changes when a parent CLEARLY STATES a change or reminder. Do NOT:
- Interpret questions as schedule changes
- Make assumptions from unclear messages
- Change anything if the message is just chat/greetings/questions

For long messages (more than 1-2 sentences), extract only the key actionable information and write a brief summary in the reminder text — do not copy the full message. Do NOT use the words "today" or "tomorrow" in the reminder text — the date field already captures when it applies.

CRITICAL DATE RULES — apply these exactly when setting the "date" field:
1. "היום" / "today" / something happening now → "${today}"
2. "מחר" / "למחר" / "tomorrow" / next day → "${tomorrow}"
3. NEVER output ${today} as the date when the message uses "מחר" or "tomorrow".

Respond ONLY with valid JSON:
{
  "hasScheduleChange": true/false,
  "scheduleChanges": [{"date": "YYYY-MM-DD", "location": "mivneh" or "emek", "reason": "brief summary"}],
  "hasReminder": true/false,
  "reminders": [{"date": "YYYY-MM-DD", "text": "what to remember"}],
  "relevant": true/false
}

Set relevant=false for: questions, greetings, thank you messages, unclear messages, images/media descriptions.`;
}

async function processMessage(text, senderName, referenceDate = new Date(), source = null) {
    try {
        const response = await client.messages.create({
            model: 'claude-sonnet-4-6',
            max_tokens: 512,
            system: buildSystemPrompt(referenceDate),
            messages: [{
                role: 'user',
                content: `Message from ${senderName}:\n${text}`
            }]
        });

        const raw = response.content[0].text.trim();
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
                const { changed } = addReminder(reminder.date, reminder.text, text, source);
                if (changed) {
                    console.log(`[STATE] Reminder: ${reminder.date} - ${reminder.text}`);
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
