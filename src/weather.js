const https = require('https');

let weatherCache = null;
let cacheTime = 0;
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour

function fetchWeatherData() {
    return new Promise((resolve) => {
        const now = Date.now();
        if (weatherCache && (now - cacheTime) < CACHE_DURATION) {
            return resolve(weatherCache);
        }

        const req = https.get('https://wttr.in/Jerusalem?format=j1', (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data);
                    weatherCache = parsed;
                    cacheTime = now;
                    resolve(parsed);
                } catch {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.setTimeout(5000, () => { req.destroy(); resolve(null); });
    });
}

function formatDayWeather(day) {
    const min = day.mintempC;
    const max = day.maxtempC;
    const desc = day.hourly?.[4]?.weatherDesc?.[0]?.value || 'Unknown';
    const rainChance = Math.max(...day.hourly.map(h => parseInt(h.chanceofrain) || 0));

    let result = `${min}-${max}°C, ${desc}`;
    if (rainChance > 30) {
        result += ` (${rainChance}% rain)`;
    }
    return result;
}

async function getTodayWeather() {
    const data = await fetchWeatherData();
    if (!data?.weather?.[0]) return 'Weather unavailable';
    return formatDayWeather(data.weather[0]);
}

async function getWeekForecast() {
    const data = await fetchWeatherData();
    if (!data?.weather) return null;

    const today = new Date();
    return data.weather.map((day, i) => {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        const dateStr = d.toISOString().split('T')[0];
        return `${dateStr} (${dayName}): ${formatDayWeather(day)}`;
    }).join('\n');
}

module.exports = { fetchWeatherData, getTodayWeather, getWeekForecast, formatDayWeather };
