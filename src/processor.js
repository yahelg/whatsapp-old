const Anthropic = require('@anthropic-ai/sdk');
const { addException, addReminder, getState } = require('./state');

const client = new Anthropic();

function buildSystemPrompt() {
    const today = new Date().toISOString().split('T')[0];
    const state = getState();

    return `You analyze WhatsApp messages about kids' carpool/school locations in Israel.

DEFAULT SCHEDULE:
- Monday & Thursday: Mivneh (building)
- All other days: Emek (valley)

CURRENT STATE:
- Exceptions: ${JSON.stringify(state.exceptions)}
- Reminders: ${JSON.stringify(state.reminders)}

TODAY: ${today}

TASK: Analyze each Hebrew/English message and extract:
1. Schedule changes (location changes for specific days)
2. Reminders (things to bring, early arrival, important notes)

Respond ONLY with valid JSON:
{
  "hasScheduleChange": true/false,
  "scheduleChanges": [{"date": "YYYY-MM-DD", "location": "mivneh" or "emek", "reason": "brief summary"}],
  "hasReminder": true/false,
  "reminders": [{"date": "YYYY-MM-DD", "text": "what to remember"}],
  "relevant": true/false
}

Set relevant=false for unrelated messages (greetings, general chat).
For reminders without specific date, use the next relevant schedule day.`;
}

async function processMessage(text, senderName) {
    try {
        const response = await client.messages.create({
            model: 'claude-3-haiku-20240307',
            max_tokens: 512,
            system: buildSystemPrompt(),
            messages: [{
                role: 'user',
                content: `Message from ${senderName}:\n${text}`
            }]
        });

        const content = response.content[0].text.trim();
        console.log(`[API] Response: ${content}`);

        const result = JSON.parse(content);
        let updated = false;

        if (result.hasScheduleChange && result.scheduleChanges) {
            for (const change of result.scheduleChanges) {
                addException(change.date, change.location, change.reason);
                console.log(`[STATE] Schedule: ${change.date} -> ${change.location}`);
                updated = true;
            }
        }

        if (result.hasReminder && result.reminders) {
            for (const reminder of result.reminders) {
                addReminder(reminder.date, reminder.text);
                console.log(`[STATE] Reminder: ${reminder.date} - ${reminder.text}`);
                updated = true;
            }
        }

        return { updated, result };

    } catch (err) {
        console.error('[API Error]', err.message);
        return { updated: false, error: err.message };
    }
}

module.exports = { processMessage };
