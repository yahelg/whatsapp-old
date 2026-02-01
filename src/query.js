const Anthropic = require('@anthropic-ai/sdk');
const { getState, getConversationHistory, addToHistory } = require('./state');

const client = new Anthropic();

function buildSystemPrompt() {
    const today = new Date();
    const state = getState();

    // Build week schedule with current info
    const weekSchedule = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        const dateStr = d.toISOString().split('T')[0];
        const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });

        // Check for exception
        const exception = state.exceptions.find(e => e.date === dateStr);
        const defaultDay = d.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
        const defaultLoc = state.defaultSchedule[defaultDay] || 'emek';
        const location = exception ? exception.location : defaultLoc;

        // Check for reminders
        const reminders = state.reminders.filter(r => r.date === dateStr);

        weekSchedule.push({
            date: dateStr,
            dayEn: dayName,
            location,
            isException: !!exception,
            exceptionReason: exception?.reason,
            reminders: reminders.map(r => r.text)
        });
    }

    return `CRITICAL: You MUST respond in English only. Never respond in Hebrew or any other language.

You are a helpful assistant for a kids' carpool group. You answer questions about the schedule.

TODAY: ${today.toISOString().split('T')[0]} (${today.toLocaleDateString('en-US', { weekday: 'long' })})

SCHEDULE FOR THE NEXT 7 DAYS:
${weekSchedule.map(d => {
    let line = `${d.date} (${d.dayEn}): ${d.location.toUpperCase()}`;
    if (d.isException) line += ` [Changed]`;
    if (d.reminders.length > 0) line += ` [Reminders: ${d.reminders.join(', ')}]`;
    return line;
}).join('\n')}

DEFAULT SCHEDULE (when no exceptions):
- Monday & Thursday: Mivneh (building)
- Other days: Emek (valley)

INSTRUCTIONS:
- Respond in English only. Do NOT apologize or mention that you're responding in English - just answer naturally.
- Keep responses very short and direct
- Only mention reminders if there ARE reminders for that day. If no reminders, don't mention reminders at all.
- For "where today/tomorrow" just say the location (e.g. "Emek" or "Mivneh today")
- You can have a casual conversation too
- If asked to remember something, confirm briefly`;
}

async function handleQuery(chatId, text, senderName) {
    // Get conversation history - but filter to only keep English responses
    const history = getConversationHistory(chatId, 4);

    // Build messages array with history
    const messages = history.map(h => ({
        role: h.role,
        content: h.content
    }));

    // Add current message
    messages.push({
        role: 'user',
        content: text
    });

    try {
        const response = await client.messages.create({
            model: 'claude-3-haiku-20240307',
            max_tokens: 300,
            system: buildSystemPrompt(),
            messages
        });

        const answer = response.content[0].text.trim();

        // Save to history
        addToHistory(chatId, 'user', text);
        addToHistory(chatId, 'assistant', answer);

        return answer;

    } catch (err) {
        console.error('[Query Error]', err.message);
        throw err;
    }
}

module.exports = { handleQuery };
