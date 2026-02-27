const OpenAI = require('openai');
const { getState, getConversationHistory, addToHistory, getLocationForDate } = require('./state');
const { getWeekForecast } = require('./weather');

const client = new OpenAI();

function toLocalDateStr(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function buildSystemPrompt(weatherForecast) {
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const tomorrowStr = toLocalDateStr(tomorrow);
    const tomorrowDayName = tomorrow.toLocaleDateString('en-US', { weekday: 'long' });
    const state = getState();

    // Build week schedule with current info
    const weekSchedule = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        const dateStr = toLocalDateStr(d);
        const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });

        // Use getLocationForDate which handles Saturday and exceptions correctly
        const locationInfo = getLocationForDate(d);

        // Check for reminders
        const reminders = state.reminders.filter(r => r.date === dateStr);

        weekSchedule.push({
            date: dateStr,
            dayEn: dayName,
            location: locationInfo.location,
            isException: locationInfo.isException,
            exceptionReason: locationInfo.reason,
            reminders: reminders.map(r => r.source ? `[${r.source}] ${r.text}` : r.text)
        });
    }

    let prompt = `CRITICAL: You MUST respond in English only. Never respond in Hebrew or any other language.

You are a helpful assistant for a kids' carpool group. You answer questions about the schedule.

TODAY: ${toLocalDateStr(today)} (${today.toLocaleDateString('en-US', { weekday: 'long' })})
TOMORROW: ${tomorrowStr} (${tomorrowDayName})

SCHEDULE FOR THE NEXT 7 DAYS:
${weekSchedule.map(d => {
    let line = `${d.date} (${d.dayEn}): ${d.location.toUpperCase()}`;
    if (d.isException) line += ` [Changed]`;
    if (d.reminders.length > 0) line += ` [Reminders: ${d.reminders.join(', ')}]`;
    return line;
}).join('\n')}

DEFAULT SCHEDULE (when no exceptions):
- Monday, Thursday & Friday: Mivneh (building)
- Sunday, Tuesday, Wednesday: Emek (valley)
- Saturday: No school (Shabbat)`;

    if (weatherForecast) {
        prompt += `\n\nWEATHER FORECAST (Jerusalem):\n${weatherForecast}`;
    }

    prompt += `\n\nINSTRUCTIONS:
- Respond in English only. Do NOT apologize or mention that you're responding in English - just answer naturally.
- Keep responses very short and direct
- Short messages like "?", "today", "what today", "nu", or any very brief/ambiguous query should be treated as "where are we today?" - respond with today's location and any reminders for today
- Only mention reminders if there ARE reminders for that day. If no reminders, don't mention reminders at all.
- For "where today/tomorrow" just say the location (e.g. "Emek" or "Mivneh today")
- If asked about weather, use the weather forecast above. If no forecast available, say you don't have weather info.
- You can have a casual conversation too
- If asked to remember something, confirm briefly`;

    return prompt;
}

async function handleQuery(chatId, text, senderName) {
    const history = getConversationHistory(chatId, 4);
    const weatherForecast = await getWeekForecast();

    const messages = history.map(h => ({
        role: h.role,
        content: h.content
    }));

    messages.push({
        role: 'user',
        content: text
    });

    try {
        const response = await client.chat.completions.create({
            model: 'gpt-4o',
            max_tokens: 300,
            messages: [
                { role: 'system', content: buildSystemPrompt(weatherForecast) },
                ...messages
            ]
        });

        const answer = response.choices[0].message.content.trim();

        addToHistory(chatId, 'user', text);
        addToHistory(chatId, 'assistant', answer);

        return answer;

    } catch (err) {
        console.error('[Query Error]', err.message);
        throw err;
    }
}

module.exports = { handleQuery, buildSystemPrompt };
